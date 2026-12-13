import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import type { AddressInfo } from "net";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

/**
 * Phase 6 — platform regression across control-plane boundaries.
 *
 * Mock vs live: EVERY upstream in this file is a local mock server; the
 * sandbox has no egress to real providers. Nothing here claims a live
 * provider call. Quota, idempotency, failover-ledger and backup behaviour
 * are covered by their own suites (rateLimits, gatewayStore, failover,
 * backupRestore, storageMigration) and cited in the evidence report.
 */

let server: TestServer;
const mockHits: Array<{ url: string; body?: string }> = [];
let mockServer: http.Server;
let mockPort = 0;
let aloKey = "";

const PAYLOAD =
  "STREAM-NO-REPLAY-PAYLOAD-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789-end";

before(async () => {
  server = await startTestServer();

  mockServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      mockHits.push({ url: req.url || "/", body });
      // Shape that satisfies openai-compatible AND ollama-native parsers.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: PAYLOAD }, finish_reason: "stop" }],
          message: { role: "assistant", content: PAYLOAD },
          response: PAYLOAD,
          usage: { prompt_tokens: 5, completion_tokens: 7 }
        })
      );
    });
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  mockPort = (mockServer.address() as AddressInfo).port;

  // Local-AI account (loopback is the explicit local-AI exception).
  const acc = await fetch(`${server.baseUrl}/api/gateway/accounts`, {
    method: "POST",
    headers: adminHeaders(server),
    body: JSON.stringify({
      id: "acc-platform-mock",
      provider: "ollama",
      label: "platform mock",
      baseUrl: `http://127.0.0.1:${mockPort}`
    })
  });
  if (acc.status !== 200) assert.fail(`account create failed: ${await acc.text()}`);

  // Custom routing alias (workflow/combo chain) targeting the mock account.
  const combo = await fetch(`${server.baseUrl}/api/gateway/combos`, {
    method: "POST",
    headers: adminHeaders(server),
    body: JSON.stringify({
      id: "alo-mocktest",
      name: "Mock Test Alias",
      targets: [{ provider: "ollama", model: "llama-mock", tier: "free" }]
    })
  });
  if (combo.status !== 200) assert.fail(`combo create failed: ${await combo.text()}`);

  const keyRes = await fetch(`${server.baseUrl}/api/gateway/keys`, {
    method: "POST",
    headers: adminHeaders(server),
    body: JSON.stringify({ name: "platform-regression", scopes: ["chat"] })
  });
  const keyBody = await keyRes.json().catch(() => ({}));
  if (keyRes.status !== 200) assert.fail(`key create failed: ${JSON.stringify(keyBody)}`);
  aloKey = String(keyBody.plaintextKey || keyBody.key || "");
  assert.ok(aloKey.startsWith("alo-live-"), `unexpected key shape: ${aloKey}`);
});

after(async () => {
  await server.stop();
  mockServer.close();
});

const url = (p: string) => `${server.baseUrl}${p}`;

describe("Phase 6: /v1 auth boundary (ALO keys on every route)", () => {
  const v1Routes: Array<[string, string]> = [
    ["GET", "/v1/models"],
    ["POST", "/v1/chat/completions"],
    ["POST", "/v1/messages"],
    ["POST", "/v1/gemini/generateContent"],
    ["POST", "/v1/embeddings"],
    ["POST", "/v1/images/generations"],
    ["POST", "/v1/videos/generations"],
    ["GET", "/v1/videos/generations/job-1"],
    ["POST", "/v1/audio/speech"],
    ["POST", "/v1/audio/transcriptions"],
    ["POST", "/v1/tools/web-search"],
    ["POST", "/v1/tools/web-fetch"]
  ];

  it("rejects every /v1 route without an ALO key", async () => {
    for (const [method, path] of v1Routes) {
      const res = await fetch(url(path), {
        method,
        headers: { "content-type": "application/json" },
        body: method === "POST" ? JSON.stringify({}) : undefined
      });
      assert.equal(res.status, 401, `${method} ${path} must require an ALO key (got ${res.status})`);
      const text = await res.text();
      assert.match(text, /key/i, `${method} ${path}: ${text.slice(0, 120)}`);
    }
  });

  it("still serves the public endpoints without auth", async () => {
    const health = await fetch(url("/api/health"));
    assert.notEqual(health.status, 401);
    const sessionGet = await fetch(url("/api/session"));
    assert.notEqual(sessionGet.status, 401);
    // POST /api/session authenticates the admin token BY DESIGN (it is the
    // session exchange), so it is not part of the exemption sweep.
  });

  it("denies control-plane extras without admin auth", async () => {
    for (const path of ["/api/gateway/sdk", "/api/gateway/audit-logs", "/api/gateway/combos"]) {
      const res = await fetch(url(path), { headers: { "content-type": "application/json" } });
      assert.equal(res.status, 401, `${path} must be admin/session gated (got ${res.status})`);
    }
    // POST-only route: GET would fall through to the SPA fallback (200).
    const vk = await fetch(url("/api/validate-key"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    });
    assert.equal(vk.status, 401, `/api/validate-key must be admin/session gated (got ${vk.status})`);
  });
});

