# SECURITY_BASELINE_REPORT

Phase 0 baseline for the ALO AI security remediation. Recorded on the untouched
working tree (branch `arena/fe821a94-alo-ai`, base commit `1729a094` of `main`)
before any security code was modified. All findings below were verified against
source, not taken from prior audit documents.

## Environment and stack (verified)

| Item | Value |
| --- | --- |
| Node | v22.22.3 |
| npm | 10.9.8 |
| Express | ^4.22.3 (`package.json`) |
| React / Vite | 19.0.1 / ^6.4.6 |
| TypeScript | ~5.8.2 (`npm run lint` = `tsc --noEmit` + strict config) |
| Entry points | `server.ts` (Express app, 4,687 lines), `src/App.tsx` (console) |
| Gateway | `src/core/gateway/gatewayEngine.ts` (dispatch/failover), `gatewayRouter.ts` (`/v1` + control plane), `gatewayStore.ts` (encrypted store, AES-256-GCM, serialized `mutateGatewayStore`) |
| SSRF layer | `src/core/security/ssrf.ts` (classify/resolve), `safeFetch.ts` (buffered pinned fetch) |
| Sandbox | hardened runner inline in `server.ts` (`/api/code/sandbox`); weaker `code_execution_tool` in `src/core/tools/toolRegistry.ts` |
| Tests | `node:test` via `tsx`; 20 unit files, 8 integration files |
| CI | `.github/workflows/pr-check.yml` (lint, audit gate, unit, build, integration, smoke). Auto-deploy removed — deployment is manual via `deploy/update.sh` |

## Baseline command results

Dependencies were installed once with `npm ci` (exit 0; 564 packages added;
npm reported 9 vulnerabilities: 1 moderate, 8 high — see
`node scripts/audit-gate.mjs` for the production gate).

| Command | Exit code | Result |
| --- | --- | --- |
| `npm run lint` | 2 | FAIL — 3 pre-existing TS2307 errors (see below) |
| `npm run test:unit` | 0 | PASS — 132 tests, 32 suites, 0 failed |
| `npm run build` | 1 | FAIL — Vite cannot resolve `./data/defaultSystemPrompts` |
| `npm run test:integration` | 1 | FAIL — aborts at the production build step, same root cause |

### Pre-existing build failure (unrelated to this remediation)

`src/App.tsx`, `src/components/UbuntuToolsHub.tsx`, and
`src/components/UnifiedGatewayHub.tsx` import `./data/defaultSystemPrompts`,
`../data/ubuntuFreeTools`, and `../data/gatewayEcosystem`. The `src/data/`
directory does not exist in the repository: `git ls-files` shows no such
files in any commit, and `.gitignore` line 6 (`data/`) ignores `src/data/**`,
which is how these never-committed modules stayed invisible. A clean clone
therefore cannot type-check or build. This failure exists identically before
and after the security changes and is recorded, not hidden, in the final
evidence. Restoring the real data modules is an operator/upstream task; this
remediation does not fabricate UI dataset content.

## Verified baseline findings

1. **IPv6 transition-form SSRF bypass (P0).** `classifyAddress()` in
   `src/core/security/ssrf.ts` only unwraps `::ffff:0:0/96` mapped forms.
   Verified by execution against the baseline code:
   - `classifyAddress("::169.254.169.254", {allowPrivate:false})` → `{ok:true}`
   - `classifyAddress("::127.0.0.1" | "::10.0.0.1" | "::192.168.0.1", …)` → `{ok:true}`
   - `isPrivateAddress("::169.254.169.254")` → `false`
   - `checkUpstreamUrlSyntax("http://[::169.254.169.254]/latest/meta-data/")` → `{ok:true, normalizedUrl:"http://[::a9fe:a9fe]/…"}`
   - NAT64 `64:ff9b::a9fe:a9fe` → `{ok:true}`
   Existing tests cover `::ffff:` mapped forms only
   (`tests/unit/ssrf.test.ts`, `tests/unit/safeFetch.test.ts`).
2. **Check-then-global-`fetch` in the gateway (P0).** `gatewayEngine.ts`
   validates with `checkUpstreamUrl`/`assertSafeUpstream` and then calls raw
   `fetch()` (baseline lines 191, 408, 457, 582); `gatewayRouter.ts` does the
   same for embeddings/audio/video/proxy-probe (448, 722, 760, 1331). The
   connection re-resolves DNS (rebinding) and redirects are followed by the
   HTTP client without SSRF re-validation. `safeFetch` (pinned, redirect-
   revalidating) is used only by proxy-test/chat-custom and the scraper.
3. **Split sandbox: weaker `code_execution_tool` (P0).**
   `src/core/tools/toolRegistry.ts` writes a script into the repo cwd and runs
   it via shell `exec("node …"/"npx tsx …")` guarded only by regex denies and
   a `Module._load` wrapper; it inherits the full environment and filesystem.
   The hardened runner (`node --permission` + optional `unshare -rn`, scrubbed
   env, `execFile`) exists only in `server.ts` for `/api/code/sandbox`.
   `README.md` describes only the hardened behaviour.
4. **Raw SVG sink + dead `chartSvg` pipeline (P1).** The only
   `dangerouslySetInnerHTML` in the app is `src/components/DataAnalyzer.tsx`
   rendering `generatedChartSvg`; no producer in the repo returns `chartSvg`
   (`toolRegistry.ts` and `/api/code/sandbox` return none). `ChatHub.tsx`
   stores the value and never renders it.
5. **Blind `gemini-*` forwarding (P1).** `resolveOfficialModelId()` in
   `src/core/models/modelResolution.ts` trusts any id starting with `gemini-`
   verbatim (baseline line 53), contradicting the README known-limitations
   statement; a test even enshrines the pass-through.
6. **Wildcard default CORS (P1).** `server.ts` baseline line 4602:
   `CORS_ALLOWED_ORIGINS` defaults to `"*"`, reflecting any origin on `/v1`.
7. **Non-transactional quota roll (P1).** `verifyAloApiKey()`
   (`gatewayStore.ts` baseline lines 803-846) reads a snapshot, rolls the UTC
   day in memory, and persists via fire-and-forget
   `mutateGatewayStore(...).catch(() => undefined)`.
8. **Documentation overstates verified status.** `README.md`,
   `docs/SECURITY.md`, `PHASE4_SECURITY_MATRIX.md` (rows F4.1–F6.1 marked
   VERIFIED FIXED) and `AUDIT-REMEDIATION.md` Finding 8 claim DNS-layer SSRF
   blocking, pinning, and sandbox isolation that findings 1–3 contradict.

## Checked and found sound at baseline

- File download/content/delete (`server.ts` ~460-490) use
  `resolveContainedPath()` from `src/core/security/paths.ts`; traversal,
  sibling-prefix, and symlink escapes are rejected and unit-tested.
- `safeFetch` itself pins validated addresses and re-validates redirects,
  with 15 unit cases — its weakness is coverage of call sites and the shared
  classifier gap in finding 1, not its design.
- Gateway store encryption (AES-256-GCM, 0600) and the
  `ALO_ALLOW_ENV_CREDENTIALS` gate on the env credential fallback are sound.

## Baseline test inventory

- Unit: 132 tests passing (20 files in `tests/unit/`).
- Integration: 8 files in `tests/integration/` — could not execute because
  the production build fails on the missing `src/data/` modules above.
- No coverage script or thresholds exist in `package.json` or CI.
