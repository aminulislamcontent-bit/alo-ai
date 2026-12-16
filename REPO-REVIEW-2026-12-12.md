# ALO AI — Full Repository Review Report

| | |
| --- | --- |
| **Date** | 2026-12-12 |
| **Branch** | `arena/e4b17b56-alo-ai` @ `c7b5259` (from `main`) |
| **Scope** | Entire repository: ~46,700 lines of TS/TSX across `server.ts`, `src/`, `sdk/`, `scripts/`, `tests/`, plus docs, CI and dependencies |
| **Method** | Full tree scan; line-by-line review of security core, route tables, gateway routers, credential flow, docs-vs-code consistency; executed lint, unit, build and integration suites; `npm audit` |

---

## 1. Verification results — all green

| Gate | Command | Result |
| --- | --- | --- |
| Typecheck (normal + strict) | `npm run lint` | ✅ clean, exit 0 |
| Unit tests | `npm run test:unit` | ✅ **69/69 pass** (16 suites) |
| Production build | `vite build` + `esbuild` (inside test:integration) | ✅ |
| Integration tests | `npm run test:integration` | ✅ **52/52 pass** (12 suites) |
| Dependency audit | `npm audit --omit=dev` | ⚠️ **16 vulns (14 moderate, 2 high)** — see M2 |
| Working tree | `git status` | clean |

CI (`.github/workflows/pr-check.yml`) faithfully mirrors these gates and adds a
production smoke test (healthz + control-plane 401/200 checks). CI is real.

---

## 2. Architecture snapshot

```
Browser console ──┬─ /api/*   admin session cookie / admin token   (server.ts, 4,611 lines)
SDK / clients ────┴─ /v1/*    ALO key (hashed, scoped, quota)      (gatewayRouter.ts, 1,416 lines)
                          └── gatewayEngine (failover) → gatewayStore (AES-256-GCM vault)
```

- **Two surfaces, cleanly separated.** `/api/*` = console (same-origin, no CORS);
  `/v1/*` = public OpenAI/Anthropic/Gemini-compatible API (CORS configurable).
- **Core modules:** `src/core/security` (auth, SSRF, paths, redaction, vault),
  `src/core/gateway` (store, engine, router, translator), `src/core/models`
  (resolution, orchestration, upgrade endpoints), `src/core/tools`, agents/swarm/search/memory.
- **Frontend:** React 19 console (`src/App.tsx` 2,705 lines + 30 components).
- **Docs:** README, SECURITY, DEPLOYMENT, OPERATIONS, AGENTS, plus
  `AUDIT-REMEDIATION.md` (an evidence report for 20 prior findings).

---

## 3. What is genuinely strong

1. **Route gating verified exhaustively — no unguarded route found.**
   - Every `app.*("/api/...")` route carries `requireAdminOrSession` except the
     deliberate session bootstrap (`/api/session`, server.ts:373/389/393) and the
     public health check (server.ts:4576). Workspace/git/prompts routes are
     covered by a prefix guard (server.ts:3689-3703).
   - All **12** public `/v1` routes call `authenticateV1` (verified per route:
     gatewayRouter.ts:140, 202, 299, 389, 422, 545, 619, 701, 741, 797, 870, 910).
   - Control plane mounts `requireAdminOrSession` at gatewayRouter.ts:969.
   - Query-string credentials are rejected by design (gatewayRouter.ts:64-70).
2. **Session design is correct:** HMAC-SHA256 over expiry, signed with a hash of
   `ALO_ADMIN_TOKEN`, HttpOnly + SameSite=Strict + Secure-in-prod, timing-safe
   compare, 12h TTL, fails closed when token unset (server.ts:335-397, auth.ts).
3. **SSRF module is solid:** scheme allowlist, embedded-credential rejection,
   metadata-host blocklist independent of the opt-out flag, DNS resolution with
   per-address private-range checks, IPv4/IPv6/CGNAT/mapped-range coverage
   (`src/core/security/ssrf.ts`).
