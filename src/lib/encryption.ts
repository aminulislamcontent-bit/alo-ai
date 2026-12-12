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
 * Provider keys now live in the server-side encrypted store only. The browser
 * never keeps them. `getApiKeys()` / `setApiKeys()` are kept as a thin, explicit
 * shim so callers that need a key for a single request can pull it from the
 * server-side vault; nothing is written back to localStorage.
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

let cachedVaultKeys: Record<string, string> | null = null;

/** Hydrates the in-memory cache from the server-side encrypted vault. */
export const loadApiKeys = async (): Promise<Record<string, string>> => {
  try {
    const res = await fetch("/api/credentials", { headers: { accept: "application/json" } });
    if (!res.ok) return cachedVaultKeys || {};
    const body = await res.json();
    cachedVaultKeys = (body?.keys as Record<string, string>) || {};
    return cachedVaultKeys;
  } catch {
    return cachedVaultKeys || {};
  }
};

/**
 * Synchronous in-memory view. Never touches localStorage. Call `loadApiKeys()`
 * once at boot; afterwards this reflects the server-side vault.
 */
export const getApiKeys = (): Record<string, string> => cachedVaultKeys || {};

/**
 * Stores provider credentials in the server-side encrypted store.
 * They are never written to the browser.
 */
export const setApiKey = async (providerId: string, key: string): Promise<boolean> => {
  try {
    const res = await fetch("/api/credentials", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId, key })
    });
    if (!res.ok) return false;
    const body = await res.json();
    if (body?.keys) cachedVaultKeys = body.keys;
    return body?.success !== false;
  } catch {
    return false;
  }
};

/** Removes a provider credential from the server-side store. */
export const setApiKeys = async (keys: Record<string, string>): Promise<boolean> => {
  let ok = true;
  for (const [providerId, key] of Object.entries(keys)) {
    if (!(await setApiKey(providerId, key))) ok = false;
  }
  return ok;
};

export const deleteApiKey = async (providerId: string): Promise<boolean> => {
  try {
    const res = await fetch(`/api/credentials/${encodeURIComponent(providerId)}`, { method: "DELETE" });
    return res.ok;
  } catch {
    return false;
  }
};
