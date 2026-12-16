import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import fs from "fs";
import path from "path";
import type { AddressInfo } from "net";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

/**
 * Phase 2 — async error reliability against the real built server.
 *
 * Scenarios: upstream timeout, malformed provider response, storage failure,
 * audit-log write failure, and graceful shutdown. Mock vs live: every upstream
 * here is a local mock; no live provider is contacted.
 */

let mock: http.Server;
let mockPort = 0;
let mockMode: "hang" | "html" | "ok" = "ok";

before(async () => {
  mock = http.createServer((req, res) => {
    if (mockMode === "hang") {
      // Never respond — the relay must hit its own timeout.
      return;
    }
    if (mockMode === "html") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html><body>not json</body></html>");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      })
    );
  });
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  mockPort = (mock.address() as AddressInfo).port;
});

after(async () => {
  await new Promise<void>((resolve) => mock.close(() => resolve()));
});

describe("upstream failure modes never kill the process", () => {
  let server: TestServer;
  before(async () => {
    server = await startTestServer({ ALO_ALLOW_PRIVATE_UPSTREAM: "true" });
    await fetch(`${server.baseUrl}/api/credentials`, {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ providerId: "custom-resilience", key: "sk-resilience-key-0001" })
    });
  });
  after(async () => {
    await server.stop();
  });

  const chat = async (timeoutMs: number) => {
    const res = await fetch(`${server.baseUrl}/api/chat/custom`, {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({
        baseUrl: `http://127.0.0.1:${mockPort}/v1`,
        customProviderId: "custom-resilience",
        modelId: "mock-model",
        apiFormat: "openai-compatible",
        timeoutMs,
        messages: [{ role: "user", content: "hi" }]
      })
    });
    return { status: res.status, body: await res.json() };
  };

  it("upstream timeout returns a clean error envelope and the process stays alive", async () => {
    mockMode = "hang";
    const { status, body } = await chat(750);
    assert.equal(status, 500);
    assert.ok(String(body.error || "").toLowerCase().includes("timed out"), `unexpected: ${JSON.stringify(body)}`);
    assert.equal(String(body.error).includes("    at "), false, "stack leaked to client");

    mockMode = "ok";
    const health = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(health.status, 200, "server died after upstream timeout");
  });

  it("malformed provider response returns a clean error envelope and the process stays alive", async () => {
    mockMode = "html";
    const { status, body } = await chat(5_000);
    assert.equal(status, 500);
    assert.ok(
      /Invalid JSON|HTML instead of JSON/.test(String(body.error || "")),
      `unexpected: ${JSON.stringify(body)}`
    );

    mockMode = "ok";
    const health = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(health.status, 200, "server died after malformed upstream response");
  });

  it("storage failure surfaces as a redacted 500, not a crash", async () => {
    const storeFile = path.join(server.dataDir, "alo_gateway_store.json");
    const backup = fs.readFileSync(storeFile);
    fs.rmSync(storeFile);
    fs.mkdirSync(storeFile); // every store read/write now fails with EISDIR
    try {
      const res = await fetch(`${server.baseUrl}/api/credentials`, {
        method: "POST",
        headers: adminHeaders(server),
        body: JSON.stringify({ providerId: "custom-storage-fail", key: "sk-should-fail-cleanly" })
      });
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.ok(body.error, "expected an error message");
      assert.equal(String(body.error).includes("    at "), false, "stack leaked to client");
      assert.equal(String(body.error).includes("EISDIR"), false, "raw fs error leaked to client");
    } finally {
      fs.rmdirSync(storeFile);
      fs.writeFileSync(storeFile, backup);
    }
    const health = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(health.status, 200, "server died after storage failure");
  });
});

describe("audit-log write failure is non-fatal", () => {
  let server: TestServer;
  before(async () => {
    // ALO_LOG_DIR points at a regular file, so appending the audit log fails
    // with ENOTDIR on every request — requests must still succeed.
    const blocker = `${process.cwd()}/tmp/audit-blocker-${Date.now()}`;
    fs.mkdirSync(path.dirname(blocker), { recursive: true });
    fs.writeFileSync(blocker, "not a directory");
    server = await startTestServer({ ALO_LOG_DIR: blocker });
    // Clean up the blocker file once the server has booted (it only matters
    // that ALO_LOG_DIR is not a directory at request time — keep it in place
    // for the whole suite, remove on stop).
    (server as any).__blocker = blocker;
  });
  after(async () => {
    await server.stop();
    const blocker = (server as any).__blocker as string;
    if (blocker) fs.rmSync(blocker, { force: true });
  });

  it("serves requests normally even when the audit log cannot be written", async () => {
    const health = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(health.status, 200);

    const res = await fetch(`${server.baseUrl}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: "definitely-wrong-token-value" })
    });
    // The route itself works; the audit append behind it fails silently.
    assert.equal(res.status, 401);
  });
});

describe("shutdown behaviour", () => {
  it("SIGTERM drains and exits with code 0", async () => {
    const server = await startTestServer();
    const health = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(health.status, 200);
    await server.stop();
    assert.equal(server.getExitCode(), 0, "graceful shutdown must exit 0");
  });
});
