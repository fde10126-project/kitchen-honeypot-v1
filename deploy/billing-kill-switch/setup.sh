#!/usr/bin/env bash
# 在 Cloud Shell 執行（不是在遊戲主機上）。把這個資料夾的三個檔案上傳到 Cloud Shell 後：
#   bash setup.sh          第一次：建立全部，先用模擬模式（DRY_RUN=1）
#   bash setup.sh live     測試沒問題後：改成正式模式（真的會停用計費）
set -euo pipefail
MODE=${1:-dry}
DRY_RUN=1; [ "$MODE" = "live" ] && DRY_RUN=0
PROJECT_ID=$(gcloud config get-value project 2>/dev/null)
REGION=us-west1
TOPIC=billing-kill-switch
SA_NAME=billing-kill-switch
SA="$SA_NAME@$PROJECT_ID.iam.gserviceaccount.com"
echo "=== 專案：$PROJECT_ID，模式：$([ "$DRY_RUN" = 1 ] && echo 模擬 || echo 正式) ==="

echo "=== 1. 啟用需要的 API ==="
gcloud services enable cloudbilling.googleapis.com pubsub.googleapis.com cloudfunctions.googleapis.com \
  run.googleapis.com cloudbuild.googleapis.com eventarc.googleapis.com artifactregistry.googleapis.com

echo "=== 2. Pub/Sub 主題（預算通知會送到這裡）==="
gcloud pubsub topics describe "$TOPIC" >/dev/null 2>&1 || gcloud pubsub topics create "$TOPIC"

echo "=== 3. 函式專用的服務帳戶：只給「專案帳單管理員」，能把專案的計費解除連結 ==="
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "$SA_NAME" --display-name="預算超支自動停用計費"
gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$SA" \
  --role=roles/billing.projectManager --condition=None >/dev/null

echo "=== 4. 部署函式 ==="
gcloud functions deploy stop-billing --gen2 --region="$REGION" --runtime=python312 \
  --source=. --entry-point=stop_billing --trigger-topic="$TOPIC" \
  --service-account="$SA" --trigger-service-account="$SA" \
  --set-env-vars="TARGET_PROJECT_ID=$PROJECT_ID,DRY_RUN=$DRY_RUN" \
  --max-instances=1 --memory=256Mi --quiet
gcloud functions add-invoker-policy-binding stop-billing --region="$REGION" \
  --member="serviceAccount:$SA" >/dev/null

echo "=== 完成 ==="
echo "下一步：主控台 → 帳單 → 預算與快訊 → 編輯預算 → 管理通知 → 連結 Pub/Sub 主題「$TOPIC」"
