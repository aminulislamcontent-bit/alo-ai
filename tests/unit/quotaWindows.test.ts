import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { useTempGatewayDataDir } from "../helpers/env";

let store: typeof import("../../src/core/gateway/gatewayStore");

before(async () => {
  useTempGatewayDataDir("alo-quota-windows-");
  store = await import("../../src/core/gateway/gatewayStore");
});

describe("quota window keys and resets (UTC)", () => {
  // 2026-12-27 is a Sunday. Its ISO week is 2026-W52; the next ISO week
  // (2026-W53) begins Monday 2026-12-28. 2026 has 53 ISO weeks (Jan 1 = Thu).
  const sunday = new Date("2026-12-27T12:00:00.000Z");

  it("derives day, ISO-week and month keys", () => {
    assert.equal(store.quotaWindowKey("day", sunday), "2026-12-27");
    assert.equal(store.quotaWindowKey("week", sunday), "2026-W52");
    assert.equal(store.quotaWindowKey("month", sunday), "2026-12");
    assert.equal(store.quotaWindowKey("week", new Date("2026-12-28T00:00:00.000Z")), "2026-W53");
    // New-year dates can still belong to the previous ISO week-year.
    assert.equal(store.quotaWindowKey("week", new Date("2027-01-01T12:00:00.000Z")), "2026-W53");
  });

  it("computes the next window boundary in UTC", () => {
    assert.equal(store.quotaWindowResetAt("day", sunday), "2026-12-28T00:00:00.000Z");
    assert.equal(store.quotaWindowResetAt("week", sunday), "2026-12-28T00:00:00.000Z");
    assert.equal(store.quotaWindowResetAt("month", sunday), "2027-01-01T00:00:00.000Z");
    assert.equal(
      store.quotaWindowResetAt("week", new Date("2026-12-28T00:00:00.000Z")),
      "2027-01-04T00:00:00.000Z"
    );
  });
});

describe("rollQuotaWindow lazy rollover", () => {
  it("zeroes the counter when the week rolls over and reports the roll", () => {
    const rec: any = {
      quotaWindow: "week",
      windowTokenQuota: 1000,
      usedTokensInWindow: 900,
      usageWindowKey: "2026-W52",
      windowResetsAt: "2026-12-28T00:00:00.000Z"
    };
    const rolled = store.rollQuotaWindow(rec, new Date("2026-12-28T01:00:00.000Z"));
    assert.equal(rolled, true);
    assert.equal(rec.usedTokensInWindow, 0);
    assert.equal(rec.usageWindowKey, "2026-W53");
    assert.equal(rec.windowResetsAt, "2027-01-04T00:00:00.000Z");
  });

  it("adopts the current key without zeroing for legacy records", () => {
    const rec: any = { quotaWindow: "month", windowTokenQuota: 500, usedTokensInWindow: 123 };
    const rolled = store.rollQuotaWindow(rec, new Date("2026-12-27T12:00:00.000Z"));
    assert.equal(rolled, false);
    assert.equal(rec.usedTokensInWindow, 123);
    assert.equal(rec.usageWindowKey, "2026-12");
    assert.equal(rec.windowResetsAt, "2027-01-01T00:00:00.000Z");
  });

  it("leaves records without a quota window untouched", () => {
    const rec: any = { usedTokensInWindow: 5 };
    assert.equal(store.rollQuotaWindow(rec, new Date("2026-12-27T12:00:00.000Z")), false);
    assert.equal(rec.usageWindowKey, undefined);
  });

  it("flags exhaustion only when a window budget is configured", () => {
    assert.equal(store.isWindowQuotaExhausted({ quotaWindow: "week", windowTokenQuota: 100, usedTokensInWindow: 100 }), true);
    assert.equal(store.isWindowQuotaExhausted({ quotaWindow: "month", windowTokenQuota: 100, usedTokensInWindow: 99 }), false);
    assert.equal(store.isWindowQuotaExhausted({ usedTokensInWindow: 999999 }), false);
    assert.equal(store.isWindowQuotaExhausted({ quotaWindow: "week", usedTokensInWindow: 999999 }), false);
  });
});

describe("provider accounts: window budgets drive the rotation loop", () => {
  it("persists quotaWindow/windowTokenQuota on create", async () => {
    const acct = await store.upsertProviderAccount({
      provider: "openai",
      label: "weekly-free",
      secretKey: "sk-test-weekly",
      quotaWindow: "week",
      windowTokenQuota: 1000,
      dailyTokenQuota: 100000
    });
    assert.equal(acct.quotaWindow, "week");
    assert.equal(acct.windowTokenQuota, 1000);
    assert.equal(acct.usedTokensInWindow, 0);
    assert.match(acct.usageWindowKey || "", /^\d{4}-W\d{2}$/);
    assert.ok(acct.windowResetsAt);

    const status = store.getWindowQuotaStatus(acct);
    assert.equal(status.exhausted, false);
    assert.equal(status.remainingTokens, 1000);
  });

  it("skips a window-exhausted account and rotates to the next one", async () => {
    const exhausted = await store.upsertProviderAccount({
      provider: "openai",
      label: "weekly-exhausted",
      secretKey: "sk-test-exhausted",
      quotaWindow: "week",
      windowTokenQuota: 100,
      dailyTokenQuota: 100000
    });
    const fallback = await store.upsertProviderAccount({
      provider: "openai",
      label: "daily-fallback",
      secretKey: "sk-test-fallback",
      dailyTokenQuota: 100000
    });

    await store.recordAccountOutcome({
      accountId: exhausted.id,
      success: true,
      tokensUsed: 100
    });

    const candidates = store.getCandidateAccountsForProvider("openai", "priority_failover");
    const ids = candidates.map((c) => c.account?.id);
    assert.ok(!ids.includes(exhausted.id), "window-exhausted account must be skipped");
    assert.ok(ids.includes(fallback.id), "fallback account must remain eligible");
  });

  it("resets the window counter when the window kind changes", async () => {
    const acct = await store.upsertProviderAccount({
      provider: "openai",
      label: "window-switcher",
      secretKey: "sk-test-switch",
      quotaWindow: "week",
      windowTokenQuota: 5000,
      dailyTokenQuota: 100000
    });
    await store.recordAccountOutcome({ accountId: acct.id, success: true, tokensUsed: 400 });

    const updated = await store.upsertProviderAccount({
      id: acct.id,
      provider: "openai",
      label: "window-switcher",
      quotaWindow: "month",
      windowTokenQuota: 9000
    });
    assert.equal(updated.quotaWindow, "month");
    assert.equal(updated.windowTokenQuota, 9000);
    assert.equal(updated.usedTokensInWindow, 0);
    assert.match(updated.usageWindowKey || "", /^\d{4}-\d{2}$/);

    const persisted = JSON.parse(
      fs.readFileSync(`${process.env.ALO_GATEWAY_DATA_DIR}/alo_gateway_store.json`, "utf-8")
    );
    const stored = persisted.accounts.find((a: any) => a.id === acct.id);
    assert.equal(stored.quotaWindow, "month");
    assert.equal(stored.usedTokensInWindow, 0);
  });
});
