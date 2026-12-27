# Security endpoint matrix

Verified against source on 2026-12-27. "Auth" is the gate actually applied in
code, not the intended one. Transport = outbound HTTP mechanism for any
upstream call the endpoint makes.

## Global middleware (server.ts)

| Concern | Behaviour |
| --- | --- |
| Security headers | `X-Content-Type-Options: nosniff`, `X-XSS-Protection`, `Referrer-Policy`, CSP via `src/core/security/csp.ts` (production profile drops `unsafe-eval` and script `unsafe-inline`). |
| Rate limiting | Per-IP, `/api/*` only, 200/min default (`RATE_LIMIT_PER_MIN`); `X-Forwarded-For` honoured only with explicit `TRUST_PROXY`. Expired buckets pruned. |
| Audit logging | Every request logged with credential-safe URL (`safeUrlForLog` strips query credentials); bodies never logged. |
| Body limits | JSON/urlencoded 5 MiB; uploads stream via multer. |

## Public surface — `/v1` (gatewayRouter `createUnifiedGatewayV1Router`)

Auth: **ALO API key** (`Authorization: Bearer alo-live-…` or `x-api-key`),
verified per-handler by `authenticateV1` → `verifyAloApiKey(rawKey, scope,
model)`: hash-compared, scope-checked (`chat/image/video/audio/embeddings/
tools/admin`), model allowlist, daily token quota (transactional UTC roll),
budget cap, per-key RPM bucket. Query-string credentials rejected. CORS per
`src/core/security/corsPolicy.ts` (production: explicit allowlist only).

| Route | Scope | Transport / notes |
| --- | --- | --- |
| `GET /v1/models` | any valid key | Local registry response; no upstream call. |
| `POST /v1/chat/completions` | chat | `outboundFetch`, provider policy from `securityPolicy.ts`; failover across accounts. |
| `POST /v1/messages` | chat | `outboundFetch` (Anthropic dispatch). |
| `POST /v1/gemini/:modelAndAction` | chat | `outboundFetch`; model ids resolved via `modelResolution.ts` (never blind `gemini-*` forwarding). |
| `POST /v1/embeddings` | embeddings | `outboundFetch`. |
| `POST /v1/images/generations` | image | `outboundFetch`. |
| `POST /v1/videos/generations`, `GET /v1/videos/generations/:jobId` | video | `outboundFetch` (poll). |
| `POST /v1/audio/speech` | audio | `outboundFetch` (TTS). |
| `POST /v1/audio/transcriptions` | audio | `outboundFetch`. |
| `POST /v1/tools/web-search` | tools | Search providers via `outboundFetch` (fixed public hosts). |
| `POST /v1/tools/web-fetch` | tools | `safeFetch` (pinned; public only). |

## Control plane — `/api/gateway/*` (gatewayRouter `createGatewayControlRouter`)

Auth: **admin** — `router.use(requireAdminOrSession)` gates every route
below. ALO keys (including `admin`-scoped) are rejected here by design.

| Route group | Notes |
| --- | --- |
| `GET /state`, `GET /audit-logs` | Read-only snapshots; secrets never returned (metadata only). |
| `GET/POST /registry`, `PATCH /registry/:id/toggle`, `DELETE /registry/:id` | Provider registry administration. |
| `POST/PATCH /keys*`, `POST /keys/:id/revoke`, `DELETE /keys/:id` | ALO key lifecycle; plaintext shown once at creation. |
| `POST/PATCH /accounts*`, `POST /accounts/:id/verify`, `verify-all`, `sync-browser`, `reset-cooldown`, `DELETE` | Provider accounts; secrets AES-256-GCM encrypted at rest; URLs gated by `rejectUnsafeUrl` (DNS-aware) + transport policy. |
| `POST/DELETE /combos*` | Smart Combo routing definitions. |
| `POST /proxies`, `POST /proxies/:id/probe`, `DELETE /proxies/:id` | Proxy pool; probe via `outboundFetch`, per-node persisted `allowPrivate` (default false). |
| `PUT /tunnel`, `GET /export-bundle`, `GET /sdk` | Tunnel config; bundle export is admin-gated. |
| `POST /playground` | Admin playground dispatch. |
| `DELETE /ledger` | Ledger purge (admin). |

## Console surface — `/api/*` (server.ts)

Auth: **admin token header** (`x-alo-admin-token`) **or session cookie**
(`alo_admin_session`, HttpOnly + SameSite=Strict + Secure in production,
HMAC-signed, 12 h). With no `ALO_ADMIN_TOKEN` in production these routes
return 503 (fail closed). No CORS headers are emitted (same-origin only).

