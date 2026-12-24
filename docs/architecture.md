# 廚房蜜罐：技術設計說明

給想了解、修改或接手這個專案的人看。先講全貌，再依「一個請求從進來到變成儀表板上的一個點」的順序說明，最後是安全設計與取捨。

## 1. 設計目標

| 目標 | 怎麼做到 |
|---|---|
| 正常玩家玩得下去，壞人自己露出馬腳 | 遊戲本身是真的；誘餌藏在玩家碰不到、但作弊者和掃描器一定會碰的地方 |
| 偵測結果可信 | **後端說了算**：分數、庫存、熟度、時間都在後端計算，前端送來的數值只當「宣稱值」拿來比對 |
| 不打草驚蛇 | 偵測到作弊或攻擊**照樣回傳成功**，對方不知道被發現，會繼續留下更多紀錄 |
| 原始資料不遺失 | 規則只負責「貼標籤」，請求原文（標頭、body、User-Agent）都保留在 log，之後可以重新分析 |
| 一個人維護得來、別人接得手 | 元件少（Flask＋SQLite＋檔案 log）、設定集中在 `config.py`、有測試、設定檔都進 Git |
| 零成本 | GCP Always Free e2-micro；ELK 跑在自己電腦的虛擬機 |

## 2. 系統架構

```mermaid
flowchart LR
  subgraph 雲端 GCP e2-micro
    C[Caddy :80] --> G[Gunicorn 1 worker × 8 執行緒<br/>Flask 應用]
    G --> DB[(SQLite)]
    G --> L[/events-日期.ndjson/]
  end
  U[瀏覽器 / 腳本 / 掃描器] -->|防火牆只放行指定 IP| C
  subgraph ELK 主機 Docker Compose
    P[pull-logs.sh<br/>cron 每 15 分鐘] --> I[/input/]
    I --> LS[Logstash<br/>geoip・去重・event.ingested]
    LS --> ES[(Elasticsearch<br/>honeypot-YYYY.MM.dd)]
    ES --> T[Transform kitchen-visitors<br/>依 環境＋IP 彙整]
    T --> PL[Ingest pipeline<br/>貼訪客標籤・IP 查國家]
    PL --> VI[(kitchen-visitors)]
    ES --> K[Kibana]
    VI --> K
  end
  P -.rsync 唯讀金鑰.-> L
```

| 元件 | 選擇 | 理由 |
|---|---|---|
| 後端 | Python 3.12＋Flask | 輕量，before/after_request 掛鉤很適合做「每個請求都檢查、都記錄」 |
| 前端 | 純 HTML/CSS/JS、Canvas 2D、SVG | 不需要建置工具；圖像程式繪製，沒有素材授權問題 |
| 資料庫 | SQLite | 單一檔案、免安裝；遊戲狀態量很小 |
| 應用伺服器 | Gunicorn，1 worker、8 執行緒 | 速率限制和遊戲鎖放在同一個行程的記憶體，不需要 Redis |
| 反向代理 | Caddy | 設定短；會覆蓋外部送來的 `X-Forwarded-For`，來源 IP 無法偽造 |
| Log 格式 | NDJSON，欄位名稱仿 ECS（`source.ip`、`http.request.*`、`url.path`…） | 一行一筆好處理，匯進 Elasticsearch 幾乎不用轉換 |
| 分析 | ELK 8.19.14（Docker Compose） | 一個指令啟動，設定全進 Git |

## 3. 一個請求的旅程（`app.py`）

```mermaid
sequenceDiagram
  participant U as 用戶端
  participant B as before_request
  participant R as 路由（遊戲 API / 誘餌）
  participant A as after_request
  U->>B: HTTP 請求
  B->>B: 發 session id、檢查敏感路徑<br/>大小上限 16 KB、注入特徵、速率限制（每人 240、每 IP 2400 次/分）
  B->>R: 規則清單 g.rules 一路往下傳
  R->>R: 遊戲邏輯判定（作弊規則也加進 g.rules）
  R->>A: 回應（被偵測到也回成功）
  A->>A: 依規則決定類別 normal／scan／cheat／attack<br/>寫一行 NDJSON；加 CSP 等安全標頭
  A->>U: 回應
```

