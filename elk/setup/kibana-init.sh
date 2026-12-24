#!/usr/bin/env bash
# 建立「廚房蜜罐」資料檢視（honeypot-*）；有 kibana/dashboard.ndjson 就一併匯入儀表板。
set -euo pipefail
KB=http://kibana:5601
AUTH="elastic:${ELASTIC_PASSWORD}"

echo "[kibana-init] 建立資料檢視…"
curl -s -u "$AUTH" -X POST "$KB/api/data_views/data_view" \
  -H 'kbn-xsrf: true' -H 'Content-Type: application/json' \
  -d '{"override":true,"data_view":{"id":"honeypot","title":"honeypot-*","name":"廚房蜜罐","timeFieldName":"@timestamp"}}' \
  -o /dev/null -w '[kibana-init] HTTP %{http_code}\n'

echo "[kibana-init] 建立訪客資料檢視…"
curl -s -u "$AUTH" -X POST "$KB/api/data_views/data_view" \
  -H 'kbn-xsrf: true' -H 'Content-Type: application/json' \
  -d '{"override":true,"data_view":{"id":"kitchen-visitors","title":"kitchen-visitors","name":"廚房蜜罐訪客","timeFieldName":"last_seen"}}' \
  -o /dev/null -w '[kibana-init] HTTP %{http_code}\n'

# 每次 docker compose up（例如虛擬機重開機）都會跑這支。
# 預設「只補缺的、不覆蓋」：在 Kibana 改過的儀表板不會被 repo 裡較舊的 dashboard.ndjson 蓋掉。
# 要用 repo 的版本強制覆蓋：docker compose run --rm -e FORCE_DASHBOARD=1 kibana-init
if [ -s /kibana/dashboard.ndjson ]; then
  if [ "${FORCE_DASHBOARD:-0}" = "1" ]; then
    echo "[kibana-init] 匯入儀表板（強制覆蓋 Kibana 裡的版本）…"
    MODE="overwrite=true"
  else
    echo "[kibana-init] 匯入儀表板（已存在的物件保留不動）…"
    MODE="overwrite=false"
  fi
  RESULT=$(curl -s -u "$AUTH" -X POST "$KB/api/saved_objects/_import?$MODE" \
    -H 'kbn-xsrf: true' --form file=@/kibana/dashboard.ndjson)
  echo "[kibana-init] 新匯入 $(echo "$RESULT" | grep -o '"successCount":[0-9]*' | cut -d: -f2) 個物件"
  if echo "$RESULT" | grep -q '"conflict"'; then
    echo "[kibana-init] 已存在的儀表板與圖沒有覆蓋（要用 repo 版本請加 -e FORCE_DASHBOARD=1）"
  fi
fi
echo "[kibana-init] 完成"
