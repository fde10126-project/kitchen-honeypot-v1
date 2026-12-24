# 部署到雲端（GCP，只放行指定的 IP）

> **網址**：雲端正式版是 `http://<主機外部IP>/`（主控台 → VM 執行個體 → 外部 IP），只有防火牆放行的 IP 打得開。
> 本機開發版才是 `http://127.0.0.1:5000/`；文件裡的 `<使用者>@127.0.0.1 -P 22` 是 VirtualBox 轉送到 ELK 虛擬機，不是雲端（`<使用者>` 換成你在虛擬機裡的帳號）。

完成標準：**重開機會自動恢復，ELK 主機收得到 log。**

```
你的電腦（浮動 IP）──HTTP:80──▶ GCP 主機：Caddy :80 ──▶ Gunicorn 127.0.0.1:8000（kitchen 帳號）
                                                            └─ /var/log/kitchen/*.ndjson
ELK 主機（虛擬機）──每 15 分鐘 rsync（唯讀金鑰）──────────────────┘ → ~/elk/input/ → Logstash
```

| 檔案 | 用途 |
|---|---|
| `setup-server.sh` | 雲端主機初始化，之後更新程式也跑這支 |
| `gunicorn.conf.py`、`kitchen.service` | 遊戲本體：1 個 worker、8 執行緒，沒有 sudo 的 `kitchen` 帳號，開機自動啟動 |
| `Caddyfile` | 對外的 :80，轉給 Gunicorn（不公開、沒有網域，維持 HTTP） |
| `cleanup-logs.sh`、`kitchen-cleanup.*` | 每天刪超過 14 天的 log，總量超過 3 GB 從最舊的刪 |
| `add-logpull-key.sh` | 登記 ELK 主機拉 log 用的金鑰（只能唯讀讀 log 資料夾） |
| `pull-logs.sh` | 放在 ELK 主機，定時拉 log |

---

## 0. 開始前先確認（GCP Free Tier；額度會變，請以官方說明為準）

| 項目 | 免費額度 | 這份部署 |
|---|---|---|
| 主機 | 每月 1 台 e2-micro（依時數計算），限 us-west1、us-central1、us-east1 | 1 台 e2-micro、us-west1 ✅ |
| 硬碟 | 30 GB 標準永久磁碟 | 30 GB pd-standard ✅（已用滿：不要再加硬碟或做快照） |
| 對外流量 | 每月 1 GB（送往中國、澳洲另計） | 網頁＋拉 log（已壓縮）✅ 只放行少數 IP 時很夠 |
| 對外 IPv4 | 官方說明沒列 | ⚠️ 建好隔天看「帳單 → 報表（依 SKU）」有沒有收費（作者實測未收費，但規則可能改變） |

- **帳單 → 總覽**看帳戶類型：如果是 *Free trial account*（試用期間不會收費，可以直接部署），
  **試用期結束前要按 Activate 升級成付費帳戶**，否則主機會被停掉、30 天後刪除。升級後 Free Tier 繼續有效。
- 設預算警報（例如 1 美元，50／90／100／150%）。預算只寄信；如果帳單畫面有「支出上限」可以設，超過會暫停服務。

## 1. 建立主機（Cloud Shell）

GCP 主控台右上角的 **>_** 圖示打開 Cloud Shell，貼上：

```bash
gcloud services enable compute.googleapis.com
gcloud compute instances create kitchen \
  --zone=us-west1-b --machine-type=e2-micro \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --tags=kitchen --no-service-account --no-scopes
```

- 地區選 us-west1（奧勒岡），是三個免費地區裡離台灣最近的。
- `--no-service-account`：主機上不放任何能操作你 GCP 帳號的憑證，主機被打穿也碰不到你的帳號。
- 建好會顯示 `EXTERNAL_IP`，記下來。這個 IP 在主機「停止再啟動」後可能會變（重開機不會）。

## 2. 防火牆：只放自己的 IP

先查你現在的對外 IP：Windows 瀏覽器搜尋「what is my ip」，記下 IPv4（例如 `1.2.3.4`）。

