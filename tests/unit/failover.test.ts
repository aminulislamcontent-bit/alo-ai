import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { useTempGatewayDataDir } from "../helpers/env";

let engine: typeof import("../../src/core/gateway/gatewayEngine");
let store: typeof import("../../src/core/gateway/gatewayStore");
const originalFetch = globalThis.fetch;
const calls: Array<{ url: string; model: string }> = [];

before(async () => {
  useTempGatewayDataDir("alo-failover-");
  store = await import("../../src/core/gateway/gatewayStore");
  engine = await import("../../src/core/gateway/gatewayEngine");

  // Stub the upstream: first account returns 500, second returns a valid payload.
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input.url;
    const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ url, model: body.model });
    if (calls.length === 1) {
      return new Response(JSON.stringify({ error: { message: "upstream exploded" } }), {
        status: 500,
        headers: { "content-type": "application/json" }
      });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "recovered answer" } }],
        usage: { prompt_tokens: 11, completion_tokens: 7 }
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  await store.upsertProviderAccount({
    provider: "openai",
    label: "primary",
    secretKey: "sk-primary",
    priority: 1,
    baseUrl: "https://api.openai.com"
  });
  await store.upsertProviderAccount({
    provider: "openai",
    label: "secondary",
    secretKey: "sk-secondary",
    priority: 2,
    baseUrl: "https://api.openai.com"
  });
});

after(() => {
  globalThis.fetch = originalFetch;
});

describe("provider failover accounting", () => {
  it("fails over to the next account and reports it", async () => {
    calls.length = 0;
    const result = await engine.executeGatewayChat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      protocol: "openai",
      aloKeyId: "key-test",
      aloKeyName: "test"
    });
    assert.equal(result.success, true, result.error);
    assert.equal(result.content, "recovered answer");
    assert.equal(result.failoverAttempts, 1);
    assert.equal(result.trace.length, 2);
    assert.equal(result.trace[0].status, "error");
    assert.equal(result.trace[1].status, "ok");
  });

  it("records exactly one ledger row per request, marked as failover", async () => {
    const rows = store.loadGatewayStore().ledger.filter((r) => r.aloKeyId === "key-test");
    assert.equal(rows.length, 1, "failed retries must not create extra ledger rows");
    assert.equal(rows[0].status, "failover");
    assert.equal(rows[0].failoverAttempts, 1);
    assert.equal(rows[0].tokenSource, "provider_reported");
    assert.equal(rows[0].inputTokens, 11);
    assert.equal(rows[0].outputTokens, 7);
  });

  it("reports a clean failure when every upstream target fails", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "still down" } }), { status: 503 })) as typeof fetch;
    const result = await engine.executeGatewayChat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      protocol: "openai",
      aloKeyId: "key-fail",
      aloKeyName: "fail"
    });
    assert.equal(result.success, false);
    assert.equal(result.statusCode, 502);
    assert.ok(result.trace.every((t) => t.status === "error"));
    const rows = store.loadGatewayStore().ledger.filter((r) => r.aloKeyId === "key-fail");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "error");
  });

  it("marks an account unhealthy on 401 so it is skipped afterwards", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 })) as typeof fetch;
    await engine.executeGatewayChat({
      model: "gpt-4o",
      messages: [{ role: "user", content: "hello" }],
      protocol: "openai",
      aloKeyId: "key-401",
      aloKeyName: "401"
    });
    const accounts = store.loadGatewayStore().accounts.filter((a) => a.provider === "openai");
    assert.ok(accounts.some((a) => a.healthStatus === "needs_reauth"));
  });
});