4. **Path containment uses realpath + sibling-prefix protection** and has tests
   for `../`, prefix-sibling dirs, symlink escape and NUL bytes (`paths.ts`, `tests/unit/paths.test.ts`).
5. **ALO key handling:** keys stored as SHA-256 hashes with 128-bit random
   entropy, scopes (incl. admin-implication rules), model allowlist, RPM,
   daily quota with UTC roll, USD budget, revocation, audit log entries
   (`gatewayStore.ts:740-870`). `hashAloKey` at gatewayStore.ts:138.
6. **Code sandbox is OS-enforced, not regex-enforced:** `node --permission` +
   `unshare -rn` + fs-root scoping + 10s timeout + output caps + fail-closed,
   with a documented history of why the old filter failed (server.ts:3203-3290)
   and both rejection *and* success tests.
7. **Secrets hygiene in logs:** `redactSecretsInText` / `safeUrlForLog` used on
   audit logging (server.ts:295-307), error handler (server.ts:4527-4529) and
   tool output; dedicated redaction test suite (12 cases).
8. **Upload pipeline:** extension allowlist via multer `fileFilter`, 413 size cap,
   random storage names, octet-stream + nosniff downloads, removed `download_raw`
   endpoint stays 410 even for admins (tested).
9. **Test suite is security-shaped:** 121 tests total covering auth, session,
   SSRF, path traversal, zip-slip, sandbox containment, rate limits, CORS
   scoping, quota rolls, store durability, backup/restore round-trip.

---

## 4. Findings

### HIGH

#### H1 — Plaintext provider keys are handed to the browser, contradicting the documented security model
- **Where:** `server.ts:1353-1359` (GET returns `keys` decrypted), `server.ts:1363-1377`
  and `server.ts:1384-1393` (POST/DELETE return the full decrypted key set);
  consumed by `src/lib/encryption.ts` (`loadApiKeys` → `cachedVaultKeys`) and
  re-sent to the server in every chat request body (`App.tsx:1948`,
  `customApiKey` inside the `/api/chat` fetch at ~line 1965).
- **Contradicts:** `docs/SECURITY.md` trust-boundary table (“browser console │
  **never holds credentials** │ server vault”), README (“Provider credentials
  never reach the browser”), and the comment at `server.ts:325-331` (“the browser
  cannot read provider secrets … no XSS exfiltration”).
- **Impact:** any XSS, malicious extension or compromised dependency in the
  console origin can `fetch('/api/credentials')` and exfiltrate **every stored
  provider key**. Keys also transit the request body on each chat call. This is
  exactly the exposure the audit report claims to have closed (AUDIT-REMEDIATION
  Finding 7).
- **Recommendation:** keep the browser metadata-only. Return `providers: string[]`
  (already computed) and drop `keys` from all three responses; have `/api/chat`
  accept `providerId` and resolve the secret server-side with `readVaultKey()`
  — the pattern `/api/validate-key` already uses (server.ts:1411). Only
  user-entered *custom* endpoints should still send their own key, and those
  should move server-side too (see H2).

#### H2 — Custom provider API keys are persisted in `localStorage` (AGENTS.md rule 3 violation)
- **Where:** `src/App.tsx:178` (read) and `src/App.tsx:299` (write) serialize
  `CustomProvider[]` — including the `apiKey` field (`src/types.ts:380-396`) —
  to `alo_ai_custom_providers`. Legacy `muah_ai_custom_providers` is still read.
- **Rule broken:** AGENTS.md #3 — “never write a key to `localStorage`,
  `sessionStorage` or a cookie.” The audit's Finding 7 “VERIFIED FIXED” only
  covers `src/lib/encryption.ts` (its test asserts *that module* never writes);
  the custom-provider path was not covered.
