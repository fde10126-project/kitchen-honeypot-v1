#!/usr/bin/env bash
# 雲端主機初始化（Ubuntu 24.04）。在 clone 下來的 repo 裡執行：
#     cd ~/kitchen_honeypot && sudo bash deploy/setup-server.sh
# 可以重複執行：之後 git pull 更新程式，也是再跑一次這支（不會覆蓋已經產生的 SECRET_KEY）。
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "請用 sudo 執行"; exit 1; }
REPO="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/kitchen_honeypot
say() { echo -e "\n=== $* ==="; }

say "1. 安裝套件（Python、rsync、Caddy 官方版）"
apt-get update -q
apt-get install -y -q python3-venv rsync curl gnupg debian-keyring debian-archive-keyring apt-transport-https \
  fail2ban python3-systemd unattended-upgrades
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -y -q caddy
fi

say "2. 記憶體只有 1 GB，加 1 GB swap 避免記憶體不夠被砍"
if ! swapon --show | grep -q .; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

say "3. 建立帳號：kitchen（跑遊戲，沒有 sudo、不能登入）、logpull（只能唯讀拉 log）"
getent group kitchenlog >/dev/null || groupadd --system kitchenlog
id kitchen >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --no-create-home --shell /usr/sbin/nologin kitchen
id logpull >/dev/null 2>&1 || useradd --create-home --shell /bin/sh logpull
passwd -l logpull >/dev/null
usermod -aG kitchenlog logpull

say "4. 資料夾與權限"
install -d -o root -g root -m 755 "$APP"
install -d -o kitchen -g kitchen -m 700 /var/lib/kitchen           # game.db
install -d -o kitchen -g kitchenlog -m 2750 /var/log/kitchen      # log：kitchen 寫、kitchenlog 群組讀
install -d -o root -g kitchen -m 750 /etc/kitchen
if [ ! -f /etc/kitchen/kitchen.env ]; then
  cat > /etc/kitchen/kitchen.env <<EOF
APP_ENV=prod
SECRET_KEY=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
LOG_DIR=/var/log/kitchen
DB_PATH=/var/lib/kitchen/game.db
TRUST_PROXY=1
COOKIE_SECURE=0
EOF
  echo "已產生 /etc/kitchen/kitchen.env（含隨機 SECRET_KEY）"
fi
chown root:kitchen /etc/kitchen/kitchen.env && chmod 640 /etc/kitchen/kitchen.env

say "5. 複製程式到 $APP（程式檔屬於 root，遊戲帳號只能讀）"
rsync -a --delete --exclude .git --exclude .venv --exclude logs --exclude '*.db' \
  --exclude __pycache__ --exclude .pytest_cache --exclude 'elk/input' "$REPO/" "$APP/"
chown -R root:root "$APP"
chmod 755 "$APP/deploy/cleanup-logs.sh"
[ -x "$APP/.venv/bin/python" ] || python3 -m venv "$APP/.venv"
"$APP/.venv/bin/pip" install -q --upgrade pip
"$APP/.venv/bin/pip" install -q -r "$APP/deploy/requirements-prod.txt"

say "6. 安裝 systemd 服務與 Caddy 設定"
install -m 644 "$APP/deploy/kitchen.service" /etc/systemd/system/kitchen.service
install -m 644 "$APP/deploy/kitchen-cleanup.service" /etc/systemd/system/kitchen-cleanup.service
install -m 644 "$APP/deploy/kitchen-cleanup.timer" /etc/systemd/system/kitchen-cleanup.timer
install -m 644 "$APP/deploy/Caddyfile" /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl daemon-reload
systemctl enable --now kitchen caddy kitchen-cleanup.timer
systemctl restart kitchen
systemctl reload caddy

say "6b. 防護：fail2ban（封灌爆的 IP）、每日 reload、自動安全更新"
install -m 644 "$APP/deploy/fail2ban/kitchen-flood.conf" /etc/fail2ban/filter.d/kitchen-flood.conf
install -m 644 "$APP/deploy/fail2ban/kitchen.local" /etc/fail2ban/jail.d/kitchen.local
install -m 644 "$APP/deploy/kitchen-f2b-reload.service" /etc/systemd/system/kitchen-f2b-reload.service
install -m 644 "$APP/deploy/kitchen-f2b-reload.timer" /etc/systemd/system/kitchen-f2b-reload.timer
touch "/var/log/kitchen/events-$(date -u +%F).ndjson"   # fail2ban 啟動時至少要有一個檔案
chown kitchen:kitchenlog "/var/log/kitchen/events-$(date -u +%F).ndjson"
chmod 640 "/var/log/kitchen/events-$(date -u +%F).ndjson"
systemctl daemon-reload
systemctl enable --now kitchen-f2b-reload.timer unattended-upgrades
if fail2ban-client --test >/dev/null && systemctl enable fail2ban && systemctl restart fail2ban; then
  sleep 2
  fail2ban-client status kitchen-flood | sed -n '1,4p' || true
else
  echo "警告：fail2ban 沒有啟動成功（不影響遊戲），請把 journalctl -u fail2ban -n 30 的內容貼出來"
fi


say "7. 自我檢查"
sleep 2
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/ || true)
if [ "$code" = "200" ]; then echo "首頁 HTTP 200，正常"; else echo "首頁回 HTTP $code，請看：journalctl -u kitchen -n 50"; fi
ip=$(curl -s -H 'Metadata-Flavor: Google' \
  http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip || true)
echo "完成！Windows 瀏覽器開 http://${ip:-<主機外部IP>}/ （防火牆只放你自己的 IP）"