```bash
# 刪掉預設「全世界都能連 SSH／遠端桌面」的規則
gcloud compute firewall-rules delete default-allow-ssh default-allow-rdp --quiet

# 你的 IP 可以連 22（SSH）和 80（網頁）；把 1.2.3.4 換成你的 IP
gcloud compute firewall-rules create kitchen-allow-home --network=default \
  --direction=INGRESS --action=ALLOW --rules=tcp:22,tcp:80 \
  --source-ranges=1.2.3.4/32 --target-tags=kitchen

# 讓主控台的「SSH」按鈕（瀏覽器 SSH）能用；這是 Google 自己的網段，不受你的 IP 影響
gcloud compute firewall-rules create kitchen-allow-iap-ssh --network=default \
  --direction=INGRESS --action=ALLOW --rules=tcp:22 \
  --source-ranges=35.235.240.0/20 --target-tags=kitchen
```

**之後 IP 變了或換地方**（網頁打不開、拉 log 失敗）：

1. 查目前的 **IPv4**（瀏覽器開 whatismyip 之類的網站）。`curl.exe ifconfig.me` 可能顯示 IPv6（`2401:...` 這種），不要用；主機只有 IPv4。
2. 主控台 → VPC 網路 → 防火牆 → `kitchen-allow-home` → 編輯 →「來源 IPv4 範圍」加上或換掉 `新IP/32` → 儲存。
   在多個地點使用（例如家裡和辦公室），就把每個地點的 IP 都留著。
3. 或在 Cloud Shell 用一行指令（**會整份取代**，所有要放行的 IP 都要寫）：

```bash
gcloud compute firewall-rules update kitchen-allow-home --source-ranges=第一個IP/32,第二個IP/32
```

**開放給同一個 Wi-Fi 的多人測試**（例如同一間辦公室或教室）：同一個 Wi-Fi 的所有裝置對外共用**同一個公開 IP**，
所以不用開放整個網段，只要把那個 Wi-Fi 的公開 IPv4（任一台連上該 Wi-Fi 的手機或電腦開 whatismyip 查）加成 `/32` 就好。
有幾個 Wi-Fi 就加幾個。少數學校或企業網路會輪流用好幾個公開 IP：有人打不開時，請他查自己的 IP 再補上。
測完把不需要的 IP 刪掉。注意：同一個 IP 的人在 ELK 訪客分類裡會合併成同一位訪客。

## 3. 部署程式（瀏覽器 SSH）

主控台 → Compute Engine → VM 執行個體 → kitchen 那一列按 **SSH**，會開一個瀏覽器終端機。

**3-1. 取得程式**

公開 repo 直接 clone 即可：

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/<你的帳號>/<repo名稱>.git ~/kitchen_honeypot
```

如果你 fork 之後改成私有 repo，改用唯讀部署金鑰：

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N "" -C kitchen-deploy
cat ~/.ssh/github_deploy.pub
```

把印出來的整行複製到 GitHub：repo → **Settings → Deploy keys → Add deploy key**，**不要**勾 *Allow write access*。
（repo 在 GitHub 組織底下時，組織設定的 Deploy keys 要設成 Enabled，否則會出現 `Repository not found`。）

```bash
sudo apt-get update && sudo apt-get install -y git
GIT_SSH_COMMAND="ssh -i ~/.ssh/github_deploy -o IdentitiesOnly=yes" \
  git clone git@github.com:<你的帳號>/<repo名稱>.git ~/kitchen_honeypot
git -C ~/kitchen_honeypot config core.sshCommand "ssh -i ~/.ssh/github_deploy -o IdentitiesOnly=yes"
```

**3-2. 安裝**

```bash
cd ~/kitchen_honeypot && sudo bash deploy/setup-server.sh
```

最後會顯示「首頁 HTTP 200，正常」和網址。

## 4. 驗收一：網頁與 log

1. Windows 瀏覽器開 `http://主機外部IP/`，玩一局、開一次 `/.env`。
2. 主機上看 log（log 只有 kitchen 和拉 log 的帳號讀得到，所以要 sudo）：

   ```bash
   sudo tail -n 3 /var/log/kitchen/events-$(date -u +%F).ndjson
   ```

   `source.ip` 應該是你的對外 IP（不是 127.0.0.1），`labels.env` 是 `prod`。
3. 用手機行動網路（不是剛才放行的網路）開同一個網址，應該**連不上**。

## 5. 驗收二：重開機自動恢復

```bash
sudo reboot
```