- **Related gap:** `purgeLegacyCredentialCache()` only removes `ai_nexus_*`
  keys (`encryption.ts:17`); `muah_ai_custom_providers` (which can contain
  keys) is read forever and never purged.
- **Recommendation:** store custom-provider config server-side (non-secret
  fields may stay client-side), strip `apiKey` before any `localStorage.setItem`,
  add the legacy `muah_ai_*` keys to the purge list, and add a regression test
  that fails if any serialized localStorage value contains an `apiKey` field.

### MEDIUM

#### M1 — An unexpected throw inside an async gateway handler can crash the whole process
- **Where:** `src/core/gateway/gatewayRouter.ts` has **32 bare `async (req, res)`
  handlers**, only ~10 of which contain a `try`; none use a `handle()`-style
  wrapper. `executeGatewayChat` (`gatewayEngine.ts:743+`) has no top-level
  try/catch and awaits `recordQuotaLedgerEntry`, which can reject (disk full,
  permissions). There is **no `process.on('unhandledRejection')` or
  `'uncaughtException'` handler anywhere in the repo**.
- **Impact:** one rejected promise → Node's default mode exits → full outage
  (availability DoS) from a single upstream/store hiccup. `server.ts` routes are
  correctly wrapped with `handle()` (server.ts:404-411); the gateway routers were
  not given the same treatment (the audit's Finding 13 “centralised async error
  handling” is only true for `server.ts`).
- **Recommendation:** export `handle()` into `src/core/…` and wrap every async
  route in both gateway routers; add a last-resort process handler that logs a
  redacted error and lets PM2 restart cleanly.

#### M2 — Dependency audit: 16 vulnerabilities, 2 high
- `npm audit --omit=dev`: **HIGH** `exceljs` (via `archiver`, `unzipper`,
  `uuid`) and **HIGH** `unzipper` zip-slip advisory; 14 moderate.
- AUDIT-REMEDIATION §8.4 already accepts the exceljs risk (admin-only uploads,
  size cap), and workspace zip handling uses `jszip` with a zip-slip test —
  but the report's “dependency advisories cleared” claim is now stale.
- **Recommendation:** gate CI with `npm audit --omit=dev --audit-level=high`,
  evaluate replacing `exceljs` (e.g. read-only XLSX parsing), and re-check
  overrides when `unzipper` ships a non-breaking fix.

#### M3 — Control-plane URL intake allows almost all private space
- **Where:** `gatewayRouter.ts:~80` `rejectUnsafeUrl()` calls
  `checkUpstreamUrl(url, { allowPrivate: true, allowHttp: true })` for accounts,
  proxies and plugins. Only the four listed metadata hosts, `*.internal`,
  `*.local` and embedded credentials are refused; everything else in RFC1918 /
  link-local passes (e.g. `169.254.170.2` ECS/EKS endpoints are *not* in the
  blocklist).
- README's “metadata endpoints stay blocked either way” is true only for the
  enumerated hosts.
- **Recommendation:** when `allowPrivate` is set, still refuse the entire
  `169.254.0.0/16` link-local range (and `::/96`-style specials) unconditionally;
  keep RFC1918 behind the flag. One-line change in `ssrf.ts`.

#### M4 — CSP allows `unsafe-inline` + `unsafe-eval` everywhere
- **Where:** `server.ts:241-250`. Combined with H1/H2, a single XSS becomes
  total credential exfiltration.
