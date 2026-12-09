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

  it("stores a key server-side and never writes it to the browser store", async () => {
    const res = await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai", key: SECRET })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);

    const read = await fetch(url("/api/credentials"), { headers: adminHeaders(server) });
    const readBody = await read.json();
    assert.equal(readBody.keys.openai, SECRET);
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

  it("replaces instead of duplicating on re-entry", async () => {
    await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai", key: "sk-rotated-value-abcdef" })
    });
    const read = await fetch(url("/api/credentials"), { headers: adminHeaders(server) });
    const body = await read.json();
    assert.equal(body.keys.openai, "sk-rotated-value-abcdef");
    const parsed = JSON.parse(fs.readFileSync(path.join(server.dataDir, "alo_gateway_store.json"), "utf-8"));
    assert.equal(parsed.accounts.filter((a: any) => a.provider === "openai").length, 1);
  });

  it("deletes a key on request", async () => {
    const res = await fetch(url("/api/credentials/openai"), {
      method: "DELETE",
      headers: adminHeaders(server)
    });
    assert.equal(res.status, 200);
    const read = await fetch(url("/api/credentials"), { headers: adminHeaders(server) });
    const body = await read.json();
    assert.equal(body.keys.openai, undefined);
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
