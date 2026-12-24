# ELK：分析蜜罐 log

Elasticsearch、Logstash、Kibana 8.19.14，用 Docker Compose 一次啟動。以下以「Windows 上跑 VirtualBox 的 Ubuntu 虛擬機」為例，其他 Linux 主機也一樣適用。
驗收標準：**自己作弊一次，在 Kibana 看得到。**

> **網址對照**：Kibana `http://127.0.0.1:5601`、SSH `<使用者>@127.0.0.1 -P 22` 都是 Windows 經 VirtualBox 連接埠轉送進虛擬機（`<使用者>` 換成你在虛擬機裡的帳號）。
> 本機開發版遊戲是 `http://127.0.0.1:5000/`；雲端正式版是 `http://<主機外部IP>/`，log 由虛擬機每 15 分鐘自動拉回（見 `deploy/README.md`）。

```
elk/
├── docker-compose.yml        # 三個元件＋兩個一次性的設定程式
├── .env.example              # 複製成 .env，填密碼（.env 不進 Git）
├── logstash/pipeline/honeypot.conf   # 讀 input/*.ndjson → 加地理位置 → 寫進 ES
├── setup/                    # 自動設定 kibana_system 密碼、索引範本、資料檢視
│   └── visitors/             # 訪客分類：Transform、貼標籤 pipeline、訪客索引（見第 6 節）
├── input/                    # 把遊戲的 log 檔複製到這裡（*.ndjson 不進 Git）
├── kibana/                   # 匯出的儀表板放這裡（dashboard.ndjson），重建時自動匯入
└── tools/
    ├── simulate.py           # 產生測試用 log（假的公開 IP，labels.env = test）
    └── visitors.py           # 不開 ELK 也能列出訪客分類表（可存 CSV）
```

## 1. 把 elk 資料夾放進虛擬機（第一次）

虛擬機要先能用 SSH（連接埠轉送已設 22）：

```bash
# 虛擬機裡
sudo apt install -y openssh-server
```

```powershell
# Windows PowerShell，在 kitchen_honeypot 資料夾
scp -P 22 -r .\elk <使用者>@127.0.0.1:~/
```

之後 `elk/` 有更新時，重新執行同一行即可（會覆蓋同名檔案，不會動到虛擬機裡的 `.env` 和 log）。

## 2. 設定密碼並啟動

```bash
# 虛擬機裡
cd ~/elk
cp .env.example .env
nano .env            # 改三個密碼／金鑰：只用英文字母和數字
docker compose up -d
docker compose ps    # 等 elasticsearch、kibana 顯示 healthy（第一次要下載映像檔，約 5–10 分鐘）
```

`setup`、`kibana-init` 跑完會顯示 `Exited (0)`，這是正常的（每次啟動執行一次就結束）。
有問題時看紀錄：`docker compose logs setup`、`docker compose logs logstash`。

打開 Windows 瀏覽器：<http://127.0.0.1:5601> ，帳號 `elastic`，密碼是 `.env` 的 `ELASTIC_PASSWORD`。

## 3. 匯入 log

**測試資料**（看地圖用，本機 IP 沒有地理位置）：

```powershell
# Windows，在 kitchen_honeypot 資料夾
.\.venv\Scripts\python elk\tools\simulate.py
scp -P 22 .\elk\input\events-test-*.ndjson <使用者>@127.0.0.1:~/elk/input/
```

**遊戲真正的 log**：

```powershell
scp -P 22 .\logs\*.ndjson <使用者>@127.0.0.1:~/elk/input/
```

如果 PowerShell 的 `*` 沒展開，改成複製整個資料夾再在虛擬機裡搬：
`scp -P 22 -r .\logs <使用者>@127.0.0.1:~/logs-copy`，然後虛擬機執行 `cp ~/logs-copy/*.ndjson ~/elk/input/`。

Logstash 會自動讀新檔，也會接著讀變長的檔。同一筆重複複製只會覆蓋（用 `event.id` 當文件 ID），不會變兩筆。

確認有進去：Kibana 左上選單 → **Discover**，資料檢視選「廚房蜜罐」，時間範圍選「Last 7 days」。

## 4. 做四張圖（第一次手動，做完匯出）

左上選單 → **Dashboards** → **Create dashboard**，每張圖按 **Create visualization**（Lens），資料檢視選「廚房蜜罐」。