重點：

- **所有請求都會被記錄**，包括 404、413、429；寫 log 失敗不會讓網站掛掉。
- 一個請求可以命中多條規則，類別取最嚴重的（attack > cheat > scan > normal）。
- 欄位都有長度上限（單欄 512 字、body 4 KB、標頭 40 個），防止被灌爆。

## 4. 偵測規則

### 請求層（`detectors.py`，任何網址都會檢查）

| 規則 | 類別 | 觸發條件 |
|---|---|---|
| `sensitive_path` | scan | 存取 `/.env`、`/.git`、`/wp-admin`、`/phpmyadmin` 等掃描器常試的路徑 |
| `injection_pattern` | attack | 網址、查詢字串、body、User-Agent、Referer 出現 SQL 注入、XSS、指令注入、路徑穿越特徵（會先做 URL 解碼等變形再比對），類型記在 `honeypot.injection_types` |
| `login_attempt` | attack | 對假員工登入頁 `/staff/login` 送出帳密（一律失敗，帳密記在 log） |

另外記錄 `rate_limited`（同一位玩家每分鐘超過 240 次，或同一個 IP 超過 2400 次：同一個 Wi-Fi 的人共用對外 IP）、`oversize_request`（超過 16 KB）。

### 遊戲層（`game.py`，後端重算後比對）

| 規則 | 意思 | 例子 |
|---|---|---|
| `unknown_order` | 對不存在的訂單或炸物批次操作 | 偽造 order_id |
| `replay` | 同一張單送兩次、同一批起鍋兩次 | 重送封包刷金幣 |
| `undercooked` | 沒經過正常的「提早起鍋」操作卻提早起鍋 | 改前端計時器 |
| `no_stock` | 送出的餐點用到保溫區沒有的熟食 | 跳過煎炸直接出餐 |
| `too_fast` | 組裝速度低於人類極限（整張單的總步驟數 × 0.2 秒） | 腳本自動送單 |
| `abnormal_value` | 小費、製作時間等數值超出合理範圍或型別錯誤 | 改 tips 為 999999 |
| `expired_game` | 遊戲時間結束後還在做影響分數的動作 | 延長遊戲 |
| `score_mismatch` | 結算時宣稱的分數和後端算的不同 | 直接改分數 |

### 一張訂單多個餐點（第3關起）

- 訂單在後端存成餐點清單（`orders.items`）與每樣的價格（`orders.prices`，套餐的配餐較便宜）；套餐＝主餐（漢堡或雞塊）＋薯條、或漢堡＋雞塊，困難關卡一單最多 5 樣。
- 前端把做好的餐點放上出餐盤，湊齊後 `order/submit` 一次送出 `items`（每樣一串步驟）；舊版只送 `steps` 也相容。
- 後端逐樣比對（順序不限）：先配完全一樣的，剩下依相似度給部分金幣；任何一樣用到不合格品就算客人抗議。
- 排隊客人（`queue` 表）、兩段進單間隔、大批顧客、連續完成獎勵、結算倍率全部由後端計算，前端只顯示。

### 誘餌

| 誘餌 | 吸引誰 |
|---|---|
| 結算 API（分數、小費、製作時間由前端送出） | 想改分數的玩家 |
| 排行榜店名（最多 200 字，前端一律 `textContent` 顯示） | 想塞 XSS 的人 |
| 假員工登入頁＋`robots.txt` 寫 `Disallow: /staff/` | 掃描器和撞帳密的人 |
| 留言區（開始與結束畫面，`/api/feedback`） | 收集測試回饋；有人塞注入字串一樣會被偵測（內容原樣保存，只給開發者看） |

被標記作弊或攻擊的局，排行榜上**只有自己看得到**，其他人看不到，也不會被提醒。

### 避免誤判正常玩家

蜜罐最怕把正常玩家當壞人。做法：

