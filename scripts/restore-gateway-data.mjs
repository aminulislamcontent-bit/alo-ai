#!/usr/bin/env node
/**
 * Restores a gateway backup into a data directory.
 *
 * Refuses to overwrite a live store unless --force is passed, so a restore can
 * never silently clobber credentials that are in use. Prints only metadata.
 *
 * Usage: node scripts/restore-gateway-data.mjs <archive> [dataDir] [--force]
 */
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const archive = process.argv[2];
if (!archive || !fs.existsSync(archive)) {
  console.error("Usage: node scripts/restore-gateway-data.mjs <archive.tar.gz> [dataDir] [--force]");
  process.exit(1);
}
const dataDir = path.resolve(process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : process.env.ALO_GATEWAY_DATA_DIR || path.join(process.cwd(), "tmp"));
const force = process.argv.includes("--force");
const storeFile = path.join(dataDir, "alo_gateway_store.json");

if (fs.existsSync(storeFile) && !force) {
  console.error(`[restore] Refusing to overwrite existing store at ${storeFile}. Re-run with --force after taking a backup.`);
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
execFileSync("tar", ["-xzf", archive, "-C", dataDir], { stdio: "inherit" });
for (const file of ["alo_gateway_store.json", ".alo_gateway_master.key"]) {
  const target = path.join(dataDir, file);
  if (fs.existsSync(target)) fs.chmodSync(target, 0o600);
}
console.log(`[restore] Restored into ${dataDir}. Verify with: curl -H "x-alo-admin-token: $ALO_ADMIN_TOKEN" /api/gateway/state`);
