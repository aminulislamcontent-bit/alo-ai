# Evidence — Phases 5–7: Regression Matrix, Platform Regression, Release Assessment

Generated: 2026-12-12 · Branch `arena/e4b17b56-alo-ai`

**Final gate run (this workspace):** `npm run lint` PASS · `npm run build`
PASS · `npm test` = **208/208** (132 unit across 20 files, 76 integration
across 8 files) · `node scripts/audit-gate.mjs` PASS
(`critical=0 high=0 moderate=4 low=0`).

**Mock vs live:** every network interaction in every test below is a local
mock server or a refused connection. The sandbox has no egress to real
providers — **no live-provider result is claimed anywhere in this report.**

---

## Phase 5 — Regression matrix (13 areas)

| # | Area | Tests (name / file) | Result | Status |
|---|------|---------------------|--------|--------|
| 1 | Credential exfiltration | `credentials.test.ts` (7, incl. "credential API responses never contain the plaintext key"); `clientCredentials.test.ts` (4) | PASS | VERIFIED FIXED |
| 2 | XSS-read-credentials (CSP) | `csp.test.ts` (10); `security.test.ts` "CSP (Phase 4) — serves the strict production policy" | PASS | VERIFIED FIXED |
| 3 | Legacy cleanup (`muah_ai_*`) | `storageMigration.test.ts` (11, incl. "purges when all keys migrate (and is idempotent on replay)"); `keyMigration.test.ts` (4) | PASS | VERIFIED FIXED |
| 4 | Rotation / revocation | `credentialIsolation.test.ts` "key rotation swaps the credential used upstream", "deletion revokes the credential upstream (401, no fallback to env)" | PASS | VERIFIED FIXED |
| 5 | SSRF / link-local (`169.254.170.2`) | `ssrf.test.ts` (14); `safeFetch.test.ts` (15); `security.test.ts` "refuses 169.254.170.2 … via /api/proxy-test", decimal/hex/octal sweep, mapped-metadata chat test | PASS | VERIFIED FIXED |
| 6 | Redirect hops | `safeFetch.test.ts` — metadata hop refused, private hop refused, legitimate hops followed, 508 on loop, credential strip cross-origin (5 tests) | PASS | VERIFIED FIXED |
| 7 | DNS rebinding | `safeFetch.test.ts` "resolves exactly once per hop and pins the validated address", "a changed DNS answer can never be used"; `ssrf.test.ts` "resolveAndValidateHost validates every resolved address" | PASS | VERIFIED FIXED |
| 8 | Async rejection | `asyncRoute.test.ts` (3); `errorHandling.test.ts` (3) | PASS | VERIFIED FIXED |
| 9 | Crash / shutdown | `processLifecycle.test.ts` (5: drain, force-exit, rejection→fatal, exception→fatal, disposer); `asyncResilience.test.ts` timeout/SIGTERM tests | PASS | VERIFIED FIXED |
| 10 | CSP (dev vs prod) | `csp.test.ts` production + development suites; integration header assertion | PASS | VERIFIED FIXED |
| 11 | Dependency gate | `auditGate.test.ts` (6 policy tests) + real `scripts/audit-gate.mjs` PASS | PASS | VERIFIED FIXED |
| 12 | Log redaction | `redaction.test.ts` (5); `processLifecycle.test.ts` fatal-path redaction; `asyncResilience.test.ts` "stack leaked to client" assertion | PASS | VERIFIED FIXED |
| 13 | Server-side key resolution (keyless chat) | `credentialIsolation.test.ts` "chat works without any browser-held upstream key", "server-side chat relay does not short-circuit with 'Missing provider API key'" | PASS | VERIFIED FIXED |

Pre-existing suites re-run in full: `auth` (8), `gatewayStore` (13),
`failover` (4), `envRelay` (3), `paths` (7), `documents` (6), `zipTools` (5),
`backupRestore` (4), `sandboxContainment` (2), `session` (8),
`rateLimits` (4) — all PASS (no regressions from Phases 1–4).

---

## Phase 6 — Platform regression (mock vs live marked per item)

