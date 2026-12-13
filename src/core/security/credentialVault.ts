/**
 * Provider credential vault (extracted from server.ts).
 *
 * Provider API keys are encrypted with AES-256-GCM inside the gateway store and
 * live server-side only. This module is the single source of truth for reading
 * and writing them, so server.ts no longer has to know the "Browser Vault"
 * account-label convention.
 */
import {
  deleteProviderAccount,
  getStoredAccountSecret,
  loadGatewayStore,
  upsertProviderAccount
} from "../gateway/gatewayStore";
import { redactSecretsInText } from "./redact";

export const BROWSER_VAULT_LABEL_PREFIX = "Browser Vault";

/** Only lowercase provider ids that are safe to use as a label fragment. */
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/;

export function isValidProviderId(providerId: string): boolean {
  return PROVIDER_ID_PATTERN.test(providerId);
}

export function browserVaultLabel(providerId: string): string {
  return `${BROWSER_VAULT_LABEL_PREFIX} (${providerId.toUpperCase()})`;
}

/**
 * Masked metadata for every Browser Vault credential.
 *
 * SECURITY CONTRACT: this is the ONLY shape the HTTP layer may return.
 * It is built exclusively from non-secret record fields (preview, status,
 * timestamps) — `getStoredAccountSecret` is never called, so no decrypted
 * key can leak through this path.
 */
export interface VaultCredentialMetadata {
  providerId: string;
  accountId: string;
  /** Pre-masked preview stored at write time (e.g. "sk-abc...wxyz"), never derived by decrypting. */
  keyPreview: string;
  status: "active" | "disabled";
  createdAt?: string;
  updatedAt?: string;
}

export function listVaultCredentials(): VaultCredentialMetadata[] {
  const out: VaultCredentialMetadata[] = [];
  for (const account of loadGatewayStore().accounts) {
    if (!account.label.startsWith(BROWSER_VAULT_LABEL_PREFIX)) continue;
    if (account.authType !== "api_key") continue;
    out.push({
      providerId: account.provider.toLowerCase(),
      accountId: account.id,
      keyPreview: account.keyPreview || "••••",
      status: account.isActive === false ? "disabled" : "active",
      createdAt: (account as { createdAt?: string }).createdAt,
      updatedAt: (account as { updatedAt?: string }).updatedAt
    });
  }
  return out;
}

/**
 * Server-side credential resolution for relay routes.
 * Order: explicit caller-supplied key (server-to-server use only) → vault.
 * The browser never supplies key material for stored providers.
 */
export function resolveVaultKey(explicit: unknown, ...providerIds: string[]): string {
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  for (const id of providerIds) {
    const stored = readVaultKey(id);
    if (stored) return stored;
  }
  return "";
}

/** Reads the operator's credentials straight from the encrypted store. */
export function readVaultKeys(): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const account of loadGatewayStore().accounts) {
    if (!account.label.startsWith(BROWSER_VAULT_LABEL_PREFIX)) continue;
    if (account.authType !== "api_key") continue;
    if (account.isActive === false) continue;
    const secret = getStoredAccountSecret(account.id).apiKey;
    if (!secret) continue;
    keys[account.provider.toLowerCase()] = secret;
  }
  return keys;
}

export function findVaultAccount(providerId: string) {
  const label = browserVaultLabel(providerId);
  return loadGatewayStore().accounts.find((a) => a.label === label);
}

/** Stores or replaces a provider credential. Returns false when rejected. */
export async function saveVaultKey(providerId: string, rawKey: string): Promise<boolean> {
  if (!isValidProviderId(providerId)) return false;
  const existing = findVaultAccount(providerId);
  await upsertProviderAccount({
    id: existing?.id,
    provider: providerId,
    label: browserVaultLabel(providerId),
    authType: "api_key",
    secretKey: rawKey,
    priority: 10,
    weight: 100,
    isActive: true
  });
  return true;
}

export async function removeVaultKey(providerId: string): Promise<boolean> {
  const existing = findVaultAccount(providerId);
  if (!existing) return false;
  await deleteProviderAccount(existing.id);
  return true;
}

/** Looks up one credential, e.g. to validate a key the client did not send. */
export function readVaultKey(providerId: string): string | undefined {
  return readVaultKeys()[String(providerId || "").toLowerCase()];
}

/** Log-safe description of a vault failure. */
export function describeVaultError(err: unknown): string {
  return redactSecretsInText(String((err as any)?.message || err || "unknown error"));
}