- 時間判定都留網路延遲的寬限（`config.LATENCY`、`GAME_GRACE`）。
- `expired_game` 只看影響分數的動作；背景分頁晚送的輪詢不算。
- 前端先擋住正常操作可能撞到的情況（例如保溫區那盤在組裝途中過期，不讓送出），不讓正常玩家送出會被判作弊的請求。
- 驗收準則：**正常玩一局，log 必須全部是 normal**；每次改遊戲都要重測。
- 實例：開發期間在正式環境發現正常玩卻被記 `no_stock`，查 log 找到原因（保溫過期但前端仍可送出），修正後部署驗證。

## 5. Log 長什麼樣子

```json
{
  "@timestamp": "2026-12-16T07:28:31.084Z",
  "event": {"id": "8a66…"},
  "source": {"ip": "203.0.113.5"},
  "labels": {"env": "prod"},
  "url": {"path": "/api/order/submit"},
  "http": {"request": {"method": "POST", "headers": {"…": "…"}, "body": {"content": "…"}},
           "response": {"status_code": 200}},
  "user_agent": {"original": "Mozilla/5.0 …"},
  "session": {"id": "6e55…"},
  "game": {"id": "32d5…", "claimed_tips": 3, "server_elapsed_sec": 14.937},
  "honeypot": {"category": "cheat", "rules": ["no_stock"], "client_type": "browser"}
}
```

- `game.claimed_*` 是前端宣稱值，`server_*` 是後端實測值，兩個並列，方便看出竄改。
- `honeypot.client_type` 依 User-Agent 分成 browser／crawler／script／scanner／unknown（先比對攻擊工具，再腳本、爬蟲，最後瀏覽器）。
- 檔名與時間都是 UTC。

## 6. 從 log 到儀表板

1. **搬運**：ELK 主機每 15 分鐘用 `rsync --append-verify` 主動去雲端拉 log。
   用的是專用金鑰，只能唯讀讀取 log 資料夾（`rrsync -ro`）。雲端主機上沒有任何能連回 ELK 主機的憑證。
2. **Logstash**：讀 `input/*.ndjson`，用 `event.id` 當文件 ID（重複匯入不會重複計算），
   加上 IP 地理位置，寫入 `event.ingested`（實際進 ES 的時間），依日期寫進 `honeypot-YYYY.MM.dd`。
3. **訪客彙整（Transform `kitchen-visitors`）**：依「環境＋IP」把所有事件彙整成一位訪客。
   計算請求數、遊戲局數、成功訂單、cheat／attack／scan 次數、登入嘗試、最嚴重的用戶端類型、首次與最後出現時間。
   Transform 用 `event.ingested` 判斷新資料，所以 log 晚 15 分鐘才到也不會漏算。
4. **貼標籤（ingest pipeline）**：依優先順序決定訪客標籤，再用 IP 查國家與座標。

| 優先 | 標籤 | 條件 |
|---|---|---|
| 1 | 攻擊者 | 有任何 attack |
| 2 | 作弊玩家 | 有任何 cheat |
| 3 | 掃描探測者 | 有任何 scan |
| 4 | 自動化程式 | 用戶端是腳本、攻擊工具或不明 |
| 5 | 搜尋引擎爬蟲 | 用戶端是爬蟲 |
| 6 | 正常玩家 | 瀏覽器，且至少開過一局 |
| 7 | 一般瀏覽 | 其他 |

5. **Kibana 儀表板**（`elk/kibana/dashboard.ndjson`，重建時自動匯入）：
   - 事件層級：事件分類隨時間、來源地圖、最常命中的規則與路徑、假登入帳密排行。
   - 訪客層級：訪客組成（圓餅圖）、訪客清單（表格）、訪客地圖、用戶端類型隨時間。

同一套標籤規則有一份 Python 版（`elk/tools/visitors.py`），不開 ELK 也能列出訪客表；測試會比對兩邊的標籤和順序是否一致。

## 7. 部署與安全設計

完整的防護分層、已實作清單與公開前待辦見 **[security.md](security.md)**。

```
網際網路 ──▶ GCP 防火牆（只放行指定 IP 的 22、80；SSH 另外放行 Google IAP 網段）
         ──▶ Caddy :80 ──▶ Gunicorn 127.0.0.1:8000（kitchen 帳號、systemd 沙箱）
```

