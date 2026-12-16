import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  PROVIDER_STORAGE_KEY,
  LEGACY_MUAH_PROVIDER_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  LEGACY_MUAH_SESSION_STORAGE_KEY,
  parseCustomProviders,
  serializeCustomProviders,
  readLegacyProviderSeed,
  migrateLegacyProviderKeys,
  migrateLegacySessions,
  purgeLegacyProviderStorage
} from "../../src/lib/storageMigration";
import type { CustomProvider } from "../../src/types";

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

let storage: MemoryStorage;
beforeEach(() => {
  storage = new MemoryStorage();
});

const legacyProvider = (id: string, apiKey?: string) => ({
  id,
  name: `GPU ${id}`,
  baseUrl: "https://gpu.example/v1",
  ...(apiKey ? { apiKey } : {}),
  modelId: "meta/llama",
  isActive: true
});

describe("custom provider storage sanitization", () => {
  it("strips apiKey when parsing stored entries", () => {
    const raw = JSON.stringify([legacyProvider("custom-1", "sk-secret-value")]);
    const { providers, pendingKeys } = parseCustomProviders(raw);
    assert.equal(providers.length, 1);
    assert.equal((providers[0] as any).apiKey, undefined);
    assert.deepEqual(pendingKeys, [{ id: "custom-1", key: "sk-secret-value" }]);
  });

  it("serializeCustomProviders never emits an apiKey field", () => {
    const providers = [
      { ...legacyProvider("custom-2"), apiKey: "sk-should-not-persist" } as CustomProvider
    ];
    const out = serializeCustomProviders(providers);
    assert.equal(out.includes("sk-should-not-persist"), false);
    assert.equal(out.includes("apiKey"), false);
  });

  it("tolerates malformed JSON without throwing", () => {
    assert.deepEqual(parseCustomProviders("{not json"), { providers: [], pendingKeys: [] });
    assert.deepEqual(parseCustomProviders(null), { providers: [], pendingKeys: [] });
    assert.deepEqual(parseCustomProviders('{"a":1}'), { providers: [], pendingKeys: [] });
  });

  it("captures pending keys from BOTH current and legacy locations", () => {
    storage.setItem(PROVIDER_STORAGE_KEY, JSON.stringify([legacyProvider("custom-a", "sk-in-current")]));
    storage.setItem(
      LEGACY_MUAH_PROVIDER_STORAGE_KEY,
      JSON.stringify([legacyProvider("custom-b", "sk-in-legacy"), legacyProvider("custom-a", "sk-dup")])
    );
    const seed = readLegacyProviderSeed(storage as unknown as Storage);
    assert.deepEqual(
      seed.providers.map((p) => p.id),
      ["custom-a"]
    );
    // Deduped by id, current location preferred.
    assert.deepEqual(seed.pendingKeys, [
      { id: "custom-a", key: "sk-in-current" },
      { id: "custom-b", key: "sk-in-legacy" }
    ]);
    assert.equal((seed.providers[0] as any).apiKey, undefined);
  });
});

describe("legacy key migration (idempotent, no data loss)", () => {
  it("purges only when every key migrated successfully", async () => {
    const pending = [
      { id: "custom-1", key: "sk-one" },
      { id: "custom-2", key: "sk-two" }
    ];
    const seen: string[] = [];
    const ok = await migrateLegacyProviderKeys(pending, async (id, key) => {
      seen.push(`${id}=${key}`);
      return id !== "custom-2"; // second key fails
    });
    assert.deepEqual(seen, ["custom-1=sk-one", "custom-2=sk-two"]);
    assert.deepEqual(ok.migratedIds, ["custom-1"]);
    assert.deepEqual(ok.failedKeys, [{ id: "custom-2", key: "sk-two" }]);
    assert.equal(ok.purgeLegacy, false, "must not purge with unmigrated keys");
  });

  it("purges when all keys migrate (and is idempotent on replay)", async () => {
    const pending = [{ id: "custom-1", key: "sk-one" }];
    const first = await migrateLegacyProviderKeys(pending, async () => true);
    assert.equal(first.purgeLegacy, true);
    // Replay: no pending keys → trivially safe to purge.
    const second = await migrateLegacyProviderKeys([], async () => true);
    assert.equal(second.purgeLegacy, true);
    assert.deepEqual(second.migratedIds, []);
  });

  it("treats a thrown poster as a failure, never as success", async () => {
    const out = await migrateLegacyProviderKeys([{ id: "custom-9", key: "sk-x" }], async () => {
      throw new Error("network down");
    });
    assert.equal(out.purgeLegacy, false);
    assert.equal(out.failedKeys.length, 1);
  });

  it("purgeLegacyProviderStorage removes only the legacy provider entry", () => {
    storage.setItem(PROVIDER_STORAGE_KEY, "[]");
    storage.setItem(LEGACY_MUAH_PROVIDER_STORAGE_KEY, "[{}]");
    purgeLegacyProviderStorage(storage as unknown as Storage);
    assert.equal(storage.getItem(LEGACY_MUAH_PROVIDER_STORAGE_KEY), null);
    assert.equal(storage.getItem(PROVIDER_STORAGE_KEY), "[]");
  });
});

describe("legacy session migration", () => {
  it("copies muah sessions into the current key, then purges the legacy entry", () => {
    storage.setItem(LEGACY_MUAH_SESSION_STORAGE_KEY, JSON.stringify([{ id: "s1" }]));
    const out = migrateLegacySessions(storage as unknown as Storage);
    assert.equal(out.migrated, true);
    assert.equal(out.purgeLegacy, true);
    assert.equal(storage.getItem(SESSION_STORAGE_KEY), JSON.stringify([{ id: "s1" }]));
    assert.equal(storage.getItem(LEGACY_MUAH_SESSION_STORAGE_KEY), null);
  });

  it("never overwrites newer sessions with the legacy copy", () => {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify([{ id: "newer" }]));
    storage.setItem(LEGACY_MUAH_SESSION_STORAGE_KEY, JSON.stringify([{ id: "old" }]));
    const out = migrateLegacySessions(storage as unknown as Storage);
    assert.equal(out.purgeLegacy, true);
    assert.equal(storage.getItem(SESSION_STORAGE_KEY), JSON.stringify([{ id: "newer" }]));
    assert.equal(storage.getItem(LEGACY_MUAH_SESSION_STORAGE_KEY), null);
  });

  it("is a no-op purge when there is no legacy entry", () => {
    const out = migrateLegacySessions(storage as unknown as Storage);
    assert.equal(out.migrated, false);
    assert.equal(out.purgeLegacy, true);
  });
});
