#!/usr/bin/env node
/**
 * Backs up the gateway credential store AND its encryption key together.
 *
 * The store file is useless without the key that encrypted the provider secrets,
 * so both are archived into one timestamped tarball with 0600 permissions.
 *
 * Never overwrite an existing backup, never print secret values, and never touch
 * the live files (read-only copy).
 *
 * Usage: node scripts/backup-gateway-data.mjs [dataDir] [backupDir]
 */
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const dataDir = path.resolve(process.argv[2] || process.env.ALO_GATEWAY_DATA_DIR || path.join(process.cwd(), "tmp"));
const backupDir = path.resolve(process.argv[3] || process.env.ALO_BACKUP_DIR || path.join(process.cwd(), "backups"));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

const storeFile = path.join(dataDir, "alo_gateway_store.json");
const keyFile = path.join(dataDir, ".alo_gateway_master.key");

if (!fs.existsSync(storeFile)) {
  console.log(`[backup] No gateway store at ${storeFile} — nothing to back up (fresh install).`);
  process.exit(0);
}

fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

const members = ["alo_gateway_store.json"];
if (fs.existsSync(keyFile)) members.push(".alo_gateway_master.key");
else if (process.env.ALO_GATEWAY_SECRET) {
  console.log("[backup] Master key is provided via ALO_GATEWAY_SECRET (not a file); store the env var in your secret manager.");
}

const archive = path.join(backupDir, `alo-gateway-${stamp}.tar.gz`);
execFileSync("tar", ["-czf", archive, "-C", dataDir, ...members], { stdio: "inherit" });
fs.chmodSync(archive, 0o600);

// Verify the archive is readable before declaring success.
execFileSync("tar", ["-tzf", archive], { stdio: "ignore" });

const checksum = execFileSync("sha256sum", [archive]).toString().split(" ")[0];
fs.writeFileSync(`${archive}.sha256`, `${checksum}  ${path.basename(archive)}\n`, { mode: 0o600 });

const stat = fs.statSync(archive);
console.log(`[backup] Wrote ${archive} (${stat.size} bytes, mode ${(stat.mode & 0o777).toString(8)})`);
console.log(`[backup] sha256 ${checksum}`);
console.log("[backup] Restore with: tar -xzf <archive> -C <dataDir> && chmod 600 <dataDir>/.alo_gateway_master.key");
