import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(async () => {
  await server.stop();
});

const url = (p: string) => `${server.baseUrl}${p}`;
const SECRET = "sk-vault-integration-test-value-123456";

describe("provider credential vault (replaces client-side key storage)", () => {
  it("requires authentication to read or write credentials", async () => {
    const read = await fetch(url("/api/credentials"));
    assert.equal(read.status, 401);

    const write = await fetch(url("/api/credentials"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "openai", key: SECRET })
    });
    assert.equal(write.status, 401);

    const del = await fetch(url("/api/credentials/openai"), { method: "DELETE" });
    assert.equal(del.status, 401);
  });

  it("stores a key server-side and returns masked metadata only (no plaintext)", async () => {
    const res = await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai", key: SECRET })
    });
    assert.equal(res.status, 200);
    const rawPost = await res.text();
    assert.equal(rawPost.includes(SECRET), false, "POST response leaked the plaintext key");
    const body = JSON.parse(rawPost);
    assert.equal(body.success, true);
    assert.equal(body.keys, undefined, "POST must not return a keys map");

    const read = await fetch(url("/api/credentials"), { headers: adminHeaders(server) });
    const rawGet = await read.text();
    assert.equal(rawGet.includes(SECRET), false, "GET response leaked the plaintext key");
    const readBody = JSON.parse(rawGet);
    assert.equal(readBody.keys, undefined, "GET must not return a keys map");
    assert.deepEqual(readBody.providers, ["openai"]);
    const meta = readBody.credentials.find((c: any) => c.providerId === "openai");
    assert.ok(meta, "expected credential metadata for openai");
    assert.ok(meta.accountId, "metadata must include the account id");
    assert.equal(meta.status, "active");
    assert.ok(typeof meta.keyPreview === "string" && meta.keyPreview.length > 0);
    assert.equal(
      meta.keyPreview.includes(SECRET),
      false,
      "keyPreview must be a mask, not the secret"
    );
    assert.ok(meta.createdAt, "metadata must include timestamps");
  });

  it("encrypts the key at rest in the gateway store", () => {
    const storeFile = path.join(server.dataDir, "alo_gateway_store.json");
    const raw = fs.readFileSync(storeFile, "utf-8");
    assert.equal(raw.includes(SECRET), false, "plaintext credential found on disk");
    // Ciphertext is stored in the account record.
    const parsed = JSON.parse(raw);
    const account = parsed.accounts.find((a: any) => a.provider === "openai");
    assert.ok(account?.encryptedSecret, "expected an encrypted secret");
    assert.notEqual(account.encryptedSecret, SECRET);
  });

  it("rotates in place (replaces instead of duplicating) with no plaintext in any response", async () => {
    const ROTATED = "sk-rotated-value-abcdef";
    const res = await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai", key: ROTATED })
    });
    const rawPost = await res.text();
    assert.equal(rawPost.includes(ROTATED), false, "rotation response leaked the new key");
    const read = await fetch(url("/api/credentials"), { headers: adminHeaders(server) });
    const rawGet = await read.text();
    assert.equal(rawGet.includes(ROTATED), false, "GET response leaked the rotated key");
    assert.equal(rawGet.includes(SECRET), false, "GET response still contains the old key");
    const parsed = JSON.parse(fs.readFileSync(path.join(server.dataDir, "alo_gateway_store.json"), "utf-8"));
    assert.equal(parsed.accounts.filter((a: any) => a.provider === "openai").length, 1);
    // Preview must reflect the new key's mask while staying masked.
    const meta = JSON.parse(rawGet).credentials.find((c: any) => c.providerId === "openai");
    assert.ok(meta.keyPreview.startsWith("sk-rot"), `unexpected preview: ${meta.keyPreview}`);
    assert.equal(meta.keyPreview.includes(ROTATED), false);
  });

  it("deletes a key on request", async () => {
    const res = await fetch(url("/api/credentials/openai"), {
      method: "DELETE",
      headers: adminHeaders(server)
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    assert.equal(raw.includes("sk-rotated-value-abcdef"), false, "DELETE response leaked the key");
    const read = await fetch(url("/api/credentials"), { headers: adminHeaders(server) });
    const body = await read.json();
    assert.equal(body.providers.includes("openai"), false);
    assert.equal(body.credentials.find((c: any) => c.providerId === "openai"), undefined);
  });

  it("rejects unsafe provider ids", async () => {
    for (const providerId of ["../etc", "a b", "", "x".repeat(64), "<script>"]) {
      const res = await fetch(url("/api/credentials"), {
        method: "POST",
        headers: adminHeaders(server),
        body: JSON.stringify({ providerId, key: "sk-x" })
      });
      assert.equal(res.status, 400, `accepted unsafe id: ${providerId}`);
    }
  });

  it("validates a key using the stored credential without the client sending it", async () => {
    await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai", key: "sk-invalid-for-validation" })
    });
    const res = await fetch(url("/api/validate-key"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai" })
    });
    // The upstream will reject this fake key; the point is that the request was
    // accepted and attempted rather than short-circuiting with "key is empty".
    const body = await res.json();
    assert.notEqual(body.error, "API key cannot be empty.");
  });
});
