#!/usr/bin/env bash
set -euo pipefail

# One-time Ubuntu 22.04 / 24.04 bootstrap script for ALO AI + Unified API Gateway
# Usage:
#   sudo bash deploy/ubuntu-setup.sh <domain-or-_> <github-repo-url> [branch] [app-dir]
# Example:
#   sudo bash deploy/ubuntu-setup.sh api.alolabs.net https://github.com/your-org/alo-ai.git main /var/www/alo-ai

DOMAIN="${1:-_}"
REPO_URL="${2:-}"
BRANCH="${3:-main}"
APP_DIR="${4:-/var/www/alo-ai}"
RUN_USER="${SUDO_USER:-$USER}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run with sudo: sudo bash $0 $*"
  exit 1
fi

echo "==> Installing system prerequisites (curl, git, nginx, certbot, build-essential)..."
apt-get update -y
apt-get install -y curl git nginx certbot python3-certbot-nginx ufw openssl build-essential

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]; then
  echo "==> Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> Installing PM2 globally..."
  npm install -g pm2
fi

echo "==> Preparing application directory at $APP_DIR..."
mkdir -p "$APP_DIR"
chown -R "$RUN_USER:$RUN_USER" "$APP_DIR"

if [ ! -d "$APP_DIR/.git" ]; then
  if [ -z "$REPO_URL" ]; then
    echo "ERROR: $APP_DIR is not a git clone. Pass <github-repo-url> as 2nd argument."
    exit 1
  fi
  sudo -u "$RUN_USER" git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
else
  sudo -u "$RUN_USER" bash -lc "cd '$APP_DIR' && git fetch origin '$BRANCH' && git checkout '$BRANCH' && git reset --hard 'origin/$BRANCH'"
fi

cd "$APP_DIR"
mkdir -p tmp logs data/gateway/backups
chmod 700 tmp
chmod -R 700 data

if [ ! -f .env ]; then
  cp .env.example .env
  GATEWAY_SECRET="$(openssl rand -hex 32)"
  sed -i "s|^ALO_GATEWAY_SECRET=.*|ALO_GATEWAY_SECRET=\"$GATEWAY_SECRET\"|" .env
  if [ "$DOMAIN" != "_" ]; then
    sed -i "s|^APP_URL=.*|APP_URL=\"https://$DOMAIN\"|" .env
  else
    sed -i "s|^APP_URL=.*|APP_URL=\"http://localhost:3000\"|" .env
  fi
  chmod 600 .env
  echo "==> Created .env with auto-generated ALO_GATEWAY_SECRET. Add any provider keys if desired."
fi

chown -R "$RUN_USER:$RUN_USER" "$APP_DIR"

echo "==> Building & starting ALO AI via PM2 as $RUN_USER..."
sudo -u "$RUN_USER" bash -lc "cd '$APP_DIR' && bash deploy/update.sh"

# Enable PM2 auto-start on server reboot
pm2 startup systemd -u "$RUN_USER" --hp "$(eval echo "~$RUN_USER")" >/dev/null 2>&1 || true
sudo -u "$RUN_USER" pm2 save

echo "==> Configuring Nginx reverse proxy..."
NGINX_CONF="/etc/nginx/sites-available/alo-ai"
cp "$APP_DIR/deploy/nginx-alo-ai.conf" "$NGINX_CONF"
sed -i "s|server_name .*;|server_name $DOMAIN;|" "$NGINX_CONF"
ln -sf "$NGINX_CONF" /etc/nginx/sites-enabled/alo-ai
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl reload nginx

echo "==> Configuring UFW firewall (OpenSSH, Nginx Full)..."
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw allow 'Nginx Full' >/dev/null 2>&1 || true
ufw --force enable >/dev/null 2>&1 || true

if [ "$DOMAIN" != "_" ] && [ "$DOMAIN" != "localhost" ]; then
  echo "==> Attempting Let's Encrypt SSL certificate for $DOMAIN..."
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect || \
    echo "WARNING: Certbot skipped/failed (ensure DNS A record for $DOMAIN points to this server's public IP, then re-run: sudo certbot --nginx -d $DOMAIN)."
fi

echo ""
echo "=================================================================="
echo " ALO AI Ubuntu Server Setup Complete!"
echo " App Directory : $APP_DIR"
echo " Health Check  : http://127.0.0.1:3000/healthz"
echo " Gateway URL   : $([ "$DOMAIN" != "_" ] && echo "https://$DOMAIN/v1" || echo "http://<SERVER_IP>/v1")"
echo " Updates       : Run 'bash deploy/update.sh' after pulling new code."
echo "=================================================================="