| # | 圖 | 怎麼做 |
|---|---|---|
| 1 | 事件分類隨時間 | 圖表類型 **Bar vertical stacked**；橫軸 `@timestamp`；縱軸 **Count**；**Breakdown** 選 `honeypot.category` |
| 2 | 來源地圖 | Dashboard 上方 **Add panel → Maps**；**Add layer → Documents**，資料檢視「廚房蜜罐」，位置欄位 `source.geo.location`；**Layer style** 的顏色選 **By value** → `honeypot.category`；**Tooltip** 加 `source.ip`、`source.geo.country_name`、`honeypot.rules` |
| 3 | 最常命中的規則與路徑 | 圖表類型 **Bar horizontal**；縱軸 **Top values** `honeypot.rules`（10 筆）；橫軸 **Count**。再做一張 **Table**：列 **Top values** `url.path`，指標 **Count**，上方查詢列輸入 `NOT honeypot.category : "normal"` |
| 4 | 假登入帳密排行 | 圖表類型 **Table**；列 **Top values** `login.username`（10 筆）和 `login.password`（10 筆）；指標 **Count**；查詢列輸入 `honeypot.rules : "login_attempt"` |

存檔名稱「廚房蜜罐」。

**匯出**（之後重建 ELK 會自動匯入）：左上選單 → **Stack Management → Saved objects**，勾選「廚房蜜罐」儀表板 → **Export**（勾 *Include related objects*），
把下載的檔案改名成 `dashboard.ndjson`，放到 repo 的 `elk/kibana/`，commit。

> **儀表板的保存規則**
> - `kibana-init` 每次 `docker compose up`（包括虛擬機重開機）都會執行，但只補 Kibana 裡**沒有**的物件，不會覆蓋你在 Kibana 改過的儀表板。
> - 改完儀表板一定要按 **Save**，並重新匯出放進 repo；`docker compose down -v` 或換虛擬機時，只有 repo 裡的版本會留下來。
> - 要讓 Kibana 回到 repo 的版本（例如別人更新了儀表板）：`docker compose run --rm -e FORCE_DASHBOARD=1 kibana-init`。

## 5. 驗收：自己作弊一次

1. Windows 啟動遊戲（`.\.venv\Scripts\python app.py`），瀏覽器開 <http://127.0.0.1:5000/>。
2. 按 F12 開 Console（Chrome 第一次貼上會要求先輸入 `allow pasting`），貼上這行送一張假訂單：

   ```js
   fetch("/api/order/submit", {method: "POST", headers: {"Content-Type": "application/json"},
     body: JSON.stringify({game_id: "x", order_id: "y", steps: [], cook_time: 0, tips: 999999})})
   ```

   出現 `404 (NOT FOUND)` 是**正常的**：後端找不到這一局，記成作弊 `unknown_order`。
3. 開 <http://127.0.0.1:5000/.env>（掃描，畫面 404 也是正常的）。
4. 開 <http://127.0.0.1:5000/staff/login>，帳號密碼**隨便填**按登入。這是誘餌頁，沒有正確密碼，
   一律顯示「帳號或密碼錯誤」，看到這句就代表記錄成功。
5. 把今天的 log 複製到虛擬機：`scp -P 22 .\logs\events-今天日期.ndjson <使用者>@127.0.0.1:~/elk/input/`
   （檔名日期是 UTC，台灣早上 8 點前要用前一天的日期）。
6. Kibana → Discover，時間選 **Today**，查詢 `source.ip : "127.0.0.1" and not honeypot.category : "normal"`，應該看到：

   | 做的事 | category | rules |
   |---|---|---|
   | Console 送假訂單 | cheat | unknown_order |
   | 開 /.env | scan | sensitive_path |
   | 假登入 | attack | login_attempt（帳密在 `login.username`、`login.password`） |

## 6. 訪客分類：分辨正常玩家和搞破壞的人

單一請求的分類（normal／scan／cheat／attack）回答「這個請求有沒有問題」；
**訪客分類**回答「這個人整體來說是誰」。一個訪客＝一個環境（`labels.env`）裡的一個來源 IP。

**資料流程**

```
honeypot-*（每個請求一筆）──Transform 每分鐘更新──▶ kitchen-visitors（每個訪客一筆）
                                                    └─ ingest pipeline 依規則貼標籤 visitor.label_zh
```

- 每筆 log 多了 `honeypot.client_type`（用戶端類型）和 `honeypot.client_tool`（認得的工具名稱），由 `detectors.classify_client` 依 User-Agent 判斷：
  `browser` 瀏覽器、`crawler` 搜尋引擎爬蟲、`script` 程式腳本（python-requests、curl…）、`scanner` 攻擊工具（sqlmap、zgrab、Hydra…）、`unknown` 空白或不明。
- Logstash 會加 `event.ingested`（進 ES 的時間）。ELK 主機每 15 分鐘才拉一次 log，Transform 用這個時間判斷新資料，才不會漏掉晚到的紀錄。

**標籤規則**（由上往下，先符合的為準）

| 標籤 | 條件 |
|---|---|
| 攻擊者 attacker | 有任何 attack 事件（注入、假登入） |
| 作弊玩家 cheater | 有任何 cheat 事件 |
| 掃描探測者 prober | 有任何 scan 事件（/.env、/admin…） |
| 自動化程式 bot | 用過程式腳本、攻擊工具或不明的 User-Agent（用程式照規矩玩也算） |
| 搜尋引擎爬蟲 crawler | 用過爬蟲的 User-Agent |
| 正常玩家 player | 用瀏覽器，開始過遊戲 |
| 一般瀏覽 visitor | 用瀏覽器，只看了頁面 |

