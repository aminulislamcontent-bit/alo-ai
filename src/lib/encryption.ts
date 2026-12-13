/**
 * Provider credential handling for the browser console.
 *
 * SECURITY NOTE
 * -------------
 * The previous implementation encrypted provider API keys with AES where the
 * passphrase was derived from a device id stored in localStorage next to the
 * ciphertext, with a hardcoded legacy fallback key. Anyone with read access to
 * localStorage (any XSS, any shared browser profile, any extension) could
 * decrypt every provider key. That is not encryption, it is obfuscation.
 *
 * CREDENTIAL ISOLATION (Phase 4)
 * ------------------------------
 * Provider keys live ONLY in the server-side encrypted vault. This module:
 *  - never holds key material (no `getApiKeys()`-style accessor exists),
 *  - exposes the *set of provider ids* that have a stored key,
 *  - stores/removes credentials through `/api/credentials`, which returns
 *    masked metadata only (provider id, account id, preview, status, times).
 * Upstream key resolution happens exclusively on the server inside the relay
 * routes (`resolveVaultKey`), so chat requests never carry provider secrets.
 */
export const LEGACY_STORAGE_KEYS = ["ai_nexus_keys_secure", "ai_nexus_keys", "ai_nexus_device_id"] as const;

/**
 * Deletes any provider credentials left in localStorage by older versions.
 * Safe to call repeatedly and on every boot.
 */
export const purgeLegacyCredentialCache = (): void => {
  if (typeof window === "undefined") return;
  for (const key of LEGACY_STORAGE_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch (e) {
      /* storage may be unavailable (private mode) */
    }
  }
};

/** True when the browser still holds credentials from the legacy implementation. */
export const hasLegacyCredentialCache = (): boolean => {
  if (typeof window === "undefined") return false;
  return LEGACY_STORAGE_KEYS.some((key) => {
    try {
      return window.localStorage.getItem(key) !== null;
    } catch {
      return false;
    }
  });
};

let cachedProviders: string[] = [];

/**
 * Hydrates the in-memory provider-id list from the server-side vault.
 * Returns provider ids only — never key material.
 */
export const loadVaultProviders = async (): Promise<string[]> => {
  try {
    const res = await fetch("/api/credentials", { headers: { accept: "application/json" } });
    if (!res.ok) return cachedProviders;
    const body = await res.json();
    cachedProviders = Array.isArray(body?.providers) ? body.providers.map(String) : [];
    return cachedProviders;
  } catch {
    return cachedProviders;
  }
};

/** Synchronous view of which providers currently have a stored key. */
export const getVaultProviders = (): string[] => cachedProviders;

/** True when the vault holds a key for the given provider id. */
export const hasVaultKey = (providerId: string): boolean => cachedProviders.includes(providerId);

/** Stores a provider credential in the server-side encrypted store. */
export const setApiKey = async (providerId: string, key: string): Promise<boolean> => {
  try {
    const res = await fetch("/api/credentials", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId, key })
    });
    if (!res.ok) return false;
    const body = await res.json();
    if (Array.isArray(body?.providers)) cachedProviders = body.providers.map(String);
    return body?.success !== false;
  } catch {
    return false;
  }
};

/** Removes a provider credential from the server-side store. */
export const deleteApiKey = async (providerId: string): Promise<boolean> => {
  try {
    const res = await fetch(`/api/credentials/${encodeURIComponent(providerId)}`, { method: "DELETE" });
    if (res.ok) {
      const body = await res.json().catch(() => null);
      if (Array.isArray(body?.providers)) cachedProviders = body.providers.map(String);
    }
    return res.ok;
  } catch {
    return false;
  }
};