- **Recommendation:** nonce/hash-based CSP for the built bundle in production;
  drop `unsafe-eval` outside dev (Vite builds don't need it at runtime).

### LOW

| # | Finding | Location | Note |
| --- | --- | --- | --- |
| L1 | Proxy-test catch logs the raw error object; client-controlled URL query strings can reach logs unredacted | `server.ts:~4226` (`console.error("Proxy Test Error:", e)`) | Use `redactSecretsInText` + `safeUrlForLog` (AGENTS #6 spirit) |
| L2 | Upload 500 handler returns raw `err.message` to the client and logs the raw error; `publicError()` exists but is unused here | `server.ts:~2916-2923` | Admin-gated, but message can leak internals |
| L3 | `/api/dev/analyze` walks the entire repo synchronously per request — blocks the event loop; dev tooling shipped in prod | `server.ts:3487+` | Gate behind non-production or make async/chunked |
| L4 | Audit log appended per request with no rotation — `server_audit.log` grows unbounded | `server.ts:295-307` | Add size/time-based rotation; document in OPERATIONS |
| L5 | Whole-file `readFileSync` in download/content routes | `server.ts:455-476` | Use streams for large files |
| L6 | `hashAloKey` is unsalted SHA-256 | `gatewayStore.ts:138` | Acceptable for 128-bit random keys; add an HMAC pepper if user-chosen keys ever become possible |
| L7 | `POST /api/session` has no dedicated lockout | `server.ts:373` | Covered by the 200/min/IP limiter; token is 256-bit — acceptable, consider a lower route-specific cap |
| L8 | Obsolete `X-XSS-Protection` header | `server.ts:238` | Harmless; remove or leave |
| L9 | `muah_ai_*` legacy localStorage keys are still read (rename debt) | `App.tsx:178,205` | Tie into H2 purge |

### Informational
- `/api/chat` falls back to server **env** keys when the client key is invalid
  (`server.ts:1908-1919`) — any admin session can spend the server's configured
  provider credit. That is an intended admin capability; worth one sentence in
  SECURITY.md.
- `server.ts` at 4.6k lines is already acknowledged as debt (AUDIT §8.2);
  AGENTS.md's “small named module in `src/core/**`” guidance is the right cure.
- Session token carries only `exp` — no revocation list; rotating
  `ALO_ADMIN_TOKEN` invalidates all sessions (documented, fine).

---

## 5. Test coverage assessment

**Strengths:** auth (positive + negative), session tamper/grant/withhold, SSRF
(including metadata-under-opt-out), path containment (traversal, sibling-prefix,
symlink), zip-slip, sandbox containment, rate limits (IP + per-key RPM), CORS
scoping, quota day-roll, store durability under concurrency, backup/restore
round-trip, redaction (12 cases) — matching AGENTS.md's “rejection **and**
authorized success” convention.

**Gaps (mapped to findings):**
1. No test asserting `GET /api/credentials` omits plaintext keys — would fail
   today; it is the regression test for **H1**.
2. No test that no `apiKey` field is ever written to `localStorage` across the
   whole console (current test only covers `encryption.ts`) — regression for **H2**.
3. No crash-resilience test: force a throw inside an async `/v1` handler and
   assert the process survives — regression for **M1**.
4. CI has no `npm audit` gate — regression for **M2**.
5. No link-local-range SSRF case (`169.254.170.2`) — regression for **M3**.

---

## 6. Prioritized recommendations

1. **H1** — stop returning decrypted keys from `/api/credentials`; resolve
   server-side per request (pattern already exists in `/api/validate-key`).
2. **H2** — move custom-provider credentials out of `localStorage`; purge
   `muah_ai_*`; add the serialization regression test.
3. **M1** — wrap all 32 gateway async handlers + add process-level rejection guard.
4. **M2** — add `npm audit --audit-level=high` to CI; plan the exceljs exit.
5. **M3/M4** — always block link-local; tighten CSP in production.

---

## 7. Verdict

For a repository of this size the security posture is **unusually strong**:
route gating, session crypto, SSRF, path containment, sandboxing, redaction and
security-shaped tests are all real and verified by executed suites — every
automated gate is green.

The two high findings are **documentation-vs-implementation contradictions in
the credential story**: the browser does receive and persist provider keys in
places the security model says it never does. They should be closed before the
gateway carries real production credentials; everything else is hardening and
operational polish.
