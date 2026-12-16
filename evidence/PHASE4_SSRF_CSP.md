# Evidence — Phase 4: SSRF & CSP

Generated: 2026-12-12 · Branch `arena/e4b17b56-alo-ai`

---

## F4.1 — Blanket `allowPrivate: true` on public-facing control-plane routes

- **Original + severity:** High (mission) — `rejectUnsafeUrl` passed
  `allowPrivate: true` for every control-plane URL (accounts, plugins,
  proxies), so a cloud provider `baseUrl` could point at loopback/RFC1918.
- **File:line:** `src/core/gateway/gatewayRouter.ts:85-95`
  (`rejectUnsafeUrl(url, allowPrivate=false)` + `LOCAL_AI_PROVIDERS` set
  `ollama|lmstudio|vllm|custom`), call sites: plugins ~997 (public only),
  accounts POST ~1113 / PATCH ~1143 (private only for local-AI providers),
  `/accounts/sync-browser` custom providers ~1218 (explicit local-AI/custom
  exception), `POST /proxies` ~1295 (private only with explicit
  `allowPrivate: true` body flag).
- **Exact change:** no route passes a blanket allowPrivate; loopback is
  reachable only for the explicitly authorized local-AI provider family or an
  explicit operator opt-in flag. Metadata/link-local/multicast/reserved stay
  blocked regardless (F4.3).
- **Regression tests:** `tests/integration/security.test.ts` "refuses private
  proxy targets", new "SSRF Phase 4" block (proxy registration refused without
  opt-in + accepted with opt-in; cloud provider loopback `baseUrl` refused while
  `ollama` loopback accepted), `tests/unit/ssrf.test.ts` (14 tests).
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F4.2 — Redirects were not revalidated (fetch followed them after the check)

- **Original + severity:** High — validation happened once; `fetch` then
  followed `Location:` to any destination (classic SSRF bypass).
- **File:line:** `src/core/security/safeFetch.ts` (manual redirect loop,
  `maxRedirects = 5`, each hop goes through `checkUpstreamUrlSyntax` +
  resolve/validate/pin; hops past the limit return **508**; `Authorization`,
  `x-api-key`, `cookie` are stripped when a hop changes origin).
- **Applied at:** `server.ts` `/api/proxy-test`, `/api/chat/custom` (4 call
  sites), `/api/validate-key` model discovery, `src/core/search/Scraper.ts`
  (model-driven `browse_url_tool` / web-fetch path).
- **Regression tests:** `tests/unit/safeFetch.test.ts` — "refuses a hop to
  metadata", "refuses a hop into a private range", "follows legitimate
  redirects (each hop re-checked)", "returns 508 instead of looping",
  "strips Authorization when a redirect crosses to another host".
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F4.3 — Link-local / cloud-metadata reachable with `allowPrivate: true`

- **Original + severity:** High (mission: test `169.254.170.2`) — the old
  classifier only special-cased four literal hosts when private was allowed.
- **File:line:** `src/core/security/ssrf.ts`
  `classifyAddress` — always-block classes: `169.254.0.0/16`,
  `100.64.0.0/10` (CGNAT incl. Alibaba `100.100.100.200`),
  `192.0.0.0/24`, `198.18.0.0/15`, `224/4`, `240/4`, `0.0.0.0/8`,
  IPv6 `fe80::/10`, `ff00::/8`, `fd00:ec2::254`; `allowPrivate` only unlocks
  loopback + RFC1918 + ULA. IPv4-mapped IPv6 is unwrapped first
  (`unwrapMappedIpv4`, dotted **and** hex forms).
- **Regression tests:** `tests/unit/safeFetch.test.ts` "ALWAYS refuses
  link-local / metadata … even with allowPrivate" (includes
  `http://169.254.170.2/v2/credentials`), `tests/unit/ssrf.test.ts`
  always-block suite, `tests/integration/security.test.ts` "refuses
  169.254.170.2 … via /api/proxy-test" and IPv4-mapped metadata via
  `/api/chat/custom`.
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F4.4 — Unusual IPv4 encodings bypassed literal checks

- **Original + severity:** Medium — decimal/hex/octal hosts
  (`http://2130706433/`, `http://0x7f000001/`, `http://0177.0.0.1/`) and
  `[::ffff:7f00:1]` forms.
- **File:line:** `src/core/security/ssrf.ts` (WHATWG `new URL` normalisation is
  asserted by tests; `unwrapMappedIpv4` handles hex-mapped literals;
  `resolveAndValidateHost` validates literal + domain forms).
- **Regression tests:** `tests/unit/ssrf.test.ts` "normalises unusual IPv4
  encodings…", "unwraps IPv4-mapped IPv6 (dotted and hex forms)";
  `tests/unit/safeFetch.test.ts` encoding suite; integration proxy-test sweep.
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F4.5 — DNS rebinding between validation and connection

