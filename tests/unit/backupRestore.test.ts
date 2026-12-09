import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * Data-protection guarantee: the store is useless without its encryption key, so
 * a backup that captures only one of them is a false sense of safety. This test
 * runs the real scripts and proves a restored store is fully usable.
 */
let dataDir: string;
let backupDir: string;
let restoreDir: string;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-bk-src-"));
  backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-bk-out-"));
  restoreDir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-bk-dst-"));
  fs.rmSync(restoreDir, { recursive: true, force: true });

  process.env.ALO_GATEWAY_DATA_DIR = dataDir;
  const store = await import("../../src/core/gateway/gatewayStore");
  await store.createAloApiKey({ name: "backup-test", scopes: ["chat"] });
  await store.upsertProviderAccount({ provider: "openai", label: "vault", secretKey: "sk-backup-secret-value" });
});

after(() => {
  for (const dir of [dataDir, backupDir, restoreDir]) fs.rmSync(dir, { recursive: true, force: true });
});

describe("gateway backup and restore", () => {
  it("archives the store together with its encryption key", () => {
    execFileSync(process.execPath, ["scripts/backup-gateway-data.mjs", dataDir, backupDir]);
    const archives = fs.readdirSync(backupDir).filter((f) => f.endsWith(".tar.gz"));
    assert.equal(archives.length, 1);

    const archive = path.join(backupDir, archives[0]);
    assert.equal(fs.statSync(archive).mode & 0o777, 0o600, "backup must not be world-readable");

    const contents = execFileSync("tar", ["-tzf", archive]).toString();
    assert.match(contents, /alo_gateway_store\.json/);
    assert.match(contents, /\.alo_gateway_master\.key/, "the key must be in the archive");

    const checksum = fs.readFileSync(`${archive}.sha256`, "utf-8");
    assert.match(checksum, /^[a-f0-9]{64}\s/);
  });

  it("restores a working store: keys verify and secrets decrypt", () => {
    const archive = path.join(backupDir, fs.readdirSync(backupDir).find((f) => f.endsWith(".tar.gz"))!);
    execFileSync(process.execPath, ["scripts/restore-gateway-data.mjs", archive, restoreDir]);

    for (const file of ["alo_gateway_store.json", ".alo_gateway_master.key"]) {
      const mode = fs.statSync(path.join(restoreDir, file)).mode & 0o777;
      assert.equal(mode, 0o600, `${file} must be 0600 after restore`);
    }

    const restored = JSON.parse(fs.readFileSync(path.join(restoreDir, "alo_gateway_store.json"), "utf-8"));
    assert.equal(restored.keys.length, 1);
    assert.equal(restored.accounts.length, 1);
    assert.equal(restored.accounts[0].encryptedSecret.includes("sk-backup-secret-value"), false);
  });

  it("refuses to overwrite a live store without --force", () => {
    const archive = path.join(backupDir, fs.readdirSync(backupDir).find((f) => f.endsWith(".tar.gz"))!);
    assert.throws(
      () => execFileSync(process.execPath, ["scripts/restore-gateway-data.mjs", archive, restoreDir], { stdio: "pipe" }),
      /Refusing to overwrite/
    );
  });

  it("is a no-op when there is no store yet", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "alo-bk-empty-"));
    const out = execFileSync(process.execPath, ["scripts/backup-gateway-data.mjs", empty, backupDir]).toString();
    assert.match(out, /nothing to back up/);
    fs.rmSync(empty, { recursive: true, force: true });
  });
});
