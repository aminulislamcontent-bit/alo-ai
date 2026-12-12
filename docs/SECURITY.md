# Security model

This document describes what ALO AI protects, how, and what remains an
operator's responsibility.

## Trust boundaries

```
Untrusted                    │ Boundary                    │ Trusted
─────────────────────────────┼─────────────────────────────┼──────────────────────
/v1 callers with an ALO key  │ scope + quota + allowlist   │ gateway engine
console users                │ admin session / admin token │ /api routes
user-supplied URLs           │ SSRF guard (DNS-aware)      │ outbound fetch
generated code               │ node --permission + sandbox │ host
workspace file paths         │ realpath containment        │ repository files
browser console              │ never holds credentials     │ server vault
```

## Authentication

**Public API (`/v1`)** — an ALO key in `Authorization: Bearer alo-live-…` or
`x-api-key`. Keys are compared by SHA-256 hash, so the store never contains a
usable plaintext key. Each key carries:

- `scopes` — `chat`, `image`, `video`, `audio`, `embeddings`, `tools`, `admin`.
  `admin` implies all; nothing else implies `admin`.
- `allowedModels` — optional exact-match allowlist.
- `rpmLimit` and `dailyTokenQuota` — enforced per key, with a UTC midnight roll.
- `isActive` — revocation is immediate.

Query-string credentials are rejected. This is deliberate: URLs end up in access
logs, proxy logs, `Referer` headers and browser history.

**Console (`/api`)** — either the `x-alo-admin-token` header or an
`alo_admin_session` cookie obtained from `POST /api/session`. The cookie is:

- `HttpOnly` — not readable by JavaScript, so XSS cannot exfiltrate it;
- `SameSite=Strict` — not sent on cross-site requests, so CSRF is structurally
  blocked;
- `Secure` when `NODE_ENV=production`;
- HMAC-SHA256 signed over an expiry with the admin token as the key, so it cannot
  be forged or extended, and rotating `ALO_ADMIN_TOKEN` invalidates every session.

If `ALO_ADMIN_TOKEN` is unset in production, admin routes return **503** — a
misconfigured server fails closed rather than running open.

The gateway control plane (`/api/gateway/*`) accepts the admin token header or an
authenticated console session. A session is not a weaker credential: it is an
HMAC of the admin token with a 12h expiry, delivered as an HttpOnly,
SameSite=Strict cookie that JavaScript cannot read and cross-site requests cannot
send. ALO API keys — including `admin`-scoped ones — never reach this surface.

## Credential storage

Provider secrets are encrypted with AES-256-GCM before they are written to
`alo_gateway_store.json`. The master key is either:

1. the file `tmp/.alo_gateway_master.key` (mode 0600), or
2. `ALO_GATEWAY_SECRET`, hashed with SHA-256.

**Precedence rule:** if a key file already exists, it wins even when
`ALO_GATEWAY_SECRET` is set, and a warning is logged. Switching keys would make
every stored provider credential undecryptable. Rotation is a deliberate,
documented procedure (see docs/OPERATIONS.md), not an implicit side effect of
adding an environment variable.

The browser never stores provider credentials. `/api/credentials` is the only
path, and it writes to the encrypted store. The previous implementation kept
"encrypted" keys in `localStorage` under a passphrase derived from a device id
stored beside the ciphertext; that offered no protection against XSS and has been
removed, with legacy entries purged on boot.

## Code sandbox

User-submitted code never runs with the server's privileges:

- `node --permission --allow-fs-read=<sandbox> --allow-fs-write=<sandbox>`, so the
  runtime denies filesystem access outside the sandbox root;
- `unshare -rn` (when available) drops the network namespace;
- source is rejected if it references `child_process`, `worker_threads`,
  `vm`, `process.binding`, `require`, or a dynamic `import()` — including
  string-concatenated forms, because the check runs on the source text;
- 10 second wall-clock limit, 512 KB output cap, SIGKILL on overrun.

Defence in depth: even if the source filter misses a construct, the permission
model and the network namespace still bound the damage.

## SSRF

Every user-supplied URL is checked twice:

1. **Syntax** — only `http`/`https`, no embedded credentials, no metadata
   hostnames (`169.254.169.254`, `metadata.google.internal`, …).
2. **Resolution** — the hostname is resolved and every answer must be public.
   A hostname that resolves to `127.0.0.1` is rejected even if the URL looks
   public.

`ALO_ALLOW_PRIVATE_UPSTREAM=true` permits private/loopback targets for operators
who intentionally front a local model server. Metadata addresses remain blocked
regardless.

## Logging and redaction

- ALO keys, OpenAI/Anthropic/Google/Groq/NVIDIA/HuggingFace tokens and bearer
  tokens are redacted in audit logs.
- Query strings are stripped from logged URLs.
- Request bodies are never logged.
- The audit log records route, method, status, client IP and redacted details.

## Path containment

All file operations resolve `realpath` and compare with a path separator, so:

- `../../etc/passwd` → rejected;
- `/srv/app-backup` when the root is `/srv/app` → rejected (the old
  `startsWith()` check accepted this);
- a symlink inside the root pointing outside → rejected.

## What remains the operator's responsibility

- Serving the app over TLS (session cookies are `Secure` in production, which
  requires HTTPS).
- Setting `TRUST_PROXY` correctly. Setting it to `true` behind no proxy lets a
  client spoof `X-Forwarded-For` and evade rate limiting.
- Keeping `ALO_ADMIN_TOKEN` and the master key out of shell history, process
  arguments and chat. Use a secret manager.
- Off-host backups of the store **and** the key together.
- Pinning the deploy host key (`UBUNTU_KNOWN_HOSTS`).

## Reporting

Security issues: contact ALO Labs privately rather than opening a public issue.