| Route group | Auth | Notes |
| --- | --- | --- |
| `POST/GET/DELETE /api/session` | — (the auth endpoints themselves) | Exchange/validate/logout session. |
| `/api/files/*`, `/api/workspace/*` | admin/session | `realpath` containment (`resolveContainedPath`); `download_raw` returns 410. |
| `/api/credentials` GET/POST/DELETE | admin/session | Metadata-only GET; writes go to the encrypted server vault; browser never holds provider keys. |
| `/api/validate-key` | admin/session | `outboundFetch` to fixed provider hosts. |
| `/api/models`, `/api/models/benchmark` | admin/session | Discovery via transports; Google model ids via `modelResolution.ts`. |
| `/api/chat` | admin/session | Multi-provider console chat; fixed-host + custom-provider calls via `outboundFetch`. |
| `/api/chat/custom` | admin/session | Caller-supplied URL: DNS-validated, pinned `safeFetch`; private targets only with `ALO_ALLOW_PRIVATE_UPSTREAM=true`. |
| `/api/proxy-test` | admin/session | Caller-supplied URL: same gating as `/api/chat/custom`. |
| `/api/media/generate-image`, `/api/media/tts` | admin/session | `outboundFetch` to fixed OpenAI hosts. |
| `/api/memory*`, `/api/memory/extract` | admin/session | Stored memory CRUD/extraction. |
| `/api/tool/run` | admin/session | Tool execution incl. `code_execution_tool` → shared `sandboxRunner`; `music_generate_tool` → operator-configured Suno sidecar (`ALO_SUNO_API_BASE_URL`, fail-closed when unset); web-search cascade includes Firecrawl (`FIRECRAWL_API_KEY`) alongside Tavily/Exa/Google/SerpAPI/DuckDuckGo; `discover_free_providers_tool` → GitHub candidate search via pinned transport (server-side `GITHUB_TOKEN` when configured, never returned; candidates only — no auto-registration as providers). Provider accounts may carry day/week/month quota windows (`quotaWindow`/`windowTokenQuota`) enforced in candidate selection. |
| `/api/code/sandbox` | admin/session | Shared `sandboxRunner`; 64 KiB source cap; audit-logged. |
| `/api/swarm/run`, `/api/research/deep`, `/api/agents/plan` | admin/session | Orchestration endpoints. |
| `/api/dev/analyze` | admin/session | Security self-scan of the repo (reads files; result is advisory). |
| `/api/hf/models`, `/api/openrouter/status`, `/api/free-tier/models` | admin/session | Fixed-host catalogs via `outboundFetch`. |
| `/api/tools/ubuntu-status` | admin/session | `execFile("which", …)` probes only (argv, no shell). |

## System-upgrade surface (systemUpgradeEndpoints.ts)

Routes: `/api/fim/*`, `/api/inline-edit`, `/api/codebase/*`, `/api/git/*`,
`/api/rules`, `/api/prompts`, `/api/sessions`, `/api/automations*`,
`/api/review/*`.

Auth: **prefix gate in server.ts** — `app.use([prefixes],
requireAdminOrSession)` is registered immediately before
`registerUpgradeEndpoints(app)`, so every route in the module is admin-gated
by default. *Limitation:* a future route under a **new** prefix is not gated
until the prefix list is extended (see `SECURITY_KNOWN_LIMITATIONS.md`).

Transport/process notes: provider calls via `outboundFetch`; local-AI
providers (Ollama/LM Studio, legacy `apiKey`-as-baseUrl contract) may use
private addresses per `securityPolicy.ts`. Git integration and the automation
command runner use `execFile` with argv arrays and a fixed command allowlist
(`git status/log/branch`, `npm run lint/build/test`, constrained `echo`);
shell metacharacters are rejected; no shell is spawned. GPU probe uses
`execFile("nvidia-smi", [fixed argv])`.

## Public/unauthenticated

| Route | Notes |
| --- | --- |
| `GET /healthz`, `GET /api/health` | Liveness only; no data. |
| Static console assets (`dist/`), SPA fallback | Public by design; contain no credentials (CSP applies). |

## Outbound transports — quick reference

| Mechanism | Where | Pinning |
| --- | --- | --- |
| `outboundFetch` | Gateway dispatch/discovery/verify, embeddings/TTS/video poll, proxy probe, system-upgrade provider calls, console fixed-host calls, search providers, resilience wrapper | Resolve-once + direct-IP dial, per-hop redirect revalidation, credential stripping, size/timeout caps, streaming. |
| `safeFetch` | `/api/chat/custom`, model-list fetch, proxy-test, Scraper/chat tools | Same pinning model, buffered bodies. |
| Raw `fetch()` | **None in server code** (CI-enforced). Browser bundles use relative `/api/*` only. | — |
