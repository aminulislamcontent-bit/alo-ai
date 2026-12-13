#!/usr/bin/env node
/**
 * Production dependency advisory gate (Phase 3).
 *
 * Fails (exit 1) when `npm audit --omit=dev` reports a CRITICAL or HIGH
 * advisory that is not covered by an UNEXPIRED entry in
 * security/audit-exceptions.json — and also fails when any exception entry
 * has passed its expiry date, forcing a review instead of a silent renewal.
 *
 * Moderate/low advisories do not fail the gate but must be listed in the
 * exceptions file with an owner and expiry (documentation requirement).
 *
 * Offline/test injection:
 *   ALO_AUDIT_JSON=<path>    use a saved audit report instead of running npm
 *   ALO_EXCEPTIONS=<path>    alternate exceptions file
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Pure evaluation so tests can exercise the policy without npm.
 * @param {object} audit parsed `npm audit --json` output
 * @param {Array<object>} exceptions accepted-exception entries
 * @param {Date} now injection point for expiry tests
 * @returns {{ ok: boolean, blocking: string[], expired: string[], accepted: string[], unlistedModerates: string[] }}
 */
export function evaluateGate(audit, exceptions, now = new Date()) {
  const vulns = audit?.vulnerabilities || {};
  const meta = audit?.metadata?.vulnerabilities || {};
  const exceptionsList = Array.isArray(exceptions) ? exceptions : [];
  const blocking = [];
  const expired = [];
  const accepted = [];
  const unlistedModerates = [];

  const isExpired = (entry) => {
    if (!entry?.expires) return true;
    const expiry = new Date(entry.expires);
    if (Number.isNaN(expiry.getTime())) return true;
    return expiry.getTime() <= now.getTime();
  };

  for (const entry of exceptionsList) {
    if (isExpired(entry)) expired.push(`${entry.package} (${entry.advisories?.join(",") || "n/a"}) expired ${entry.expires}`);
  }

  const exceptionFor = (pkgName, advisoryIds) =>
    exceptionsList.find(
      (e) =>
        e.package === pkgName &&
        !isExpired(e) &&
        (!Array.isArray(e.advisories) ||
          e.advisories.length === 0 ||
          e.advisories.some((a) => advisoryIds.includes(a)))
    );

  for (const [name, vuln] of Object.entries(vulns)) {
    const severity = vuln.severity;
    const advisoryIds = (vuln.via || [])
      .filter((v) => typeof v === "object")
      .map((v) => String(v.url || "").split("/").pop());
    const label = `${severity} ${name}${advisoryIds.length ? ` [${advisoryIds.join(",")}]` : ""}`;

    if (severity === "critical" || severity === "high") {
      const ex = exceptionFor(name, advisoryIds);
      if (ex) accepted.push(`${label} -> accepted until ${ex.expires}`);
      else blocking.push(label);
    } else if (severity === "moderate" || severity === "low") {
      const ex = exceptionFor(name, advisoryIds);
      if (!ex) unlistedModerates.push(label);
    }
  }

  // Metadata cross-check (catches counts the vulnerability map omits).
  if ((meta.critical || 0) > 0 || (meta.high || 0) > 0) {
    // Already covered per-vuln above; this is a safety net for map/metadata drift.
    const mapHighs = Object.values(vulns).filter((v) => v.severity === "high" || v.severity === "critical").length;
    if (mapHighs === 0) {
      blocking.push(`audit metadata reports ${meta.critical || 0} critical / ${meta.high || 0} high but no vulnerability entries`);
    }
  }

  return {
    ok: blocking.length === 0 && expired.length === 0,
    blocking,
    expired,
    accepted,
    unlistedModerates
  };
}

function loadAudit() {
  const injected = process.env.ALO_AUDIT_JSON;
  if (injected) return JSON.parse(readFileSync(injected, "utf8"));
  const res = spawnSync("npm", ["audit", "--omit=dev", "--json"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32"
  });
  const out = res.stdout || "";
  if (!out.trim()) {
    console.error("audit-gate: npm audit produced no JSON output");
    process.exit(2);
  }
  try {
    return JSON.parse(out);
  } catch {
    console.error("audit-gate: could not parse npm audit output");
    process.exit(2);
  }
}

function main() {
  const exceptionsPath = process.env.ALO_EXCEPTIONS || path.join(ROOT, "security", "audit-exceptions.json");
  let exceptions = [];
  if (existsSync(exceptionsPath)) {
    try {
      exceptions = JSON.parse(readFileSync(exceptionsPath, "utf8"));
    } catch (err) {
      console.error(`audit-gate: cannot parse exceptions file: ${err.message}`);
      process.exit(2);
    }
  }

  const audit = loadAudit();
  const result = evaluateGate(audit, exceptions, new Date());

  const meta = audit?.metadata?.vulnerabilities || {};
  console.log(
    `audit-gate: prod advisories — critical=${meta.critical || 0} high=${meta.high || 0} moderate=${meta.moderate || 0} low=${meta.low || 0}`
  );
  for (const a of result.accepted) console.log(`  accepted: ${a}`);
  for (const m of result.unlistedModerates) console.log(`  note (moderate, not gated, should be listed): ${m}`);

  if (result.expired.length > 0) {
    console.error("audit-gate: EXPIRED exceptions (renew with justification or fix):");
    for (const e of result.expired) console.error(`  - ${e}`);
  }
  if (result.blocking.length > 0) {
    console.error("audit-gate: BLOCKING production advisories (fix or add a documented exception):");
    for (const b of result.blocking) console.error(`  - ${b}`);
  }

  if (!result.ok) {
    process.exit(1);
  }
  console.log("audit-gate: PASS");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
