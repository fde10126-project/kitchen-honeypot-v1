#!/usr/bin/env bash
# 一次性設定：kibana_system 密碼、honeypot-* 索引範本。重複執行沒關係。
set -euo pipefail
ES=http://elasticsearch:9200
AUTH="elastic:${ELASTIC_PASSWORD}"

echo "[setup] 設定 kibana_system 密碼…"
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -u "$AUTH" -X POST "$ES/_security/user/kibana_system/_password" \
    -H 'Content-Type: application/json' -d "{\"password\":\"${KIBANA_PASSWORD}\"}")
  [ "$code" = "200" ] && break
  echo "[setup] 還沒好（HTTP $code），2 秒後再試"; sleep 2
done
[ "$code" = "200" ] || { echo "[setup] 設定密碼失敗，請檢查 .env 的 ELASTIC_PASSWORD"; exit 1; }

echo "[setup] 建立索引範本 honeypot…"
curl -sf -u "$AUTH" -X PUT "$ES/_index_template/honeypot" \
  -H 'Content-Type: application/json' --data-binary @/setup/index-template.json
echo

# ---- 訪客統計（每個環境＋IP 一筆）：規則說明見 elk/README.md「訪客分類」 ----
# 範本只套用到「之後新建」的索引；範本改版前就存在的 honeypot-* 索引要手動補欄位，
# 否則 Transform 的 script 讀 doc['honeypot.client_type'] 會出錯
echo "[setup] 舊索引補上新欄位（event.ingested、honeypot.client_type／client_tool）…"
curl -s -u "$AUTH" -X PUT "$ES/honeypot-*/_mapping" \
  -H 'Content-Type: application/json' -o /dev/null -w '[setup] HTTP %{http_code}\n' -d '{
    "properties": {
      "event": {"properties": {"ingested": {"type": "date"}}},
      "honeypot": {"properties": {
        "client_type": {"type": "keyword"},
        "client_tool": {"type": "keyword"}
      }}
    }
  }'

echo "[setup] 舊資料補上 event.ingested（Transform 用它判斷新資料）…"
curl -s -u "$AUTH" -X POST "$ES/honeypot-*/_update_by_query?conflicts=proceed&refresh=true" \
  -H 'Content-Type: application/json' -o /dev/null -w '[setup] HTTP %{http_code}\n' -d '{
    "query": {"bool": {"must_not": {"exists": {"field": "event.ingested"}}}},
    "script": {"lang": "painless", "source": "if (ctx._source.event == null) { ctx._source.event = [:]; } ctx._source.event.ingested = ctx._source[\"@timestamp\"];"}
  }'

echo "[setup] 訪客標籤 pipeline（貼標籤＋依 IP 查國家）…"
curl -sf -u "$AUTH" -X PUT "$ES/_ingest/pipeline/kitchen-visitor-label" \
  -H 'Content-Type: application/json' --data-binary @/setup/visitors/label-pipeline.json -o /dev/null

# 訪客資料是從 log 算出來的，每次都砍掉重算（改規則或欄位後不用手動清）
echo "[setup] 重建訪客 Transform 與索引 kitchen-visitors…"
curl -s -u "$AUTH" -X POST "$ES/_transform/kitchen-visitors/_stop?force=true&wait_for_completion=true" -o /dev/null
curl -s -u "$AUTH" -X DELETE "$ES/_transform/kitchen-visitors" -o /dev/null
curl -s -u "$AUTH" -X DELETE "$ES/kitchen-visitors" -o /dev/null
curl -sf -u "$AUTH" -X PUT "$ES/kitchen-visitors" \
  -H 'Content-Type: application/json' --data-binary @/setup/visitors/index.json -o /dev/null
curl -sf -u "$AUTH" -X PUT "$ES/_transform/kitchen-visitors?defer_validation=true" \
  -H 'Content-Type: application/json' --data-binary @/setup/visitors/transform.json -o /dev/null
code=$(curl -s -u "$AUTH" -X POST "$ES/_transform/kitchen-visitors/_start" -o /tmp/start.json -w '%{http_code}')
if [ "$code" = "200" ]; then
  echo "[setup] 訪客 Transform 已啟動，10 秒後檢查狀態…"
  sleep 10
  curl -s -u "$AUTH" "$ES/_transform/kitchen-visitors/_stats" \
    | grep -o '"state":"[a-z]*"\|"health":{"status":"[a-z]*"\|"reason":"[^"]*"' | sed 's/^/[setup]   /'
  curl -s -u "$AUTH" "$ES/kitchen-visitors/_count" | grep -o '"count":[0-9]*' | sed 's/^/[setup]   訪客筆數 /'
else
  echo "[setup] 訪客 Transform 還沒啟動（HTTP $code，多半是還沒有任何 log）。匯入 log 後執行：docker compose run --rm setup"
  cat /tmp/start.json; echo
fi
echo "[setup] 完成"
