import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import type { AddressInfo } from "net";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

/**
 * Phase 1 — Credential isolation, end to end.
 *
 * Proves against a live (mock) upstream that:
 *  - the browser can drive chat with ONLY a provider id (no key material),
 *  - the server resolves the secret from its encrypted vault,
 *  - rotation swaps the credential used upstream,
 *  - deletion stops the credential from being used,
 *  - no credential API response ever contains the plaintext key.
 *
 * Mock vs live: the upstream here is a local mock server (loopback). No live
 * provider is contacted anywhere in this file.
 */

interface MockCall {
  auth: string | undefined;
  path: string;
}

let upstream: http.Server;
let upstreamPort = 0;
const calls: MockCall[] = [];
let requireAuth = true;

before(async () => {
  upstream = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const auth = req.headers.authorization;
      calls.push({ auth, path: req.url || "" });
      if (requireAuth && !auth) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Missing mock credential" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-mock",
          object: "chat.completion",
          model: "mock-model",
          choices: [{ index: 0, message: { role: "assistant", content: "mock-ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 }
        })
      );
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  upstreamPort = (upstream.address() as AddressInfo).port;
});

after(async () => {
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

let server: TestServer;
const KEY_V1 = "sk-iso-phase4-v1-secret";
const KEY_V2 = "sk-iso-phase4-v2-secret";
const PROVIDER_ID = "custom-iso-1";

const url = (p: string) => `${server.baseUrl}${p}`;

async function chatThroughVault(): Promise<{ status: number; body: any }> {
  // Deliberately NO apiKey field: the browser holds no key material.
  const res = await fetch(url("/api/chat/custom"), {
    method: "POST",
    headers: adminHeaders(server),
    body: JSON.stringify({
      baseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
      customProviderId: PROVIDER_ID,
      modelId: "mock-model",
      apiFormat: "openai-compatible",
      messages: [{ role: "user", content: "hello isolation" }]
    })
  });
  const text = await res.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body };
}

describe("credential isolation (browser never holds or resends provider keys)", () => {
  before(async () => {
    // Loopback must be reachable for the mock upstream only.
    server = await startTestServer({ ALO_ALLOW_PRIVATE_UPSTREAM: "true" });
    calls.length = 0;
    await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: PROVIDER_ID, key: KEY_V1 })
    });
  });
  after(async () => {
    await server.stop();
  });

  it("chat works without any browser-held upstream key (server resolves from vault)", async () => {
    const { status, body } = await chatThroughVault();
    assert.equal(status, 200, `chat/custom failed: ${JSON.stringify(body)}`);
    assert.equal(body.choices?.[0]?.message?.content, "mock-ok");

    const last = calls[calls.length - 1];
    assert.equal(
      last.auth,
      `Bearer ${KEY_V1}`,
      "mock upstream did not receive the vault-resolved credential"
    );
  });

  it("credential API responses never contain the plaintext key", async () => {
    for (const method of ["GET", "POST", "DELETE"] as const) {
      const res = await fetch(
        method === "GET" ? url("/api/credentials") : method === "POST" ? url("/api/credentials") : url(`/api/credentials/${PROVIDER_ID}`),
        {
          method,
          headers: adminHeaders(server),
          ...(method === "POST"
            ? { body: JSON.stringify({ providerId: PROVIDER_ID, key: KEY_V2 }) }
            : {})
        }
      );
      const raw = await res.text();
      assert.equal(raw.includes(KEY_V1), false, `${method} leaked KEY_V1`);
      assert.equal(raw.includes(KEY_V2), false, `${method} leaked KEY_V2`);
      assert.equal(raw.includes('"keys"'), false, `${method} returned a keys map`);
    }
    // Restore v1 for subsequent assertions after the POST above rotated it.
    await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: PROVIDER_ID, key: KEY_V1 })
    });
  });

  it("key rotation swaps the credential used upstream", async () => {
    const rot = await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: PROVIDER_ID, key: KEY_V2 })
    });
    assert.equal(rot.status, 200);

    const { status } = await chatThroughVault();
    assert.equal(status, 200);
    const last = calls[calls.length - 1];
    assert.equal(last.auth, `Bearer ${KEY_V2}`, "upstream still received the old key after rotation");

    // Roll back to v1 for the deletion test's expected values.
    await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: PROVIDER_ID, key: KEY_V1 })
    });
  });

  it("deletion revokes the credential upstream (401, no fallback to env)", async () => {
    const del = await fetch(url(`/api/credentials/${PROVIDER_ID}`), {
      method: "DELETE",
      headers: adminHeaders(server)
    });
    assert.equal(del.status, 200);

    const before = calls.length;
    const { status, body } = await chatThroughVault();
    const newCalls = calls.slice(before);
    assert.ok(newCalls.length > 0, "mock upstream never received the request");
    assert.equal(newCalls[0].auth, undefined, "deleted credential was still sent upstream");
    // The mock rejects the keyless call; the relay surfaces an upstream error
    // rather than silently using some ambient/env credential.
    assert.notEqual(status, 200);
    assert.ok(
      JSON.stringify(body).length > 0,
      "expected an error envelope from the relay"
    );
  });

  it("server-side chat relay does not short-circuit with 'Missing provider API key'", async () => {
    // /api/chat targets a real provider host (unreachable in this sandbox), but
    // the assertion that matters for isolation: with a vault key present, the
    // route must get past key resolution (env/vault path) instead of failing
    // with the browser-key-required error.
    await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "openai", key: "sk-vault-openai-for-relay" })
    });
    const res = await fetch(url("/api/chat"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({
        providerId: "openai",
        modelId: "gpt-4o-mini",
        messages: [{ role: "user", content: "hi" }],
        stream: false,
        fastFailover: true,
        routingMode: "manuel"
      })
    });
    const text = await res.text();
    assert.equal(
      text.includes("Missing provider API key"),
      false,
      `vault key was not resolved server-side: ${text.slice(0, 300)}`
    );
  });
});
