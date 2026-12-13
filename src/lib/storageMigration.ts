/**
 * Legacy browser-storage migration + credential-safe serialization.
 *
 * SECURITY CONTRACT (credential isolation):
 *  - Provider API keys must never be written to localStorage/sessionStorage.
 *  - `serializeCustomProviders()` is the ONLY sanctioned way to persist the
 *    custom-provider list; it strips any transient `apiKey` field.
 *  - Legacy `muah_ai_*` entries may contain keys from an old build. They are
 *    migrated into the server-side encrypted vault first and purged only after
 *    every key has been stored successfully (idempotent; a partial failure
 *    keeps the legacy entry so the next boot retries the remainder).
 */
import type { CustomProvider } from "../types";

export const PROVIDER_STORAGE_KEY = "alo_ai_custom_providers";
export const LEGACY_MUAH_PROVIDER_STORAGE_KEY = "muah_ai_custom_providers";
export const SESSION_STORAGE_KEY = "alo_ai_sessions";
export const LEGACY_MUAH_SESSION_STORAGE_KEY = "muah_ai_sessions";

export interface PendingProviderKey {
  id: string;
  key: string;
}

export interface ParsedCustomProviders {
  providers: CustomProvider[];
  /** Keys found in legacy storage that still need to move into the vault. */
  pendingKeys: PendingProviderKey[];
}

/** Reads the raw provider list from current or legacy storage locations. */
export function readLegacyProviderRaw(storage?: Storage | null): string | null {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return null;
  try {
    return store.getItem(PROVIDER_STORAGE_KEY) || store.getItem(LEGACY_MUAH_PROVIDER_STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Captures the provider list AND every pending legacy key from BOTH storage
 * locations in one shot. Must run during first render — before any effect can
 * rewrite `alo_ai_custom_providers` with a sanitized copy — otherwise keys that
 * still live only in `muah_ai_custom_providers` would become unreadable.
 */
export function readLegacyProviderSeed(storage?: Storage | null): ParsedCustomProviders {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return { providers: [], pendingKeys: [] };
  let current: string | null = null;
  let legacy: string | null = null;
  try {
    current = store.getItem(PROVIDER_STORAGE_KEY);
    legacy = store.getItem(LEGACY_MUAH_PROVIDER_STORAGE_KEY);
  } catch {
    return { providers: [], pendingKeys: [] };
  }
  // Current list wins for provider config; pending keys are collected from both
  // locations (deduped by provider id, current location preferred).
  const providers = parseCustomProviders(current ?? legacy).providers;
  const seen = new Set<string>();
  const pendingKeys: PendingProviderKey[] = [];
  for (const raw of [current, legacy]) {
    for (const entry of parseCustomProviders(raw).pendingKeys) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      pendingKeys.push(entry);
    }
  }
  return { providers, pendingKeys };
}

/**
 * Parses stored custom providers, extracting any transient `apiKey` fields into
 * `pendingKeys` so the in-memory model never persists them.
 */
export function parseCustomProviders(raw: string | null): ParsedCustomProviders {
  if (!raw) return { providers: [], pendingKeys: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { providers: [], pendingKeys: [] };
  }
  if (!Array.isArray(parsed)) return { providers: [], pendingKeys: [] };

  const providers: CustomProvider[] = [];
  const pendingKeys: PendingProviderKey[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const { apiKey, ...rest } = record;
    providers.push(rest as unknown as CustomProvider);
    if (typeof apiKey === "string" && apiKey.trim() && typeof record.id === "string" && record.id) {
      pendingKeys.push({ id: record.id, key: apiKey.trim() });
    }
  }
  return { providers, pendingKeys };
}

/** Defensive serializer: guarantees no `apiKey` field ever reaches storage. */
export function serializeCustomProviders(providers: CustomProvider[]): string {
  const sanitized = providers.map((p) => {
    const copy = { ...p } as Record<string, unknown>;
    delete copy.apiKey;
    return copy;
  });
  return JSON.stringify(sanitized);
}

export interface MigrationOutcome {
  migratedIds: string[];
  failedKeys: PendingProviderKey[];
  /** True when it is safe to purge the legacy storage entries. */
  purgeLegacy: boolean;
}

/**
 * Moves legacy browser-held provider keys into the server-side vault.
 *
 * Idempotent: providers whose key already exists server-side are treated as
 * migrated (the vault store replaces on re-entry). Purge happens only when
 * every pending key was stored, so a network failure never destroys data.
 */
export async function migrateLegacyProviderKeys(
  pending: PendingProviderKey[],
  postKey: (providerId: string, key: string) => Promise<boolean>
): Promise<MigrationOutcome> {
  const migratedIds: string[] = [];
  const failedKeys: PendingProviderKey[] = [];
  for (const entry of pending) {
    try {
      const ok = await postKey(entry.id, entry.key);
      if (ok) migratedIds.push(entry.id);
      else failedKeys.push(entry);
    } catch {
      failedKeys.push(entry);
    }
  }
  return { migratedIds, failedKeys, purgeLegacy: failedKeys.length === 0 };
}

export interface SessionMigrationOutcome {
  migrated: boolean;
  purgeLegacy: boolean;
}

/**
 * Copies legacy `muah_ai_sessions` into `alo_ai_sessions` when the new key is
 * absent, then marks the legacy entry safe to purge. Never overwrites newer
 * data: if `alo_ai_sessions` already holds sessions, the legacy copy is simply
 * dropped (the current list is authoritative).
 */
export function migrateLegacySessions(storage?: Storage | null): SessionMigrationOutcome {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return { migrated: false, purgeLegacy: false };
  try {
    const legacy = store.getItem(LEGACY_MUAH_SESSION_STORAGE_KEY);
    if (!legacy) return { migrated: false, purgeLegacy: true };
    const current = store.getItem(SESSION_STORAGE_KEY);
    if (!current || current === "[]") {
      store.setItem(SESSION_STORAGE_KEY, legacy);
    }
    store.removeItem(LEGACY_MUAH_SESSION_STORAGE_KEY);
    return { migrated: true, purgeLegacy: true };
  } catch {
    return { migrated: false, purgeLegacy: false };
  }
}

/** Purges provider-list legacy entries. Call ONLY after a successful migration. */
export function purgeLegacyProviderStorage(storage?: Storage | null): void {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  if (!store) return;
  try {
    store.removeItem(LEGACY_MUAH_PROVIDER_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}