describe("Phase 6: stable aliases (9) and SDK contract", () => {
  it("seeds exactly the 9 stable routing aliases", async () => {
    const res = await fetch(url("/api/gateway/state"), { headers: adminHeaders(server) });
    const body = await res.json();
    const aliases = (body.state?.combos || body.combos || []).filter((c: any) => c.isStableAlias);
    const ids = aliases.map((c: any) => c.id).sort();
    assert.deepEqual(ids, [
      "alo-audio",
      "alo-auto",
      "alo-coding",
      "alo-fast",
      "alo-free",
      "alo-image",
      "alo-local",
      "alo-reasoning",
      "alo-video"
    ]);
    assert.ok(aliases.every((c: any) => c.isActive), "every stable alias must be active");
  });

  it("serves the SDK artifact", async () => {
    const res = await fetch(url("/api/gateway/sdk"), { headers: adminHeaders(server) });
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.filename, "alo-sdk.ts");
    assert.ok(String(body.code || "").length > 100, "SDK source must be non-trivial");
  });
});

describe("Phase 6: streaming without replay", () => {
  it("delivers the upstream payload exactly once across SSE chunks", async () => {
    const res = await fetch(url("/v1/chat/completions"), {
      method: "POST",
      headers: {
        authorization: `Bearer ${aloKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: "alo-mocktest",
        messages: [{ role: "user", content: "ping" }],
        stream: true
      })
    });
    if (res.status !== 200) assert.fail(`stream request failed: ${await res.text()}`);
    assert.match(res.headers.get("content-type") || "", /event-stream/);

    const raw = await res.text();
    const dataLines = raw
      .split("\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => l.slice(6));
    assert.ok(dataLines.length > 1, `expected multiple SSE chunks, got ${dataLines.length}`);

    let joined = "";
    let sawDone = false;
    for (const line of dataLines) {
      if (line.trim() === "[DONE]") {
        sawDone = true;
        continue;
      }
      const chunk = JSON.parse(line);
      const piece = chunk.choices?.[0]?.delta?.content;
      if (typeof piece === "string") joined += piece;
    }

    assert.equal(
      joined,
      PAYLOAD,
      `stream must deliver the payload exactly once (got ${joined.length} chars, expected ${PAYLOAD.length})`
    );
    assert.equal(joined.indexOf(PAYLOAD) === joined.lastIndexOf(PAYLOAD), true, "payload replayed");
    assert.equal(sawDone, true, "stream must terminate with [DONE]");
    assert.equal(mockHits.filter((h) => h.url.includes("chat")).length >= 1, true);
  });

  it("answers a non-streaming request through the same alias", async () => {
    const res = await fetch(url("/v1/chat/completions"), {
      method: "POST",
      headers: {
        authorization: `Bearer ${aloKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: "alo-mocktest",
        messages: [{ role: "user", content: "ping" }],
        stream: false
      })
    });
    if (res.status !== 200) assert.fail(`non-stream request failed: ${await res.text()}`);
    const body = await res.json();
    assert.equal(body.choices?.[0]?.message?.content, PAYLOAD);
  });
});

describe("Phase 6: audit log surface", () => {
  it("exposes audit entries to the admin without secret material", async () => {
    const res = await fetch(url("/api/gateway/audit-logs"), { headers: adminHeaders(server) });
    const body = await res.json();
    assert.equal(body.success, true);
    assert.ok(Array.isArray(body.auditLogs));
    const serialized = JSON.stringify(body.auditLogs);
    assert.equal(serialized.includes(aloKey), false, "ALO key must never appear in audit logs");
  });
});
