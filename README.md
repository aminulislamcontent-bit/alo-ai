# ALO AI

Multi-provider AI orchestration gateway and console. One OpenAI / Anthropic /
Gemini compatible API in front of many providers, with model routing, account
pools, failover, usage quotas and a browser console for operators.

```
Browser console ──┐
                  ├─ /api/*  (console, admin session)  ─┐
SDK / clients ────┴─ /v1/*   (public API, ALO keys)     ─┴─ provider accounts (encrypted)
```

## Quick start

```bash
cp .env.example .env
# set ALO_ADMIN_TOKEN to a long random value
openssl rand -hex 32

npm ci
npm run build
npm start                 # http://localhost:3000
```

Development (Vite middleware + hot reload):

```bash
npm run dev
```

The console prompts once for the admin token, exchanges it for an HttpOnly
session cookie (`POST /api/session`) and then works like a normal web app.

## Verification

```bash
npm run lint              # tsc --noEmit
npm run test:unit         # node:test unit suites
npm run test:integration  # builds, boots the real server on a temp data dir
npm test                  # both
```

The integration suite boots the production bundle with a throwaway
`ALO_GATEWAY_DATA_DIR` and a throwaway admin token. It never touches a real
gateway store, ledger, master key or provider credential.

## API surface

Two deliberately separate surfaces:

| Surface | Auth | CORS | Purpose |
| --- | --- | --- | --- |
| `/v1/*` | `Authorization: Bearer alo-live-…` or `x-api-key` | yes, configurable via `CORS_ALLOWED_ORIGINS` | Public, OpenAI/Anthropic/Gemini compatible API |
| `/api/*` | Admin token header **or** console session cookie | no (same-origin) | Console: gateway control, files, workspace, sandbox |

ALO keys are scoped (`chat`, `image`, `video`, `audio`, `embeddings`, `tools`,
`admin`) and can carry a model allowlist, an RPM limit and a daily token quota.
A `chat`-scoped key can never reach the admin control plane.

Keys are only accepted in headers. Query-string credentials (`?key=`) were
removed because URLs leak into access logs, proxy logs and browser history.

### Streaming chat

```bash
curl https://api.alolabs.net/v1/chat/completions \
  -H "Authorization: Bearer $ALO_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"alo-auto","messages":[{"role":"user","content":"hello"}],"stream":true}'
```

## Security model

- **Admin surface closed by default.** With no `ALO_ADMIN_TOKEN` in production,
  admin routes return 503 rather than running open.
- **Sessions are HttpOnly + SameSite=Strict + Secure in production**, HMAC-signed
  with the admin token, 12 hour TTL. The token is never stored in `localStorage`.
- **Provider credentials never reach the browser.** They live in the gateway
  store encrypted with AES-256-GCM. The console talks to `/api/credentials`; the
  legacy localStorage cache is purged on boot.
- **Generated code runs isolated.** `node --permission` with a scoped filesystem
  root, `unshare -rn` network namespace when available, 10s CPU limit and output
  caps, and a source filter that rejects `child_process` / dynamic `import()`.
- **SSRF is blocked at the DNS layer** for user-supplied upstream URLs, including
  `169.254.169.254`. `ALO_ALLOW_PRIVATE_UPSTREAM=true` is the explicit opt-out for
  intentionally private upstreams; metadata endpoints stay blocked either way.
- **Path containment uses `realpath`**, so `../` traversal, prefix-sibling
  directories (`/srv/app` vs `/srv/app-backup`) and symlink escapes all fail.
- **Secrets are redacted** from audit logs and request logs, including credentials
  embedded in URLs.

See [docs/SECURITY.md](docs/SECURITY.md) for the full model and threat notes.

## Operations

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — install, reverse proxy, TLS, PM2,
  health checks, CI deployment.
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — backups, restore, key rotation,
  quota incidents, rollback.

Back up the store **and** its encryption key together:

```bash
node scripts/backup-gateway-data.mjs /var/lib/alo-ai /var/backups/alo-ai
```

## Repository layout

```
server.ts                     Express app: routes, middleware, static/Vite serving
src/core/gateway/             store (encrypted), engine (failover), v1 router, control router
src/core/security/            auth, SSRF, path containment, redaction
src/core/models/              model resolution, orchestration, upgrade endpoints
src/core/tools/               tool registry and file tools
src/core/pdf/                 single PDF extraction entry point
src/components/               console UI (React)
tests/unit                    node:test unit suites
tests/integration             boots the built server against a temp data dir
scripts/                      backup/restore, verification helpers
docs/                         security, deployment, operations
```

## Status of known limitations

- The gateway control router (`/api/gateway/*`) requires the admin token header;
  it is not reachable from the cookie session. The console uses the token prompt
  for these calls.
- Model availability depends on the provider account you connect; the built-in
  catalogue only advertises ids that exist upstream, and unknown ids are resolved
  through `resolveOfficialModelId()` rather than being forwarded blindly.
- Staging deployment from this repository requires credentials that are not part
  of the repo; see docs/DEPLOYMENT.md.

## License

Proprietary — ALO Labs.
