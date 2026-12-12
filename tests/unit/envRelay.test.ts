import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * Audit finding #6: the public relay fell back to server environment
 * credentials, so any ALO key holder could spend the operator's provider quota.
 */
describe("relay must not borrow server environment credentials", () => {
  async function freshStore(env: Record<string, string | undefined>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-envrelay-"));
    process.env.ALO_GATEWAY_DATA_DIR = dir;
    process.env.OPENAI_API_KEY = env.OPENAI_API_KEY;
    process.env.ALO_ALLOW_ENV_CREDENTIALS = env.ALO_ALLOW_ENV_CREDENTIALS;
    const url = new URL("../../src/core/gateway/gatewayStore", import.meta.url);
    return import(`${url.href}?v=${Math.random().toString(36).slice(2)}`);
  }

  it("does not expose an env key by default", async () => {
    const store = await freshStore({ OPENAI_API_KEY: "sk-operator-secret" });
    const candidates = store.getCandidateAccountsForProvider("openai", "priority_failover");
    assert.equal(
      candidates.some((c: any) => c.apiKey === "sk-operator-secret"),
      false,
      "relay borrowed the operator's env credential without opt-in"
    );
  });

  it("uses the env key only when the operator opts in explicitly", async () => {
    const store = await freshStore({
      OPENAI_API_KEY: "sk-operator-secret",
      ALO_ALLOW_ENV_CREDENTIALS: "true"
    });
    const candidates = store.getCandidateAccountsForProvider("openai", "priority_failover");
    assert.equal(
      candidates.some((c: any) => c.apiKey === "sk-operator-secret"),
      true,
      "opt-in flag did not enable the env fallback"
    );
    delete process.env.ALO_ALLOW_ENV_CREDENTIALS;
    delete process.env.OPENAI_API_KEY;
  });

  it("prefers a real pool account over the env key", async () => {
    const store = await freshStore({
      OPENAI_API_KEY: "sk-operator-secret",
      ALO_ALLOW_ENV_CREDENTIALS: "true"
    });
    await store.upsertProviderAccount({ provider: "openai", label: "pool", secretKey: "sk-pool", priority: 1 });
    const candidates = store.getCandidateAccountsForProvider("openai", "priority_failover");
    assert.equal(candidates[0].apiKey, "sk-pool");
    assert.equal(candidates.some((c: any) => c.apiKey === "sk-operator-secret"), false);
    delete process.env.ALO_ALLOW_ENV_CREDENTIALS;
    delete process.env.OPENAI_API_KEY;
  });
});
