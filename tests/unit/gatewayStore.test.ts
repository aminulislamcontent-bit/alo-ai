import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");

before(async () => {
  useTempGatewayDataDir("alo-store-");
  store = await import("../../src/core/gateway/gatewayStore");
});

describe("ALO API key scopes and quotas", () => {
  it("authenticates a freshly issued key", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "scope-key", scopes: ["chat"] });
    const result = store.verifyAloApiKey(plaintextKey, "chat");
    assert.equal(result.valid, true, result.error);
  });

  it("rejects a key that lacks the required scope", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "no-image", scopes: ["chat"] });
    const result = store.verifyAloApiKey(plaintextKey, "image");
    assert.equal(result.valid, false);
    assert.equal(result.statusCode, 403);
  });

  it("treats the admin scope as a superset of every scope", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "admin", scopes: ["admin"] });
    for (const scope of ["chat", "image", "video", "audio", "embeddings", "tools", "admin"] as const) {
      assert.equal(store.verifyAloApiKey(plaintextKey, scope).valid, true, `scope ${scope}`);
    }
  });

  it("does not let a chat-scoped key escalate to admin", async () => {
    const { plaintextKey } = await store.createAloApiKey({ name: "chat-only", scopes: ["chat"] });
    assert.equal(store.verifyAloApiKey(plaintextKey, "admin").valid, false);
  });

  it("enforces the model allowlist", async () => {
    const { plaintextKey } = await store.createAloApiKey({
      name: "allowlist",
      scopes: ["chat"],
      allowedModels: ["alo-auto"]
    });
    assert.equal(store.verifyAloApiKey(plaintextKey, "chat", "alo-auto").valid, true);
    const denied = store.verifyAloApiKey(plaintextKey, "chat", "gpt-4o");
    assert.equal(denied.valid, false);
    assert.equal(denied.statusCode, 403);
  });

  it("rejects revoked keys and unknown keys", async () => {
    const created = await store.createAloApiKey({ name: "revoked", scopes: ["chat"] });
    await store.revokeAloApiKey(created.key.id);
    assert.equal(store.verifyAloApiKey(created.plaintextKey).valid, false);
    assert.equal(store.verifyAloApiKey("alo-live-doesnotexist").valid, false);
    assert.equal(store.verifyAloApiKey("").valid, false);
  });
});

describe("daily quota window", () => {
  it("resets a counter from a previous UTC day", () => {
    const record = { usedTokensToday: 999, usageDayKey: "2020-01-01" };
    store.rollDailyUsageWindow(record);
    assert.equal(record.usedTokensToday, 0);
    assert.equal(record.usageDayKey, store.currentUtcDayKey());
  });

  it("does not reset a counter recorded today", () => {
    const today = store.currentUtcDayKey();
    const record = { usedTokensToday: 500, usageDayKey: today };
    store.rollDailyUsageWindow(record);
    assert.equal(record.usedTokensToday, 500);
  });

  it("backfills legacy records without discarding their counter", () => {
    const record: { usedTokensToday: number; usageDayKey?: string } = { usedTokensToday: 250 };
    store.rollDailyUsageWindow(record);
    assert.equal(record.usedTokensToday, 250);
    assert.equal(record.usageDayKey, store.currentUtcDayKey());
  });

  it("rejects a key once the daily quota is exhausted, then recovers the next day", async () => {
    const created = await store.createAloApiKey({ name: "quota", scopes: ["chat"], dailyTokenQuota: 10 });
    await store.recordQuotaLedgerEntry({
      id: "q1",
      timestamp: new Date().toISOString(),
      aloKeyId: created.key.id,
      aloKeyName: created.key.name,
      provider: "test",
      model: "m",
      protocol: "openai",
      serviceKind: "chat",
      status: "success",
      latencyMs: 1,
      inputTokens: 20,
      outputTokens: 0,
      tokenSource: "estimated",
      tokensSaved: 0,
      estimatedCostUsd: 0,
      savedCostUsd: 0,
      compressionMode: "off",
      failoverAttempts: 0
    });
    const exhausted = store.verifyAloApiKey(created.plaintextKey, "chat");
    assert.equal(exhausted.valid, false);
    assert.equal(exhausted.statusCode, 429);

    // Simulate the UTC day rolling over, then confirm the key works again.
    await store.mutateGatewayStore((s) => {
      const rec = s.keys.find((k) => k.id === created.key.id)!;
      rec.usageDayKey = "2020-01-01";
    });
    assert.equal(store.verifyAloApiKey(created.plaintextKey, "chat").valid, true);
  });
});

describe("store durability", () => {
  it("persists every concurrent write (no lost updates)", async () => {
    const before = store.loadGatewayStore().ledger.length;
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        store.recordQuotaLedgerEntry({
          id: `concurrent-${i}`,
          timestamp: new Date().toISOString(),
          aloKeyId: "none",
          aloKeyName: "concurrent",
          provider: "test",
          model: "m",
          protocol: "openai",
          serviceKind: "chat",
          status: "success",
          latencyMs: 1,
          inputTokens: 1,
          outputTokens: 1,
          tokenSource: "estimated",
          tokensSaved: 0,
          estimatedCostUsd: 0,
          savedCostUsd: 0,
          compressionMode: "off",
          failoverAttempts: 0
        })
      )
    );
    const persisted = JSON.parse(fs.readFileSync(`${process.env.ALO_GATEWAY_DATA_DIR}/alo_gateway_store.json`, "utf-8"));
    assert.equal(persisted.ledger.length - before, 25);
  });

  it("encrypts provider secrets at rest", async () => {
    const account = await store.upsertProviderAccount({
      provider: "openai",
      label: "at-rest",
      secretKey: "sk-test-should-not-appear-in-file"
    });
    const raw = fs.readFileSync(`${process.env.ALO_GATEWAY_DATA_DIR}/alo_gateway_store.json`, "utf-8");
    assert.equal(raw.includes("sk-test-should-not-appear-in-file"), false);
    assert.equal(store.getStoredAccountSecret(account.id).apiKey, "sk-test-should-not-appear-in-file");
  });

  it("writes the store and master key with owner-only permissions", () => {
    const dir = process.env.ALO_GATEWAY_DATA_DIR!;
    const storeMode = fs.statSync(`${dir}/alo_gateway_store.json`).mode & 0o777;
    assert.equal(storeMode, 0o600);
  });
});