等 1～2 分鐘，Windows 重新整理網頁，能玩就代表 Caddy 和遊戲都自動起來了。
（瀏覽器 SSH 會斷線，重開後再按一次 SSH 即可。）

## 6. 驗收三：ELK 主機收得到 log

**6-1. ELK 主機**產生拉 log 專用的金鑰：

```bash
sudo apt-get install -y rsync
ssh-keygen -t ed25519 -f ~/.ssh/kitchen_logpull -N "" -C kitchen-logpull
cat ~/.ssh/kitchen_logpull.pub
```

**6-2. 雲端主機**（瀏覽器 SSH）登記這把公鑰，雙引號裡貼上整行：

```bash
cd ~/kitchen_honeypot && sudo bash deploy/add-logpull-key.sh "ssh-ed25519 AAAA...整行... kitchen-logpull"
```

**6-3. 把拉 log 腳本放進 ELK 虛擬機**（Windows PowerShell，在 kitchen_honeypot 資料夾）：

```powershell
scp -P 22 .\deploy\pull-logs.sh <使用者>@127.0.0.1:~/
```

**6-4. ELK 虛擬機**手動跑一次，再設定每 15 分鐘自動跑：

```bash
chmod +x ~/pull-logs.sh
~/pull-logs.sh 主機外部IP          # 第一次會記住主機的指紋，看到「拉取完成」就成功
crontab -e                        # 第一次會問用哪個編輯器，可以選 vim
```

在最後加一行（IP 換成主機外部 IP）：

```
*/15 * * * * $HOME/pull-logs.sh 主機外部IP >> $HOME/pull-logs.log 2>&1
```

**6-5.** Kibana → Discover，查詢 `labels.env : "prod"`，看得到剛剛在雲端玩的紀錄就完成了。

## 更新程式

Windows 改完 push 到 GitHub 後，雲端主機執行：

```bash
cd ~/kitchen_honeypot && git pull && sudo bash deploy/setup-server.sh
```

## 常用指令（雲端主機）

| 做什麼 | 指令 |
|---|---|
| 遊戲狀態／重啟 | `sudo systemctl status kitchen`／`sudo systemctl restart kitchen` |
| 遊戲錯誤訊息 | `journalctl -u kitchen -n 50` |
| Caddy 狀態 | `sudo systemctl status caddy` |
| 即時看 log | `sudo tail -f /var/log/kitchen/events-$(date -u +%F).ndjson` |
| 硬碟用量 | `df -h /`、`sudo du -sh /var/log/kitchen` |

## 安全重點

- 遊戲用沒有 sudo、不能登入的 `kitchen` 帳號跑；systemd 限制它只能寫 `/var/lib/kitchen` 和 `/var/log/kitchen`。
- 拉 log 的金鑰只能 rsync 唯讀讀 `/var/log/kitchen`：不能開 shell、不能寫入、不能跳出資料夾。
- 雲端主機上**沒有**任何能連回 ELK 主機的金鑰或密碼，是 ELK 主機主動去拉。
- `SECRET_KEY` 自動產生在 `/etc/kitchen/kitchen.env`（root:kitchen 640），不進 Git。
- Caddy 會覆蓋外面送來的 `X-Forwarded-For`，log 的 `source.ip` 不會被偽造；原始標頭仍完整記在 log 裡。
- Ubuntu 預設會自動安裝安全性更新。

## 對外公開（選用）

預設只放行指定的 IP。要讓所有人都能玩時，至少要做到下面幾步，並先看 `docs/security.md` 的「公開前待辦」：

1. 網域 DNS 的 A 紀錄指到主機外部 IP（建議改成保留的靜態 IP，費用另外確認）。
2. `Caddyfile` 換成檔案裡註解的那段（自動 HTTPS＋共用密碼；完全公開時再拿掉共用密碼）。
3. `/etc/kitchen/kitchen.env` 設 `COOKIE_SECURE=1`。
4. 防火牆開放 80、443 給所有人，22 維持只放自己。

## 看玩家留言

遊戲開始前、結束後都可以留言，存在雲端主機的資料庫裡（只有管理者看得到）：

```bash
cd ~/kitchen_honeypot
sudo bash deploy/show-feedback.sh                        # 直接列出最新 200 則
sudo bash deploy/show-feedback.sh --csv /tmp/feedback.csv  # 存成 CSV（Excel 可開）
```