- **Original + severity:** High (mission) — the old flow resolved DNS for the
  check, then `fetch` resolved again for the connection (TOCTOU).
- **File:line:** `src/core/security/safeFetch.ts` `requestOnce` — resolves once
  via `resolveAndValidateHost`, validates **every** returned address, then pins
  the answer through a custom `lookup` passed to `http(s).request`; the
  connection can never use a different answer than the one validated.
- **Regression tests:** `tests/unit/safeFetch.test.ts` "resolves exactly once
  per hop and pins the validated address" (asserts `resolverCalls === 1`) and
  "a changed DNS answer can never be used"; `tests/unit/ssrf.test.ts`
  "resolveAndValidateHost validates every resolved address" (one poisoned
  address fails the whole check).
- **Result:** green.
- **Status:** **VERIFIED FIXED**

## F4.6 — Model-driven SSRF via `browse_url_tool` / Scraper

- **Original + severity:** High — the tool fetched any model-supplied URL with
  only a hostname string blocklist (`Scraper.BLOCKED_HOSTS`).
- **File:line:** `src/core/search/Scraper.ts` (scrape now calls `safeFetch`
  with `allowPrivate: false`); `/v1/tools/web-fetch` keeps its pre-check
  (`gatewayRouter.ts:917-925`).
- **Regression tests:** `tests/unit/safeFetch.test.ts` "Scraper refuses to
  scrape loopback/metadata targets".
- **Result:** green (refusal surfaces as `[Scraping Error: Refused url: …]`).
- **Status:** **VERIFIED FIXED**

## F4.7 — Production CSP allowed `unsafe-eval` + script `unsafe-inline` + any origin

- **Original + severity:** High (mission) — one permissive header for all
  environments: `script-src 'self' 'unsafe-inline' 'unsafe-eval' https: …`,
  `connect-src 'self' http: https: ws: wss:`.
- **File:line:** `src/core/security/csp.ts` (`buildCsp("production" |
  "development")`), applied in `server.ts:241-250`.
- **Exact change (production):** `default-src 'self'`;
  `script-src 'self' https://cdn.jsdelivr.net` (Monaco only — its loader
  feature-detects eval via `_canUseEval` and falls back to script-tag loading;
  `editor.main.js`/`workerMain.js` contain no `eval(`/`new Function(`, verified
  against `monaco-editor@0.55.1` tarball); `style-src` keeps `unsafe-inline`
  only for React style **attributes** (never script); `connect-src 'self'`
  (all browser→backend traffic is relative `/api` + `/v1`);
  `worker-src 'self' blob: https://cdn.jsdelivr.net`;
  `frame-src 'none'`, `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'`, `frame-ancestors 'none'`.
  Development keeps Vite/HMR allowances (`unsafe-eval`, `ws:`) as a **separate**
  policy.
- **Supporting change:** `src/components/CustomModelSettings.tsx` no longer
  fetches localhost directly from the browser (API key would have been attached
  cross-origin); the probe always goes through `/api/proxy-test`, which is why
  `connect-src 'self'` is sufficient.
- **Regression tests:** `tests/unit/csp.test.ts` (10 tests, both modes),
  `tests/integration/security.test.ts` "CSP (Phase 4) — serves the strict
  production policy".
- **Result:** green — production header has no `unsafe-eval`, no script-level
  `unsafe-inline`, and the locked-down directives present.
- **Status:** **VERIFIED FIXED**

## F4.8 — No OpenAPI document in the repository

- **Original + severity:** Medium (mission lists OpenAPI among preserved
  assets). Searched the tree (`openapi`/`swagger`/`api-docs`): none exists on
  this branch — there is nothing to preserve, and none was generated in this
  mission (out of the stated scope).
- **What does exist:** `GET /api/gateway/sdk` serves the typed client
  (`sdk/alo-sdk.ts`); `/v1` contract is asserted by the auth sweep and the
  streaming tests.
- **Regression test:** `tests/integration/platformRegression.test.ts` "serves
  the SDK artifact".
- **Status:** **NOT IMPLEMENTED** (no OpenAPI spec document in the repo;
  SDK endpoint verified as the available contract artifact).

## F4.9 — Master-key rotation

- **Original + severity:** Medium (mission: backup + master-key rotation).
- **State:** backup/restore tooling exists and is tested
  (`scripts/backup-gateway-data.mjs`, `scripts/restore-gateway-data.mjs`,
  `scripts/verify-gateway.ts`; `tests/unit/backupRestore.test.ts` 4 tests:
  archive contains store+key, restore verifies/decrypts, refuses overwrite
  without `--force`, no-op on empty). Rotation itself is a **documented manual
  procedure** (`docs/OPERATIONS.md` §"Master key precedence and rotation") —
  there is no automated in-place re-encrypt command.
- **Regression tests:** `tests/unit/backupRestore.test.ts` (green).
- **Status:** **PARTIALLY FIXED** — backup verified; rotation is documented
  and deliberate but not automated.
