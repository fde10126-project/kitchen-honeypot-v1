#!/usr/bin/env bash
# 在雲端主機看玩家留言：sudo bash deploy/show-feedback.sh
# 存成 CSV 帶回 Windows：sudo bash deploy/show-feedback.sh --csv /tmp/feedback.csv
#   再在 Windows：gcloud compute scp kitchen:/tmp/feedback.csv . --zone=us-west1-b
set -euo pipefail
APP=/opt/kitchen_honeypot
"$APP/.venv/bin/python" "$APP/feedback.py" /var/lib/kitchen/game.db "$@"
