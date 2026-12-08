# GitHub PR → `main` → Auto-Live Ubuntu Deployment Guide

This setup automates validation on every Pull Request to `main` and automatically deploys live to your Ubuntu server whenever a PR is merged (or commits are pushed) to `main`.

---

## Included Files
- `.github/workflows/pr-check.yml` — Runs `npm ci`, `npm run lint`, and `npm run build` on every Pull Request targeting `main`.
- `.github/workflows/deploy-ubuntu.yml` — Triggered on push/merge to `main`; verifies the build and SSHes into your Ubuntu server to pull `main` and run `deploy/update.sh`.
- `ecosystem.config.cjs` — PM2 production process configuration (`node dist/server.cjs` on port `3000`).
- `deploy/ubuntu-setup.sh` — One-time Ubuntu 22.04 / 24.04 VPS setup (Node.js 22, PM2, Nginx, UFW, Certbot SSL, `.env` master secret generation).
- `deploy/update.sh` — Zero-downtime update & PM2 reload script with `/healthz` verification (preserves `.env` and `tmp/alo_gateway_store.json`).
- `deploy/nginx-alo-ai.conf` — Nginx reverse proxy with SSE streaming support for `/v1/chat/completions`, `/v1/messages`, and `/api/*`.

---

## Step 1: One-Time Ubuntu Server Setup
SSH into your Ubuntu server and run:

```bash
git clone https://github.com/<YOUR_ORG>/<YOUR_REPO>.git /tmp/alo-setup
sudo bash /tmp/alo-setup/deploy/ubuntu-setup.sh api.alolabs.net https://github.com/<YOUR_ORG>/<YOUR_REPO>.git main /var/www/alo-ai
rm -rf /tmp/alo-setup
```

*(If deploying by IP without a domain yet, replace `api.alolabs.net` with `_`.)*

If your GitHub repository is **private**, configure a read-only GitHub Deploy Key on the Ubuntu server first (`ssh-keygen -t ed25519`, add `~/.ssh/id_ed25519.pub` under **Repo → Settings → Deploy keys**).

Edit `/var/www/alo-ai/.env` if you want to add environment API keys (`GEMINI_API_KEY`, etc.) or manage all provider accounts directly inside the ALO Admin Dashboard (`tmp/alo_gateway_store.json` persists across deploys).

---

## Step 2: Add GitHub Repository Secrets
On your Ubuntu server, create a dedicated SSH keypair for GitHub Actions (or use your deploy key):

```bash
ssh-keygen -t ed25519 -C "github-actions-alo-deploy" -f ~/.ssh/alo_gh_deploy -N ""
cat ~/.ssh/alo_gh_deploy.pub >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
cat ~/.ssh/alo_gh_deploy
```

In your GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret Name | Value |
|---|---|
| `UBUNTU_HOST` | Public IP or hostname of your Ubuntu server |
| `UBUNTU_USER` | SSH username on Ubuntu (e.g. `ubuntu` or `deploy`) |
| `UBUNTU_SSH_KEY` | Full contents of `~/.ssh/alo_gh_deploy` private key |
| `UBUNTU_PORT` *(optional)* | SSH port (defaults to `22`) |
| `UBUNTU_APP_DIR` *(optional)* | Server path (defaults to `/var/www/alo-ai`) |

---

## Step 3: PR → Merge → Auto-Live Flow
1. Create a feature branch and open a Pull Request to `main`.
2. **`PR Build & Type Check`** (`pr-check.yml`) automatically verifies `npm run lint` and `npm run build`.
3. Merge the PR into `main`.
4. **`Auto-Deploy to Ubuntu Server`** (`deploy-ubuntu.yml`) triggers automatically, SSHes into Ubuntu, pulls `origin/main`, rebuilds `dist/server.cjs`, reloads PM2 cleanly (`pm2 reload ecosystem.config.cjs`), and verifies `GET /healthz` and `GET /api/gateway/state`.