CSV 可以在瀏覽器 SSH 視窗右上角的「下載檔案」輸入 `/tmp/feedback.csv` 帶回電腦。
留言的請求也會進 log，所以在 Kibana Discover 搜尋 `url.path : "/api/feedback"` 一樣看得到（內容在 `http.request.body.content`）。

## 防護：fail2ban、資料庫清理、監控

`setup-server.sh` 會自動安裝與設定（完整規劃見 `docs/security.md`）：

- **fail2ban**：10 分鐘內被速率限制擋 30 次以上的 IP 封 1 小時；SSH 暴力猜測也會封。攻擊、作弊不封（蜜罐要紀錄）。
  ```bash
  sudo fail2ban-client status kitchen-flood              # 目前封了誰
  sudo fail2ban-client set kitchen-flood unbanip 1.2.3.4  # 解封
  ```
  要確保自己絕對不會被封，新增 `/etc/fail2ban/jail.d/kitchen-ignore.local`（這個檔案不進 Git）：
  ```ini
  [DEFAULT]
  ignoreip = 127.0.0.1/8 ::1 35.235.240.0/20 你的IP/32
  ```
  再 `sudo systemctl restart fail2ban`。
- **資料庫清理**：每天和 log 清理一起執行，刪掉 14 天前對局的明細（上榜的分數保留）。手動執行：
  `sudo runuser -u kitchen -- /opt/kitchen_honeypot/.venv/bin/python /opt/kitchen_honeypot/maintenance.py /var/lib/kitchen/game.db`
- **開局上限**：每個 IP 每小時最多 120 局（`config.GAME_STARTS_PER_IP_HOUR`）。
- **自動安全更新**：unattended-upgrades。

**監控警報（在 GCP 主控台設定一次，免費額度內）**

1. 主控台搜尋「Monitoring」→ 快訊（Alerting）→ 編輯通知管道 → 新增 Email。
2. 建立快訊政策：指標選 **VM Instance → CPU utilization**，條件「高於 80%」、持續 5 分鐘，通知選剛才的 Email。
3. 再建一個：指標選 **VM Instance → Uptime**，條件選「指標不存在（Metric absence）」10 分鐘（主機指標本來就會延遲幾分鐘，5 分鐘偶爾誤報）→ 主機停止或當機時通知。
4. 預算警報已經有（1 美元）。注意預算警報只會寄信，**不會**自動停止扣款。

## 預算超支自動停用計費（最後一道保險）

預算警報只會寄信、**不會停止扣款**。這裡加一道保險：花費超過預算時，自動把專案的計費帳戶解除連結，
所有付費資源停止（**遊戲主機會被關掉**）。程式在 `deploy/billing-kill-switch/`。

1. **另外建一個「停用計費保險」預算**（保留原本 1 美元的寄信警報）：主控台 → 帳單 → 預算與快訊 → 建立預算。
   - 範圍：這個專案；金額例如 5 美元（依自己能接受的上限調整）。
   - 「抵免額」把「促銷和其他」**取消勾選**：試用金或抵免額支付的部分也算進花費，才會提早觸發。
2. **在 Cloud Shell 部署**：Cloud Shell 右上角 ⋮ → 上傳，把 `main.py`、`requirements.txt`、`setup.sh` 三個檔案上傳到同一個資料夾，然後：
   ```bash
   bash setup.sh          # 先用模擬模式部署
   ```
3. **預算連到 Pub/Sub**：編輯第 1 步的預算 → 管理通知 → 勾選「將 Pub/Sub 主題連結至這項預算」→ 選 `billing-kill-switch` → 儲存。
4. **測試（模擬模式不會真的停用）**：主控台 → Pub/Sub → 主題 `billing-kill-switch` → 訊息 → 發布訊息，內容：
   ```json
   {"costAmount": 200, "budgetAmount": 150}
   ```
   到 Cloud Run functions → `stop-billing` → 記錄，看到「（模擬）花費 200 超過預算 150」就代表整條串起來了。
5. **改成正式模式**：`bash setup.sh live`。

恢復：主控台 → 帳單 → 帳戶管理 → 把專案重新連結到帳單帳戶 → 啟動主機。
費用：函式、Pub/Sub、建置都在免費額度內（預算每天只發幾次通知）。
