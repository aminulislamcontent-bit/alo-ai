#!/usr/bin/env node
/**
 * Coverage gate for the security-critical modules (P1/P2).
 *
 * Reads the raw V8 coverage emitted by `npm run test:unit:coverage`
 * (NODE_V8_COVERAGE) and computes line coverage for the modules that carry
 * the security boundary. Thresholds are ratchets: they may only go up.
 * The measured baseline (2026-12-27) is recorded in
 * SECURITY_TEST_EVIDENCE.md; thresholds below sit slightly under the
 * measured values so the gate is green today and red on any regression.
 *
 * Usage: node scripts/check-coverage.mjs [rawDir] [sourceRoot]
 * Exit 1 if any gated module falls below its threshold or is not measured.
 */
import fs from "fs";
import path from "path";

const rawDir = path.resolve(process.argv[2] || path.join(process.cwd(), "coverage", "raw"));
const sourceRoot = path.resolve(process.argv[3] || process.cwd());

// Ratchet thresholds (line %). Security transport & credential modules must
// stay at/near full coverage; broader modules carry a measured floor.
const GATES = [
  // Measured 2026-12-27 (189 unit tests): thresholds sit just below the
  // measured baseline so the gate is green today and red on regression.
  // Raise these as coverage improves; never lower to force a pass.
  { file: "src/core/security/ssrf.ts", min: 50 },
  { file: "src/core/security/outboundTransport.ts", min: 43 },
  { file: "src/core/security/safeFetch.ts", min: 63 },
  { file: "src/core/security/sandboxRunner.ts", min: 54 },
  { file: "src/core/security/corsPolicy.ts", min: 67 },
  { file: "src/core/security/securityPolicy.ts", min: 19 },
  { file: "src/core/security/paths.ts", min: 79 },
  { file: "src/core/security/redact.ts", min: 50 },
  { file: "src/core/security/auth.ts", min: 63 },
  { file: "src/core/gateway/gatewayStore.ts", min: 52 },
  { file: "src/core/gateway/gatewayEngine.ts", min: 38 },
  { file: "src/core/models/modelResolution.ts", min: 61 },
  { file: "src/core/tools/toolRegistry.ts", min: 0 }
];

if (!fs.existsSync(rawDir)) {
  console.error(`Coverage gate FAILED: no coverage data at ${rawDir}. Run "npm run test:unit:coverage" first.`);
  process.exit(1);
}

const byUrl = new Map();
for (const name of fs.readdirSync(rawDir)) {
  if (!name.endsWith(".json")) continue;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.join(rawDir, name), "utf-8"));
  } catch {
    continue;
  }
  for (const entry of data.result || []) {
    if (!entry.url?.startsWith("file://")) continue;
    // Keep EVERY process's entry per URL. The previous "most functions wins"
    // heuristic is nondeterministic under ties: several test processes load
    // the same module (e.g. paths.ts via paths.test.ts, zipTools and the
    // tool registry), all with identical function counts, and readdir order
    // then arbitrarily picks an import-only process over the one that
    // actually exercised the code — reporting 0% for a well-tested module.
    // Union-of-ranges across processes is the correct multi-process
    // semantics (offsets are comparable: tsx output is deterministic and a
    // single executed-source capture is used for mapping).
    const list = byUrl.get(entry.url);
    if (list) list.push(entry);
    else byUrl.set(entry.url, [entry]);
  }
}

const sourceTextCache = new Map();
function sourceText(filePath) {
  if (!sourceTextCache.has(filePath)) {
    try {
      sourceTextCache.set(filePath, fs.readFileSync(path.join(sourceRoot, filePath), "utf-8"));
    } catch {
      sourceTextCache.set(filePath, "");
    }
  }
  return sourceTextCache.get(filePath);
}

function decodeMappings(map) {
  // Returns array indexed by generated line (0-based) of segments
  // [genCol, sourceIdx, srcLine, srcCol], sorted by genCol.
  const lines = [];
  let srcIdx = 0, srcLine = 0, srcCol = 0, nameIdx = 0;
  for (const lineStr of String(map.mappings || "").split(";")) {
    const segments = [];
    let genCol = 0;
    if (lineStr) {
      for (const segStr of lineStr.split(",")) {
        const fields = decodeSegment(segStr);
        genCol += fields[0];
        if (fields.length >= 4) {
          srcIdx += fields[1];
          srcLine += fields[2];
          srcCol += fields[3];
          segments.push({ genCol, srcIdx, srcLine, srcCol });
        } else {
          segments.push({ genCol, srcIdx: -1, srcLine: -1, srcCol: -1 });
        }
      }
    }
    segments.sort((a, b) => a.genCol - b.genCol);
    lines.push(segments);
  }
  return lines;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const b64val = new Map([...B64].map((c, i) => [c, i]));
function decodeSegment(str) {
  const fields = [];
  let shift = 0;
  let value = 0;
  for (const ch of str) {
    const digit = b64val.get(ch);
    if (digit === undefined) break;
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
    } else {
      const negative = value & 1;
      value >>= 1;
      fields.push(negative ? -value : value);
      value = 0;
      shift = 0;
    }
  }
  return fields;
}