| 層級 | 措施 |
|---|---|
| 網路 | 防火牆白名單；刪除預設的全開 SSH／RDP 規則；主機不綁服務帳戶 |
| 程式執行 | 不用 root：`kitchen` 帳號無 sudo、不能登入；systemd `ProtectSystem=strict`、`NoNewPrivileges`、`PrivateTmp`，只能寫自己的資料與 log 資料夾 |
| 來源 IP | Caddy 覆蓋 `X-Forwarded-For`，Flask 只信任一層代理（ProxyFix） |
| 網頁 | CSP（禁止外來與行內腳本）、`nosniff`、`Referrer-Policy`；使用者輸入一律 `textContent` 顯示；不做網頁版 log 檢視器 |
| 防灌爆 | 請求 16 KB 上限（Caddy 先擋 1 MB）、欄位截斷、速率限制（每人 240、每 IP 2400 次/分）、每 IP 每小時開局 120 局、fail2ban 封灌爆的 IP、log 保留 14 天且總量上限 3 GB、資料庫每天清理 14 天前的對局明細 |
| 秘密 | `SECRET_KEY` 自動產生在 `/etc/kitchen/kitchen.env`（權限 640）；`elk/.env` 不進 Git |
| Log 搬運 | ELK 主機主動拉、金鑰唯讀受限；雲端被入侵也碰不到 ELK 主機 |
| ELK | 開帳號密碼；只綁 127.0.0.1，經 VirtualBox 轉送，只有本機連得到 |

## 8. 設計取捨

| 選擇 | 放棄的方案 | 原因 |
|---|---|---|
| 後端權威判定 | 前端計分 | 前端的東西都能被改，蜜罐的判定必須在伺服器 |
| 偵測到仍回成功 | 直接封鎖 | 封鎖會讓對方換手法；蜜罐要的是紀錄 |
| 檔案 log＋定時拉取 | 雲端直接送進 ES | 雲端不需要知道 ELK 主機在哪、ELK 主機不需要開放任何連接埠；拉取失敗也不會掉資料（下次補拉） |
| SQLite＋單一 worker | PostgreSQL、Redis、多 worker | 流量小；少一個元件就少一個要維護、要保護的東西 |
| Transform 在 ES 裡彙整訪客 | 另外寫排程程式 | 不多一個服務；增量計算；規則另有 Python 版可驗證 |
| 預設只放行指定的 IP | 一開始就公開蒐集真實攻擊 | 不公開就不需要網域、HTTPS 與更多防護；要公開時照 `security.md` 的「公開前待辦」補齊 |

## 9. 測試與維護

- `pytest`：151 個測試，涵蓋誘餌與偵測規則、遊戲判定（含不能誤判正常玩法）、各關機制（套餐、多餐點、排隊、兩段進單、連續完成獎勵、倍率、各關排行榜）、log 格式、訪客分類（含 Painless 與 Python 規則一致、模擬資料端到端驗證七種標籤）。
- `elk/tools/simulate.py`：12 個假 IP 各扮演一種角色（正常玩家、純瀏覽、爬蟲、程式玩家、作弊、掃描、注入、撞帳密），用來驗證 ELK 與示範。
- 常見修改的位置：

| 想改 | 改哪裡 |
|---|---|
| 關卡數值、菜單、保溫時間、訂單組成 | `config.py` 的 `LEVELS`（`mix`、`gap_low`／`gap_high`、`queue_patience`、`streak_bonus`、`multiplier`）、`MENU`、`COOK` |
| 遊戲畫面與操作 | `static/game.js`、`static/style.css`、`templates/index.html` |
| 顯示文字的翻譯（中文／English） | `static/i18n.js`（`tests/test_i18n.py` 檢查漏翻） |
| 作弊判定 | `game.py`（規則名稱登記在 `detectors.CHEAT_RULES`） |
| 掃描、注入特徵、用戶端分類 | `detectors.py` |
| log 欄位 | `logger_utils.py`，同時更新 `elk/setup/index-template.json` |
| 訪客標籤 | `elk/setup/visitors/label-pipeline.json` 和 `elk/tools/visitors.py`（兩處一起改） |
| 部署 | `deploy/`，更新後在主機重跑 `setup-server.sh` |
