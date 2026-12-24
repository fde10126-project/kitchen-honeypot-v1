#!/usr/bin/env bash
# 在「ELK 主機」（例如自己電腦上的虛擬機）執行：把雲端主機的 log 拉回 ~/elk/input/，Logstash 會自動匯入。
#     ~/pull-logs.sh <雲端主機外部IP>
# 排程（每 15 分鐘）：crontab -e 加一行
#     */15 * * * * $HOME/pull-logs.sh <雲端主機外部IP> >> $HOME/pull-logs.log 2>&1
set -euo pipefail
HOST="${1:?用法：pull-logs.sh <雲端主機外部IP>}"
KEY="$HOME/.ssh/kitchen_logpull"
DEST="$HOME/elk/input/"

# --append-verify：log 檔只會變長，只傳新增的部分，而且同一個檔案不換 inode，Logstash 只讀新的那幾行
# -z：壓縮傳輸。拉 log 也算 GCP 對外流量（免費每月 1 GB），JSON 壓縮後約剩十分之一
rsync -az --append-verify --include='events-*.ndjson' --exclude='*' \
  -e "ssh -i $KEY -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20" \
  "logpull@${HOST}:/" "$DEST"
echo "$(date '+%F %T') 拉取完成"
