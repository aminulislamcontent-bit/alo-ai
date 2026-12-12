# Deployment

## Prerequisites

- Node.js 22 (the runtime must support `--permission`)
- npm (the lockfile is authoritative — always `npm ci`)
- A reverse proxy (nginx/Caddy) terminating TLS in front of the app
- `unshare` from util-linux for the sandbox network namespace (optional but
  recommended; the sandbox degrades to filesystem-only containment without it)

## Install

```bash
git clone <repo> /var/www/alo-ai
cd /var/www/alo-ai
cp .env.example .env
```

Set at minimum:

```ini
NODE_ENV=production
PORT=3000
ALO_ADMIN_TOKEN=<openssl rand -hex 32>
TRUST_PROXY=1
```

`ALO_ADMIN_TOKEN` is mandatory. Without it, admin routes answer **503** — the
server deliberately fails closed instead of running open.

```bash
npm ci
npm run lint
npm test
npm run build
```

`npm ci` must succeed with zero lockfile changes. If it rewrites
`package-lock.json`, the lockfile is stale; commit the fix rather than
`npm install`-ing over it.

## Process management

```bash
pm2 start ecosystem.config.cjs
pm2 save
```

The ecosystem file runs `node dist/server.cjs` with `--max-memory-restart`.
Logs go to the app directory; ship them off-host with your log collector.

## Health checks

```bash
curl -fsS http://127.0.0.1:3000/healthz
```

`/healthz` is the only unauthenticated endpoint by design. Everything else needs
the admin token or an ALO key. Use it as the load balancer health check.

## Reverse proxy (nginx)

```nginx
server {
  listen 443 ssl http2;
  server_name api.alolabs.net;

  ssl_certificate     /etc/letsencrypt/live/api.alolabs.net/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/api.alolabs.net/privkey.pem;

  client_max_body_size 25m;          # match MAX_UPLOAD_BYTES

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # streaming responses must not be buffered
    proxy_buffering off;
    proxy_read_timeout 300s;
  }
}
```

Set `TRUST_PROXY=1` for exactly one proxy hop. Setting it higher, or `true` with
no proxy, lets clients spoof `X-Forwarded-For` and evade rate limiting.

## CORS

Only `/v1` sends CORS headers. `/api` is same-origin: the console must be served
from the same host as the API.

```ini
# explicit list for browser clients
CORS_ALLOWED_ORIGINS=https://console.alolabs.net,https://alolabs.net
```

With a list, the server echoes a matching `Origin` and sets `Vary: Origin`. With
`*`, any origin is allowed — acceptable only because `/v1` still requires an ALO
key.

## CI deployment

`.github/workflows/deploy-ubuntu.yml` deploys on push to `main` after the test
gate passes. Required repository secrets:

| Secret | Purpose |
| --- | --- |
| `UBUNTU_HOST` | deploy target |
| `UBUNTU_USER` | SSH user |
| `UBUNTU_SSH_KEY` | private key |
| `UBUNTU_PORT` | SSH port (default 22) |
| `UBUNTU_APP_DIR` | absolute path on the server |
| `UBUNTU_KNOWN_HOSTS` | **pinned** host key line (recommended) |

Pinning the host key matters: a live `ssh-keyscan` trusts whatever answers first,
which is exactly the MITM window an attacker needs on the deploy path. Without
the secret the workflow falls back to a keyscan and emits a warning.

`UBUNTU_APP_DIR` is validated (absolute path, no shell metacharacters) before it
is interpolated into the remote command.

## Manual deploy

```bash
cd /var/www/alo-ai
git fetch origin main
git reset --hard origin/main
npm ci && npm run build
pm2 reload alo-ai
curl -fsS http://127.0.0.1:3000/healthz
```

`deploy/update.sh` performs these steps with the same ordering.

## Rollback

```bash
cd /var/www/alo-ai
git log --oneline -5
git reset --hard <previous-sha>
npm ci && npm run build
pm2 reload alo-ai
```

The gateway store is forward-compatible: a rollback keeps the existing store and
master key, so credentials remain readable. Never restore an older store over a
newer one without a backup of the current state.

## Pre-deploy checklist

- [ ] `npm ci` succeeds without modifying the lockfile
- [ ] `npm run lint` clean
- [ ] `npm test` green (unit + integration)
- [ ] `npm run build` succeeds
- [ ] `/healthz` returns 200
- [ ] unauthenticated `/api/gateway/state` returns 401
- [ ] authenticated `/api/gateway/state` returns 200
- [ ] backup of the store **and** key taken before any migration
