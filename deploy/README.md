# ALO AI — Manual Ubuntu Deployment Guide

This setup is **manual-only**: there is no GitHub Actions auto-deploy. You deploy
by cloning the repository on the server (or copying the files over) and running
the provided scripts yourself. This keeps the server state fully under your
control — nothing is pushed or reset from Git without your explicit action.

---

## Included Files
- `.github/workflows/pr-check.yml` — Runs `npm ci`, `npm run lint`, audit gate,
  unit/integration tests, build and a live smoke test on every Pull Request
  targeting `main`. This is validation only — it does **not** deploy.
- `ecosystem.config.cjs` — PM2 production process configuration
  (`node dist/server.cjs` on port `3000`).
- `deploy/ubuntu-setup.sh` — One-time Ubuntu 22.04 / 24.04 VPS setup
  (Node.js 22, PM2, Nginx, UFW, Certbot SSL, `.env` master secret generation).
- `deploy/update.sh` — Manual update & PM2 reload script with `/healthz`
  verification (preserves `.env` and `tmp/alo_gateway_store.json`).
- `deploy/nginx-alo-ai.conf` — Nginx reverse proxy with SSE streaming support
  for `/v1/chat/completions`, `/v1/messages`, and `/api/*`.

---

## Step 1: One-Time Ubuntu Server Setup
SSH into your Ubuntu server and run:

```bash
git clone https://github.com/<YOUR_ORG>/<YOUR_REPO>.git /tmp/alo-setup
sudo bash /tmp/alo-setup/deploy/ubuntu-setup.sh api.alolabs.net https://github.com/<YOUR_ORG>/<YOUR_REPO>.git main /var/www/alo-ai
rm -rf /tmp/alo-setup
```

*(If deploying by IP without a domain yet, replace `api.alolabs.net` with `_`.)*

If your GitHub repository is **private**, configure a read-only GitHub Deploy
Key on the Ubuntu server first (`ssh-keygen -t ed25519`, add
`~/.ssh/id_ed25519.pub` under **Repo → Settings → Deploy keys**).

Edit `/var/www/alo-ai/.env` if you want to add environment API keys
(`GEMINI_API_KEY`, etc.) or manage all provider accounts directly inside the
ALO Admin Dashboard (`tmp/alo_gateway_store.json` persists across deploys).

---

## Step 2: Manual Updates (after new code is available)
When you want to deploy the latest code, run on the server:

```bash
cd /var/www/alo-ai
git fetch origin main
git reset --hard origin/main
bash deploy/update.sh
```

`deploy/update.sh` installs dependencies, lints, builds, reloads PM2 and
verifies `GET /healthz` and `GET /api/health` before reporting success. It
preserves your `.env` and gateway store — no data is lost on update.

If you prefer to copy files instead of using Git on the server, simply copy the
repository contents into `/var/www/alo-ai` (keeping `.env`, `data/` and `tmp/`
intact) and run `bash deploy/update.sh`.

---

## Step 3: Health Check

```bash
curl -fsS http://127.0.0.1:3000/healthz
```

The app is live when this returns `200 OK`. The gateway API is then available
at `https://<your-domain>/v1` and the admin console at `https://<your-domain>/`.