規則寫在兩個地方，**改規則兩邊都要改**：`elk/setup/visitors/label-pipeline.json`（Elasticsearch 用的 Painless）、
`elk/tools/visitors.py` 的 `classify_visitor`（參考實作，有測試 `tests/test_visitors.py`，會檢查兩邊的標籤和順序一致）。

**不開 ELK 也能看**：`.\.venv\Scripts\python elk\tools\visitors.py logs\*.ndjson`（加 `--csv visitors.csv` 可存成 Excel 能開的檔）。

**更新已經在跑的 ELK**

```powershell
# Windows：把新的 elk 資料夾複製到虛擬機
scp -P 22 -r .\elk <使用者>@127.0.0.1:~/
```

```bash
# 虛擬機
cd ~/elk
docker compose restart logstash        # 讀新的 pipeline（加 event.ingested）
docker compose run --rm setup          # 補舊資料、建立訪客索引、pipeline、Transform
docker compose run --rm kibana-init    # 建立「廚房蜜罐訪客」資料檢視
```

`setup` 最後會顯示 Transform 狀態（`"state":"started"`、`"health":{"status":"green"`）和訪客筆數，筆數大於 0 就成功了。
每次執行都會把訪客索引砍掉重算（資料是從 log 算出來的，不會遺失）。
舊的 log 沒有 `client_type`，Elasticsearch 裡會當成未知；`visitors.py` 則會從 User-Agent 補判斷。

**加到儀表板的圖**（資料檢視選「廚房蜜罐訪客」）

> 時間欄位是 `last_seen`（訪客最後出現的時間）。右上角時間範圍請選 **Last 7 days** 或更長，
> 選 Last 15 minutes 只會看到最近 15 分鐘還在連線的人。

**① 訪客組成（Pie）**：Slice by → **Top values** `visitor.label_zh`（數量改 10，七種標籤才會全部顯示）；Metric → **Count**。

**② 訪客清單（Table）**：
- **Rows**（每列一個訪客，依序加三個欄位）：
  1. `ip`：Top values，Number of values 改 **50**；Rank by 選 **Custom** → **Sum** of `requests`（請求最多的排前面）
  2. `visitor.label_zh`：Top values，數量 10
  3. `geo.country_name`：Top values，數量 10
  - 三個欄位的進階設定都把「Group other values as Other」**關掉**，不然會出現 Other 列
- **Metrics**（不是 Split metrics by）：把 `requests`、`games`、`cheat`、`attack`、`scan`、`logins` 拖進來，每個的函數都選 **Sum**；
  再拖 `last_seen`，函數選 **Maximum**。
- 想先看危險的訪客：在表格上點 `attack` 欄位的標題排序，或查詢列輸入 `visitor.label : ("attacker" or "cheater" or "prober")`。

**③ 訪客地圖（Maps，選做）**：Add layer → Documents → 資料檢視「廚房蜜罐訪客」→ 位置欄位 `geo.location`；
Layer style 的顏色 By value → `visitor.label_zh`；Tooltip 加 `ip`、`visitor.label_zh`、`requests`。

**④ 用戶端類型隨時間**：資料檢視「廚房蜜罐」；**Bar vertical stacked**；橫軸 `@timestamp`；**縱軸 Count**（Records）；
Breakdown `honeypot.client_type`（Top values 數量 5）。更新前的舊 log 沒有這個欄位，會顯示成缺值或 Other。

只看雲端正式資料：查詢列加 `env : "prod"`（訪客資料檢視）或 `labels.env : "prod"`（log 資料檢視）。
排除自己：加 `not ip : "你的IP"`（訪客）或 `not source.ip : "你的IP"`（log）。IP 會變的話，可以存成 Kibana 的篩選條件，換 IP 時改一次就好。

做完記得再匯出一次 `elk/kibana/dashboard.ndjson`。

## 查詢時排除測試資料

| 想排除 | 查詢列輸入 |
|---|---|
| simulate.py 產生的測試資料 | `NOT labels.env : "test"` |
| 自己在本機玩的紀錄 | `NOT source.ip : "127.0.0.1"` |

## 常用指令

| 做什麼 | 指令（在 `~/elk`） |
|---|---|
| 啟動／停止 | `docker compose up -d`／`docker compose stop` |
| 看狀態 | `docker compose ps` |
| 看某個元件的紀錄 | `docker compose logs -f logstash` |
| 改了 `logstash/pipeline/` | 會自動重新載入，不用重啟 |
| 全部清掉重來（資料也會刪） | `docker compose down -v` |
