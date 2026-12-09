import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(async () => {
  await server.stop();
});

const url = (p: string) => `${server.baseUrl}${p}`;

describe("centralised error handling", () => {
  it("returns a redacted JSON error for malformed JSON bodies", async () => {
    const res = await fetch(url("/api/credentials"), {
      method: "POST",
      headers: adminHeaders(server),
      body: "{not valid json"
    });
    assert.equal(res.status >= 400, true);
    const text = await res.text();
    // Express's default HTML error page would contain a stack trace.
    assert.equal(text.includes("<html"), false, "leaked Express default HTML error page");
    assert.equal(/at .*server\.ts|node_modules/.test(text), false, "leaked a stack trace");
  });

  it("does not leak internals for unknown API routes", async () => {
    const res = await fetch(url("/api/does-not-exist-" + Date.now()), {
      headers: adminHeaders(server)
    });
    const text = await res.text();
    assert.equal(/node_modules|at Object\./.test(text), false);
  });

  it("keeps the JSON error envelope when a gateway call fails", async () => {
    // Force an upstream failure: no provider accounts are configured.
    const res = await fetch(url("/v1/chat/completions"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer alo-live-invalid" },
      body: JSON.stringify({ model: "alo-auto", messages: [{ role: "user", content: "hi" }] })
    });
    const body = await res.json();
    assert.equal(typeof body.error, "object");
    assert.equal(typeof body.error.message, "string");
    // The documented error contract, not a raw exception.
    assert.equal(JSON.stringify(body).includes("Error: "), false);
  });
});
