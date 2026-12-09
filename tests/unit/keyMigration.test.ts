import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

/**
 * Locks in the migration guarantees for the encrypted credential store:
 *  - a key-file based store must remain readable across restarts,
 *  - introducing ALO_GATEWAY_SECRET must NOT silently break existing rows,
 *  - losing the key must fail closed (empty secret) rather than return garbage.
 */
describe("gateway credential key handling", () => {
  let dir: string;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-keymig-"));
    process.env.ALO_GATEWAY_DATA_DIR = dir;
    delete process.env.ALO_GATEWAY_SECRET;
  });

  async function freshModule(envSecret?: string) {
    if (envSecret) process.env.ALO_GATEWAY_SECRET = envSecret;
    else delete process.env.ALO_GATEWAY_SECRET;
    // Reset module registry so getMasterKeyBuffer re-evaluates its environment.
    const url = new URL("../../src/core/gateway/gatewayStore", import.meta.url);
    return import(`${url.href}?v=${crypto.randomUUID()}`);
  }

  it("round-trips a secret with the key file only", async () => {
    const store = await freshModule();
    const cipher = store.encryptSecret("sk-live-secret");
    assert.notEqual(cipher, "sk-live-secret");
    assert.equal(store.decryptSecret(cipher), "sk-live-secret");
  });

  it("keeps reading data written before ALO_GATEWAY_SECRET was introduced", async () => {
    const before = await freshModule();
    const cipher = before.encryptSecret("sk-written-before-migration");
    const keyFileExisted = fs.existsSync(path.join(dir, ".alo_gateway_master.key"));
    assert.equal(keyFileExisted, true);

    // Now the operator introduces ALO_GATEWAY_SECRET. The existing key file must
    // keep winning, otherwise every stored provider credential becomes
    // undecryptable the moment the env var appears.
    const after = await freshModule("a-new-env-secret-value-0123456789");
    assert.equal(after.decryptSecret(cipher), "sk-written-before-migration");
    delete process.env.ALO_GATEWAY_SECRET;
  });

  it("fails closed when the key file is lost", async () => {
    const store = await freshModule();
    const cipher = store.encryptSecret("sk-will-be-lost");
    fs.rmSync(path.join(dir, ".alo_gateway_master.key"), { force: true });
    // A new key is generated; the old ciphertext must not decrypt to plaintext.
    const after = await freshModule();
    assert.equal(after.decryptSecret(cipher), "");
  });

  it("treats malformed ciphertext as empty", async () => {
    const store = await freshModule();
    assert.equal(store.decryptSecret("not-a-valid-payload"), "");
    assert.equal(store.decryptSecret("aa:bb:cc"), "");
    assert.equal(store.decryptSecret(undefined), "");
  });
});
