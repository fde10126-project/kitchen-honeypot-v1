#!/usr/bin/env bash
# 在雲端主機登記 ELK 主機拉 log 用的公鑰。這把金鑰只能「唯讀」讀 /var/log/kitchen，
# 不能開 shell、不能轉送連接埠、不能寫入任何東西。
#     sudo bash deploy/add-logpull-key.sh "ssh-ed25519 AAAA... kitchen-logpull"
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "請用 sudo 執行"; exit 1; }
KEY="${1:-}"
case "$KEY" in
  ssh-ed25519\ *) ;;
  *) echo '用法：sudo bash deploy/add-logpull-key.sh "ssh-ed25519 AAAA..."（整行公鑰，前後加雙引號）'; exit 1 ;;
esac

RRSYNC=$(command -v rrsync || true)
[ -n "$RRSYNC" ] || RRSYNC=/usr/share/doc/rsync/scripts/rrsync
[ -e "$RRSYNC" ] || { echo "找不到 rrsync（rsync 套件附的）"; exit 1; }

install -d -o logpull -g logpull -m 700 /home/logpull/.ssh
echo "restrict,command=\"$RRSYNC -ro /var/log/kitchen/\" $KEY" > /home/logpull/.ssh/authorized_keys
chown logpull:logpull /home/logpull/.ssh/authorized_keys
chmod 600 /home/logpull/.ssh/authorized_keys
echo "已登記。這把金鑰只能用 rsync 唯讀讀取 /var/log/kitchen。"
