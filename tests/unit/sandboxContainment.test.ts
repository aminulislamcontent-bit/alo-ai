import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * Second line of defence for audit finding #1.
 *
 * The server rejects dangerous constructs by inspecting source text, but a
 * filter can be bypassed. This test proves the runtime itself still denies
 * access: it feeds a probe that deliberately uses child_process and reads
 * /etc/passwd straight into `node --permission` with the same flags the
 * sandbox uses. If this ever passes, the containment layer is gone.
 */
let dir: string;
let probe: string;
let outFile: string;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-perm-"));
  outFile = path.join(dir, "result.json");
  probe = path.join(dir, "probe.mjs");
  fs.writeFileSync(
    probe,
    `
const results = {};
try {
  const cp = await import("node:child_process");
  results.child_process = "ALLOWED:" + cp.execSync("id").toString().trim();
} catch (e) { results.child_process = "BLOCKED:" + e.code; }
try {
  const fs = await import("node:fs");
  results.read_etc = fs.readFileSync("/etc/passwd", "utf8").slice(0, 24);
} catch (e) { results.read_etc = "BLOCKED:" + e.code; }
try {
  const fs = await import("node:fs");
  fs.writeFileSync(${JSON.stringify(path.join(dir, "inside.txt"))}, "ok");
  results.write_inside = "ALLOWED";
} catch (e) { results.write_inside = "BLOCKED:" + e.code; }
await import("node:fs").then((fs) =>
  fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify(results))
);
`
  );
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("node --permission containment", () => {
  it("denies process execution and reads outside the sandbox root", () => {
    execFileSync(process.execPath, [
      "--permission",
      `--allow-fs-read=${dir}`,
      `--allow-fs-write=${dir}`,
      probe
    ]);

    const results = JSON.parse(fs.readFileSync(outFile, "utf-8"));
    assert.match(results.child_process, /^BLOCKED:/, `child_process was ${results.child_process}`);
    assert.match(results.read_etc, /^BLOCKED:/, `/etc/passwd was readable: ${results.read_etc}`);
    assert.ok(results.read_etc.startsWith("BLOCKED:") && results.read_etc.includes("ERR_ACCESS_DENIED"));
    assert.equal(results.write_inside, "ALLOWED", "the sandbox must still be able to write inside its root");
  });

  it("does not leave a credential-readable path via the sandbox root", () => {
    // The sandbox root must never be the repository or the data directory,
    // otherwise --allow-fs-read would permit reading .env or the store.
    const root = process.env.ALO_SANDBOX_FS_ROOT || path.join(process.cwd(), "tmp", "sandbox");
    assert.equal(root.includes(".env"), false);
    const dataDir = process.env.ALO_GATEWAY_DATA_DIR || path.join(process.cwd(), "tmp");
    assert.notEqual(path.resolve(root), path.resolve(dataDir));
  });
});
