import assert from "node:assert/strict";
import { AloClient, AloClientError } from "../sdk/alo-sdk";

const BASE = process.env.ALO_TEST_BASE_URL || "http://127.0.0.1:3000";
const GEMINI_KEY = process.env.GEMINI_API_KEY || "";

async function apiJson(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) }
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, data: json };
}

async function run() {
  if (!GEMINI_KEY) {
    console.error("GEMINI_API_KEY is not set in environment.");
    process.exit(1);
  }

  const createdAccountIds: string[] = [];
  const createdKeyIds: string[] = [];
  let originalAloAuto: any = null;

  try {
    console.log("=== STEP 0: Snapshot existing alo-auto routing ===");
    const initialState = await apiJson("/api/gateway/state");
    assert.equal(initialState.ok, true);
    originalAloAuto = initialState.data.state.combos.find((c: any) => c.id === "alo-auto");
    assert.ok(originalAloAuto, "alo-auto stable alias must exist");

    console.log("=== STEP 1: Connect >= 2 real providers + failure test account ===");
    const acctGoogleRes = await apiJson("/api/gateway/accounts", {
      method: "POST",
      body: JSON.stringify({
        provider: "google",
        label: "Verify Google Native",
        authType: "api_key",
        secretKey: GEMINI_KEY,
        priority: 1
      })
    });
    assert.equal(acctGoogleRes.ok, true);
    const googleAcctId = acctGoogleRes.data.account.id;
    createdAccountIds.push(googleAcctId);

    const acctOpenAiCompatRes = await apiJson("/api/gateway/accounts", {
      method: "POST",
      body: JSON.stringify({
        provider: "gemini-openai",
        label: "Verify Gemini OpenAI-Compatible",
        authType: "api_key",
        secretKey: GEMINI_KEY,
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
        priority: 1
      })
    });
    assert.equal(acctOpenAiCompatRes.ok, true);
    const gemOpenAiAcctId = acctOpenAiCompatRes.data.account.id;
    createdAccountIds.push(gemOpenAiAcctId);

    const acctBadOpenRouterRes = await apiJson("/api/gateway/accounts", {
      method: "POST",
      body: JSON.stringify({
        provider: "openrouter",
        label: "Verify Failover Probe (Invalid Key)",
        authType: "api_key",
        secretKey: "sk-or-v1-invalid-test-token-for-fallback",
        priority: 1
      })
    });
    assert.equal(acctBadOpenRouterRes.ok, true);
    const badOrAcctId = acctBadOpenRouterRes.data.account.id;
    createdAccountIds.push(badOrAcctId);

    console.log("=== STEP 2: Real upstream verification ===");
    const v1 = await apiJson(`/api/gateway/accounts/${googleAcctId}/verify`, { method: "POST" });
    assert.equal(v1.data.verification.ok, true, `Google verify failed: ${v1.data.verification.error}`);
    const discoveredNativeModels: string[] = v1.data.verification.discoveredModels || [];
    console.log(`Google Native verified: ${discoveredNativeModels.length} models (${v1.data.verification.latencyMs}ms)`);

    const nativeModel =
      discoveredNativeModels.find((m) => m === "gemini-3.5-flash-lite") ||
      discoveredNativeModels.find((m) => m === "gemini-3.1-flash-lite") ||
      "gemini-3.5-flash-lite";

    const v2 = await apiJson(`/api/gateway/accounts/${gemOpenAiAcctId}/verify`, { method: "POST" });
    assert.equal(v2.data.verification.ok, true, `Gemini-OpenAI verify failed: ${v2.data.verification.error}`);
    const discoveredOpenAiModels: string[] = v2.data.verification.discoveredModels || [];
    console.log(`Gemini OpenAI-Compat verified: ${discoveredOpenAiModels.length} models (${v2.data.verification.latencyMs}ms)`);

    const compatModel =
      discoveredOpenAiModels.find((m) => m === "gemini-3.5-flash-lite") ||
      discoveredOpenAiModels.find((m) => m === "gemini-3.1-flash-lite") ||
      "gemini-3.5-flash-lite";

    console.log("=== STEP 3: Create scoped ALO API key + restricted key ===");
    const fullKeyRes = await apiJson("/api/gateway/keys", {
      method: "POST",
      body: JSON.stringify({
        name: "Verify Suite Master Key",
        appLabel: "Automated Verification",
        projectScope: "alo-verify-suite",
        scopes: ["chat", "combos", "image", "video", "audio", "embeddings", "tools"],
        rpmLimit: 60,
        dailyTokenQuota: 500000,
        budgetLimitUsd: 5.0
      })
    });
    assert.equal(fullKeyRes.ok, true);
    const fullPlainKey = fullKeyRes.data.plaintextKey;
    createdKeyIds.push(fullKeyRes.data.key.id);

    const restrictedKeyRes = await apiJson("/api/gateway/keys", {
      method: "POST",
      body: JSON.stringify({
        name: "Verify Restricted Key",
        appLabel: "Restricted Client",
        projectScope: "restricted-test",
        scopes: ["chat"],
        allowedModels: ["alo-free"],
        rpmLimit: 30,
        dailyTokenQuota: 100000
      })
    });
    assert.equal(restrictedKeyRes.ok, true);
    const restrictedPlainKey = restrictedKeyRes.data.plaintextKey;
    createdKeyIds.push(restrictedKeyRes.data.key.id);

    // Ensure alo-auto points to google native model (verified live model)
    await apiJson("/api/gateway/combos", {
      method: "POST",
      body: JSON.stringify({
        ...originalAloAuto,
        targets: [
          { provider: "google", model: nativeModel, tier: "free", accountId: googleAcctId }
        ]
      })
    });

    console.log("=== STEP 4 & 5: Call /v1/chat/completions via ALO SDK -> confirm Google Native answered ===");
    const client = new AloClient({
      baseUrl: `${BASE}/v1`,
      apiKey: fullPlainKey,
      defaultModel: "alo-auto"
    });

    const modelsList = await client.listModels();
    assert.ok(modelsList.data.some((m) => m.id === "alo-auto"), "/v1/models must include alo-auto");

    const chat1 = await client.chat({
      messages: [{ role: "user", content: "Reply with exactly: ALO_PROVIDER_ONE_OK" }],
      compression: "off"
    });
    assert.equal(chat1.alo_gateway.provider, "google");
    assert.ok(chat1.choices[0].message.content.length > 0);
    console.log(`Call 1 OK -> provider=${chat1.alo_gateway.provider}, model=${chat1.model}, tokens=${chat1.usage.total_tokens}, source=${chat1.alo_gateway.tokenSource}`);

    console.log("=== STEP 6, 7 & 8: Switch alo-auto routing in Dashboard to gemini-openai; call with ZERO client changes ===");
    const switchRes = await apiJson("/api/gateway/combos", {
      method: "POST",
      body: JSON.stringify({
        ...originalAloAuto,
        targets: [{ provider: "gemini-openai", model: compatModel, tier: "free", accountId: gemOpenAiAcctId }]
      })
    });
    assert.equal(switchRes.ok, true);

    const chat2 = await client.chat({
      messages: [{ role: "user", content: "Reply with exactly: ALO_PROVIDER_TWO_OK" }],
      compression: "off"
    });
    assert.equal(chat2.alo_gateway.provider, "gemini-openai");
    assert.ok(chat2.choices[0].message.content.length > 0);
    console.log(`Call 2 OK -> provider=${chat2.alo_gateway.provider}, model=${chat2.model}, tokens=${chat2.usage.total_tokens}, source=${chat2.alo_gateway.tokenSource}`);

    console.log("=== STEP 9: Failure handling + controlled fallback (invalid openrouter -> google) ===");
    await apiJson("/api/gateway/combos", {
      method: "POST",
      body: JSON.stringify({
        ...originalAloAuto,
        targets: [
          { provider: "openrouter", model: "openrouter/free", tier: "free", accountId: badOrAcctId },
          { provider: "google", model: nativeModel, tier: "free", accountId: googleAcctId }
        ]
      })
    });

    const chat3 = await client.chat({
      messages: [{ role: "user", content: "Reply with exactly: ALO_FALLBACK_OK" }],
      compression: "off"
    });
    assert.equal(chat3.alo_gateway.provider, "google");
    assert.ok(chat3.alo_gateway.failoverAttempts >= 1, "Expected >=1 failover attempt");
    console.log(`Call 3 Failover OK -> provider=${chat3.alo_gateway.provider}, failoverAttempts=${chat3.alo_gateway.failoverAttempts}`);

    console.log("=== STEP 10: Verify Quota Ledger, Token Provenance & Secret Redaction ===");
    const afterState = await apiJson("/api/gateway/state");
    const ledger = afterState.data.state.ledger;
    const suiteRows = ledger.filter((r: any) => r.aloKeyId === fullKeyRes.data.key.id);
    assert.equal(suiteRows.length, 3, "Expected exactly 3 ledger rows for 3 calls (no retry double counting)");
    assert.equal(suiteRows[0].status, "failover");

    const serializedAudit = JSON.stringify(afterState.data.state.auditLogs);
    assert.equal(serializedAudit.includes(GEMINI_KEY), false, "Audit logs must NEVER contain raw upstream API keys");
    assert.equal(serializedAudit.includes(fullPlainKey), false, "Audit logs must NEVER contain plaintext ALO keys");
    console.log(`Ledger & Audit verified: 3 suite rows, 0 leaked secrets, reportedTokens=${afterState.data.state.summary.providerReportedTokens}`);

    console.log("=== STEP 11: Key restriction (403) & Key revocation (401) ===");
    const restrictedClient = new AloClient({ baseUrl: `${BASE}/v1`, apiKey: restrictedPlainKey });
    let blockedModel = false;
    try {
      await restrictedClient.chat({
        model: "alo-auto",
        messages: [{ role: "user", content: "Should fail model allowlist" }]
      });
    } catch (err) {
      if (err instanceof AloClientError && err.status === 403) {
        blockedModel = true;
      }
    }
    assert.equal(blockedModel, true, "Restricted key calling disallowed model must return 403");

    // Revoke master key and confirm 401
    const revokeRes = await apiJson(`/api/gateway/keys/${fullKeyRes.data.key.id}/revoke`, { method: "POST" });
    assert.equal(revokeRes.ok, true);

    let rejectedRevoked = false;
    try {
      await client.chat({ messages: [{ role: "user", content: "Should fail 401" }] });
    } catch (err) {
      if (err instanceof AloClientError && err.status === 401) {
        rejectedRevoked = true;
      }
    }
    assert.equal(rejectedRevoked, true, "Revoked key must be rejected with 401");
    console.log("Key restriction (403) & revocation (401) verified.");
    console.log("ALL 11 VERIFICATION STEPS PASSED.");
  } finally {
    // Restore alo-auto & clean up temporary test records
    if (originalAloAuto) {
      await apiJson("/api/gateway/combos", { method: "POST", body: JSON.stringify(originalAloAuto) }).catch(() => {});
    }
    for (const id of createdAccountIds) {
      await apiJson(`/api/gateway/accounts/${id}`, { method: "DELETE" }).catch(() => {});
    }
    for (const id of createdKeyIds) {
      await apiJson(`/api/gateway/keys/${id}`, { method: "DELETE" }).catch(() => {});
    }
  }
}

run().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
