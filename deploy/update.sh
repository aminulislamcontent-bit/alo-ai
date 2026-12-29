#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$APP_DIR"

echo "==> [ALO Deploy] Updating in $APP_DIR at $(date -u +%Y-%m-%dT%H:%M:%SZ)"

mkdir -p tmp logs data/gateway/backups
chmod 700 tmp
chmod -R 700 data

if [ ! -f .env ]; then
  echo "WARNING: .env missing in $APP_DIR; creating from .env.example with fresh ALO_GATEWAY_SECRET"
  cp .env.example .env
  FRESH_SECRET="$(openssl rand -hex 32)"
  sed -i "s|^ALO_GATEWAY_SECRET=.*|ALO_GATEWAY_SECRET=\"$FRESH_SECRET\"|" .env
  chmod 600 .env
fi

echo "==> Installing production + build dependencies (npm ci)..."
npm ci --no-audit --no-fund

echo "==> Running TypeScript lint & production build..."
npm run lint
npm run build

echo "==> Reloading PM2 process (alo-ai)..."
if pm2 describe alo-ai >/dev/null 2>&1; then
  pm2 reload ecosystem.config.cjs --env production --update-env
else
  pm2 start ecosystem.config.cjs --env production
fi
pm2 save

echo "==> Waiting for health check on http://127.0.0.1:3000/healthz ..."
HEALTHY=0
for i in $(seq 1 20); do
  if curl -sf http://127.0.0.1:3000/healthz >/dev/null 2>&1; then
    HEALTHY=1
    break
  fi
  sleep 1
done

if [ "$HEALTHY" -ne 1 ]; then
  echo "ERROR: Server failed health check after deploy. Recent PM2 logs:"
  pm2 logs alo-ai --lines 40 --nostream || true
  exit 1
fi

curl -sf http://127.0.0.1:3000/api/health >/dev/null
echo "==> [ALO Deploy] Live and healthy on port 3000!"