| Item | Evidence | Mock/Live | Status |
|------|----------|-----------|--------|
| `/api` + `/v1` auth boundaries | `platformRegression.test.ts` — 12 `/v1` routes all 401 without an ALO key; `/api/gateway/*`, `/api/validate-key` 401 without admin/session; exemptions `GET /api/health`, `GET /api/session` reachable; `security.test.ts` unauthenticated-deny list (pre-existing) | mock | VERIFIED FIXED |
| Provider adapters | `platformRegression.test.ts` non-stream + SSE via the ollama adapter against a mock; `failover.test.ts` (4) drives the openai/anthropic-style dispatch with stubbed fetch | **mock** (no live egress — live adapters NOT exercised) | VERIFIED FIXED (mock) |
| 9 stable aliases | `platformRegression.test.ts` "seeds exactly the 9 stable routing aliases" — `alo-audio, alo-auto, alo-coding, alo-fast, alo-free, alo-image, alo-local, alo-reasoning, alo-video`, all active | mock | VERIFIED FIXED |
| Model-id aliases | `modelResolution.test.ts` (3) — groq/mistral/identity aliases, no fabricated Gemini ids, discovery fallback | mock | VERIFIED FIXED |
| Fallback auth | `envRelay.test.ts` (3: env key hidden by default, explicit opt-in only, pool preferred over env); `credentialIsolation.test.ts` deletion → 401 with no env fallback | mock | VERIFIED FIXED |
| Streaming no-replay | `platformRegression.test.ts` "delivers the upstream payload exactly once across SSE chunks" — concatenated deltas === payload exactly, `[DONE]` terminator, plus non-stream twin | **mock** | VERIFIED FIXED (mock) |
| Quotas | `gatewayStore.test.ts` "rejects a key once the daily quota is exhausted, then recovers the next day", day-rollover tests; `rateLimits.test.ts` (4) | mock | VERIFIED FIXED |
| Idempotency | `storageMigration.test.ts` "purges when all keys migrate (and is idempotent on replay)"; `gatewayStore.test.ts` "persists every concurrent write (no lost updates)" | mock | VERIFIED FIXED |
| Workflows / routing DAG | Smart Combos are the repo's routing workflow: created/updated through `POST /api/gateway/combos` (exercised in `platformRegression.test.ts`), seeded with the 9 aliases (`gatewayStore.test.ts` suite). **No separate DAG/workflow engine exists in this repository** | mock | PARTIALLY FIXED — combo chains verified; a DAG engine is NOT IMPLEMENTED (absent, not broken) |
| OpenAPI / SDK | `platformRegression.test.ts` "serves the SDK artifact" (`GET /api/gateway/sdk` → `sdk/alo-sdk.ts`). **No OpenAPI/Swagger document exists in the repo** (searched `openapi`, `swagger`, `api-docs`) | mock | SDK VERIFIED FIXED · OpenAPI **NOT IMPLEMENTED** |
| Local AI Hub | `security.test.ts` — `ollama` loopback `baseUrl` accepted (explicit local-AI exception), cloud-provider loopback refused; `/api/proxy-test` local probe path (env-gated `ALO_ALLOW_PRIVATE_UPSTREAM`) | mock | VERIFIED FIXED |
| Audit integrity | `asyncResilience.test.ts` "audit-log write failure is non-fatal" (requests still served); `platformRegression.test.ts` "exposes audit entries to the admin without secret material" (no ALO key in audit output) | mock | VERIFIED FIXED |
| Backup + master-key rotation | `backupRestore.test.ts` (4: archive holds store+key, restore verifies/decrypts, refuses overwrite without `--force`, no-op on empty); rotation = documented manual procedure `docs/OPERATIONS.md` §"Master key precedence and rotation" | local filesystem | Backup VERIFIED FIXED · Rotation **PARTIALLY FIXED** (documented, not automated) |

---

## Phase 7 — Release assessment

### Gate criteria

| Criterion | Result |
|-----------|--------|
| No unresolved **critical/high** credential exposure | **MET** — credentials API metadata-only; browser holds no provider keys; vault encrypted at rest; redaction tested |
| No unresolved **remotely exploitable critical/high** | **MET** — SSRF: redirect revalidation, DNS pinning, always-blocked metadata/link-local, no blanket `allowPrivate` on control plane; CSP strict in production |
| Production dependency advisories reported honestly | **MET** — `0 critical / 0 high / 4 moderate`; the 4 moderates (cheerio/css-what chain) are documented with package, advisory ids, exposure, mitigation, owner, expiry (`security/audit-exceptions.json`) and are enforced by the CI gate including expiry checks |
| Reproducible lockfile, no `audit fix --force` | **MET** — overrides-only remediation, `npm ci` verified |
| Never claim live testing from mocks | **MET** — every table above marks mock vs local-filesystem; no live-provider claim anywhere |

### Per-finding roll-up

- **VERIFIED FIXED:** F1.1, F1.2, F1.3, F1.4, F1.6, F2.1–F2.5, F4.1–F4.7,
  dependency highs/criticals, all 13 Phase-5 areas, 10 of 12 Phase-6 items
  (auth, adapters@mock, aliases, fallback auth, streaming@mock, quotas,
  idempotency, Local AI Hub, audit, backup).
- **PARTIALLY FIXED:** F1.5 (`systemUpgradeEndpoints.ts` `customApiKey` —
  scoped out, no browser callers, field doubles as base URL), F4.9 / Phase-6
  rotation (documented manual procedure, no automated re-encrypt), workflow
  DAG (Smart Combos verified; no DAG engine exists to test), dependency
  moderates (0 highs, 4 documented moderates behind an ESM-only fix wall).
- **NOT IMPLEMENTED:** OpenAPI document (absent from the repo before and
  after this mission; SDK endpoint verified as the available contract).
- **BLOCKED:** none.

### Remaining limitations (honest)

1. **No live-provider calls** were made or claimed — adapter behaviour is
   proven against mocks only.
2. **No browser E2E** — CSP is asserted at the header level; Monaco's
   eval-free fallback path was verified by source inspection of
   `monaco-editor@0.55.1` (loader feature-detect + script-tag fallback), not
   by a real browser session.
3. Four moderate `css-what`-chain advisories remain until cheerio can move to
   `css-what >= 8.1.0` (ESM-only); time-boxed exception expires **2027-03-12**
   and the gate fails once it lapses.
4. Master-key rotation remains a documented manual runbook step.
5. `systemUpgradeEndpoints.ts` retains a server-side `customApiKey` field by
   design decision (documented in F1.5).

### Final status

**Ship-ready for the stated gate:** no unresolved critical/high credential
exposure or remotely exploitable critical/high issue; all regression suites
green (208/208); CI advisory gate in place; remaining moderate advisories and
scope-outs reported above without claim of full remediation.
