# Evidence — Phase 1: Credential Isolation

Generated: 2026-12-12 · Branch `arena/e4b17b56-alo-ai` · Status legend: VERIFIED FIXED / PARTIALLY FIXED / NOT IMPLEMENTED / BLOCKED

All results below come from automated tests executed in this workspace
(lint, build, unit, integration). No live-provider claim is made: every
upstream in every test is a local mock.

---

## F1.1 — Credentials API returned decrypted provider keys to the browser

- **Original + severity:** REPO-REVIEW-2026-12-12 H1 (High) — `GET /api/credentials`
  returned plaintext `apiKey` values; any XSS or malicious extension could read
  every stored provider secret.
- **File:line:** `server.ts:1367-1400` (credentials GET/POST/DELETE handlers,
  rewritten Phase 1).
- **Root cause:** handlers serialized the decrypted vault contents directly into
  the JSON response.
- **Exact change:** handlers now return metadata only — `providerId`, `status`,
  masked preview, `updatedAt` — never the decrypted secret; POST/DELETE operate
  on the encrypted vault (`src/core/security/credentialVault.ts`) and echo
  metadata; response shape no longer contains a `keys` map.
- **Regression tests:** `tests/integration/credentials.test.ts` (7 tests,
  incl. "credential API responses never contain the plaintext key"),
  `tests/integration/credentialIsolation.test.ts` (5 tests).
- **Result:** 12/12 green; integration sweep asserts the raw body never contains
  the stored key or a `"keys"` field.
- **Status:** **VERIFIED FIXED**

## F1.2 — Custom providers persisted plaintext keys in localStorage

- **Original + severity:** REPO-REVIEW H2 (High) — `CustomProvider.apiKey` was
  persisted verbatim in `alo_ai_custom_providers` and read back by the client.
- **File:line:** `src/lib/storageMigration.ts` (serialize + boot migration),
  `src/App.tsx` (serialize/initializer), `src/types.ts`
  (`CustomProvider.apiKey?` now transient-only).
- **Root cause:** client-side persistence of secrets with no server-side store.
- **Exact change:** `serializeCustomProviders` never emits `apiKey`; the boot
  initializer strips it; keys live in the encrypted server vault under the
  provider id; `src/lib/storageMigration.ts` migrates legacy `muah_ai_*`
  entries idempotently and purges them only after every key is confirmed
  migrated; `CustomModelSettings.tsx` writes/deletes vault entries through
  `/api/credentials`.
- **Regression tests:** `tests/unit/storageMigration.test.ts` (11 tests —
  "strips apiKey…", "purges when all keys migrate (and is idempotent on
  replay)", "never overwrites newer sessions…"), `tests/unit/clientCredentials.test.ts` (4 tests), `tests/unit/keyMigration.test.ts` (4 tests).
- **Result:** 19/19 green.
- **Status:** **VERIFIED FIXED**

## F1.3 — Chat required browser-held provider keys

- **Original + severity:** High (mission item) — `/api/chat` refused to run
  unless the browser supplied `apiKey`, forcing secrets through the client.
- **File:line:** `server.ts:1937-1955` (`/api/chat` key resolution),
  `server.ts` `/api/chat/custom` (`customProviderId` parameter),
  `src/core/gateway/gatewayRouter.ts` (custom providers read
  `readVaultKey(cp.id)`).
- **Root cause:** key resolution trusted the request body only.
- **Exact change:** server resolves `resolveVaultKey(providerId)` → env fallback
  before failing; `/api/chat/custom` accepts `customProviderId` and resolves the
  secret server-side; `/accounts/sync-browser` builds accounts from
  `readVaultKeys()` instead of browser payloads; client callers
  (`ResearchHub.tsx`, `UnifiedGatewayHub.tsx`, `runSwarmTask.ts`, `runTool.ts`,
  `App.tsx`) no longer read or send keys.
- **Regression tests:** `tests/integration/credentialIsolation.test.ts`
  ("chat works without any browser-held upstream key (server resolves from
  vault)", "server-side chat relay does not short-circuit with 'Missing
  provider API key'", "key rotation swaps the credential used upstream",
  "deletion revokes the credential upstream (401, no fallback to env)").
- **Result:** 5/5 green — the mock upstream received exactly the vault-resolved
  `Bearer` value on each rotation, and nothing after deletion.
- **Status:** **VERIFIED FIXED**

## F1.4 — Secrets could appear in logs

- **Original + severity:** Medium — provider keys reaching `console.*`.
- **File:line:** `src/core/security/redact.ts`,
  `src/core/utils/processLifecycle.ts:79,117`, `server.ts`
  `terminalErrorHandler`.
- **Exact change:** all structured log paths pass through
  `redactSecretsInText` (Bearer/AIza/sk-/gsk_/xoxb-/AKIA… patterns); grep of
  `console.*` across `server.ts` + `src` shows no key/token interpolation.
- **Regression tests:** `tests/unit/redaction.test.ts` (5 tests),
  `tests/unit/processLifecycle.test.ts` (fatal-path redaction).
- **Result:** 5/5 green.
- **Status:** **VERIFIED FIXED**

## F1.5 — `systemUpgradeEndpoints.ts` still carries a `customApiKey` field

- **Original + severity:** Medium (review finding, scoped out in Phase 1).
- **File:line:** `src/core/models/systemUpgradeEndpoints.ts:180` area.
- **Root cause / decision:** no browser callers found; the field doubles as a
  base URL for ollama/lmstudio-style entries, so removing it would break that
  contract. Left unmodified deliberately.
- **Regression tests:** none (no callers to exercise).
- **Result:** documented limitation.
- **Status:** **PARTIALLY FIXED** — not reachable from the browser flows that
  were hardened; a server-side-only caller still accepts an explicit key field.

## F1.6 — Account IDs and routing behaviour preserved

- **Result:** `tests/unit/gatewayStore.test.ts` (13 tests: scopes, allowlist,
  quota, concurrent writes, encryption at rest, owner-only file perms) and the
  credentials suite all green — account ids, priority/weight routing and the
  ledger are untouched by Phase 1.
- **Status:** **VERIFIED FIXED** (no regression)
