import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

/**
 * Regression test for audit finding #7: provider API keys were "encrypted" into
 * localStorage with a passphrase derived from a device id stored next to the
 * ciphertext (plus a hardcoded legacy fallback key). Anyone able to read
 * localStorage could recover every provider key.
 */

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  get length() {
    return this.map.size;
  }
}

const storage = new MemoryStorage();
const writes: Array<{ key: string; value: string }> = [];

beforeEach(() => {
  storage.clear();
  writes.length = 0;
  (globalThis as any).window = {
    localStorage: new Proxy(storage, {
      get(target, prop) {
        const value = (target as any)[prop];
        if (prop === "setItem") {
          return (k: string, v: string) => {
            writes.push({ key: k, value: v });
            target.setItem(k, v);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      }
    }),
    location: { hostname: "console.example.com" }
  };
});

describe("client credential storage", () => {
  it("purges the legacy encrypted cache and its device id", async () => {
    storage.setItem("ai_nexus_keys_secure", "U2FsdGVkX1+abc");
    storage.setItem("ai_nexus_keys", JSON.stringify({ openai: "sk-plaintext" }));
    storage.setItem("ai_nexus_device_id", "abc123def456ghi");

    const mod = await import("../../src/lib/encryption");
    assert.equal(mod.hasLegacyCredentialCache(), true);
    mod.purgeLegacyCredentialCache();
    assert.equal(mod.hasLegacyCredentialCache(), false);
    assert.equal(storage.getItem("ai_nexus_keys_secure"), null);
    assert.equal(storage.getItem("ai_nexus_keys"), null);
    assert.equal(storage.getItem("ai_nexus_device_id"), null);
  });

  it("never writes a provider key to localStorage", async () => {
    const mod = await import("../../src/lib/encryption");
    const originalFetch = globalThis.fetch;
    // Phase 4 contract: the credentials API returns masked metadata only —
    // a `keys` map must never appear in the response at all.
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          providers: ["openai"],
          credentials: [{ providerId: "openai", keyPreview: "sk-tes...abc1", status: "active" }]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    await mod.setApiKey("openai", "sk-should-never-be-stored");
    const providers = await mod.loadVaultProviders();

    globalThis.fetch = originalFetch;
    assert.deepEqual(providers, ["openai"]);
    assert.equal(mod.getVaultProviders().includes("openai"), true);
    for (const write of writes) {
      assert.equal(
        write.value.includes("sk-should-never-be-stored"),
        false,
        `key written to localStorage["${write.key}"]`
      );
    }
    assert.equal(storage.getItem("ai_nexus_keys_secure"), null);
  });

  it("exposes no accessor that returns key material", async () => {
    const mod = await import("../../src/lib/encryption");
    const exported = Object.keys(mod) as string[];
    assert.equal(exported.includes("getApiKeys"), false, "getApiKeys must be gone");
    assert.equal(exported.includes("loadApiKeys"), false, "loadApiKeys must be gone");
    assert.equal(typeof (mod as any).getApiKeys, "undefined");
  });

  it("has no hardcoded fallback passphrase left in the module", async () => {
    const fs = await import("fs");
    const source = fs.readFileSync("src/lib/encryption.ts", "utf-8");
    assert.equal(source.includes("ai_orchestrator_secure_key_123!"), false);
    assert.equal(source.includes("CryptoJS.AES.encrypt"), false);
  });
});