const executedDir = path.join(sourceRoot, "coverage", "executed");

function loadGeneratedMap(filePath) {
  // The executed sources saved by scripts/coverageCaptureLoader.mjs.
  if (!fs.existsSync(executedDir)) return null;
  const url = "file://" + path.join(sourceRoot, filePath);
  const safe = url.replace(/[^A-Za-z0-9_.-]/g, "_");
  const capturedPath = path.join(executedDir, safe + ".txt");
  if (!fs.existsSync(capturedPath)) return null;
  const js = fs.readFileSync(capturedPath, "utf-8");
  // tsx appends an inline source map comment; decode it.
  const marker = "sourceMappingURL=data:application/json;base64,";
  const idx = js.indexOf(marker);
  if (idx < 0) return null;
  let b64 = js.slice(idx + marker.length).split("\n")[0].trim();
  let map;
  try {
    map = JSON.parse(Buffer.from(b64, "base64").toString("utf-8"));
  } catch {
    return null;
  }
  return { map, jsLines: js.split("\n") };
}

function lineCoverage(filePath) {
  const generated = loadGeneratedMap(filePath);
  if (!generated) return null;
  const url = "file://" + path.join(sourceRoot, filePath);
  const entries = byUrl.get(url);
  if (!entries || entries.length === 0) return null;

  const { map, jsLines } = generated;
  const decoded = decodeMappings(map);
  const srcIdx = (map.sources || []).findIndex(
    (s) => s === path.join(sourceRoot, filePath) || s.endsWith("/" + filePath)
  );
  if (srcIdx < 0) return null;

  // Build generated offset table.
  const lineStarts = [];
  {
    let pos = 0;
    for (const line of jsLines) {
      lineStarts.push(pos);
      pos += line.length + 1;
    }
  }
  function offsetToLineCol(offset) {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo, col: offset - lineStarts[lo] };
  }

  // Executable original lines: any original line that some generated
  // segment maps to. Covered: original lines whose generated segment falls
  // inside a count>0 V8 range. Checking every segment (rather than range
  // endpoints) is what makes this accurate for minified output.
  const coveredIntervals = [];
  for (const entry of entries) {
    for (const fn of entry.functions || []) {
      for (const range of fn.ranges || []) {
        if (range.count > 0) coveredIntervals.push([range.startOffset, range.endOffset]);
      }
    }
  }
  coveredIntervals.sort((a, b) => a[0] - b[0]);
  function isCoveredOffset(offset) {
    let lo = 0, hi = coveredIntervals.length - 1, found = false;
    // binary search for last interval with start <= offset
    let candidate = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (coveredIntervals[mid][0] <= offset) { candidate = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (candidate >= 0 && offset < coveredIntervals[candidate][1]) found = true;
    return found;
  }
  const executable = new Set();
  const covered = new Set();
  for (let l = 0; l < decoded.length; l++) {
    for (const seg of decoded[l]) {
      if (seg.srcIdx !== srcIdx) continue;
      executable.add(seg.srcLine + 1);
      const genOffset = lineStarts[l] + seg.genCol;
      if (isCoveredOffset(genOffset)) covered.add(seg.srcLine + 1);
    }
  }
  if (executable.size === 0) return null;
  let coveredCount = 0;
  for (const l of executable) if (covered.has(l)) coveredCount++;
  return { pct: (coveredCount / executable.size) * 100, covered: coveredCount, total: executable.size };
}

let failures = 0;
console.log("Security-module coverage (line %):");
for (const gate of GATES) {
  const cov = lineCoverage(gate.file);
  if (!cov) {
    console.error(`  FAIL ${gate.file}: no coverage data (module not exercised by unit tests?)`);
    failures++;
    continue;
  }
  const status = cov.pct >= gate.min ? "ok  " : "FAIL";
  if (cov.pct < gate.min) failures++;
  console.log(`  ${status} ${gate.file}: ${cov.pct.toFixed(1)}% (${cov.covered}/${cov.total} lines, min ${gate.min}%)`);
}

if (failures > 0) {
  console.error(`Coverage gate FAILED: ${failures} module(s) below threshold.`);
  process.exit(1);
}
console.log("Coverage gate passed.");
