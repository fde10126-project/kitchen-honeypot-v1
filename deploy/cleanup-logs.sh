#!/usr/bin/env bash
# 清理雲端主機上的舊 log：超過 14 天的刪掉；整個資料夾超過上限時從最舊的開始刪，避免硬碟被灌爆。
# ELK 主機每 15 分鐘就會拉一次，正常情況下早就拉回去了。由 kitchen-cleanup.timer 每天執行。
set -euo pipefail
LOG_DIR=/var/log/kitchen
KEEP_DAYS=14
MAX_MB=3000

find "$LOG_DIR" -maxdepth 1 -name 'events-*.ndjson' -mtime +"$KEEP_DAYS" -print -delete

while [ "$(du -sm "$LOG_DIR" | cut -f1)" -gt "$MAX_MB" ]; do
  oldest=$(ls -1tr "$LOG_DIR"/events-*.ndjson 2>/dev/null | head -n 1)
  [ -n "$oldest" ] || break
  [ "$oldest" = "$LOG_DIR/events-$(date -u +%F).ndjson" ] && break   # 今天的檔案不刪
  echo "超過 ${MAX_MB} MB，刪除 $oldest"
  rm -f -- "$oldest"
done

# 資料庫：刪掉舊對局的明細（以遊戲帳號執行，避免產生 root 擁有的暫存檔）
DB=/var/lib/kitchen/game.db
if [ -f "$DB" ]; then
  runuser -u kitchen -- /opt/kitchen_honeypot/.venv/bin/python /opt/kitchen_honeypot/maintenance.py "$DB"
fi
