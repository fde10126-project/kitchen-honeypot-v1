# 廚房蜜罐（Kitchen Honeypot）

速食店廚房網頁小遊戲，同時是一個**蜜罐**：正常玩家照常遊玩，作弊、機器人掃描和攻擊會被偵測並記成 JSON log，
再送進 ELK 分析，分辨「正常玩家」和「搞破壞的人」。

*A fast-food kitchen web game that doubles as a honeypot. Cheating, scanning and attacks are detected and logged as JSON,
then analysed in ELK to tell normal players from bad actors. Docs are in Traditional Chinese; the game UI supports English (`?lang=en`).*

> ⚠️ **使用前請先讀**：這是學習用的資安練習專案。部署後會記錄訪客的 IP、User-Agent、輸入內容，以及假登入頁收到的帳號密碼。
> 請只部署在你有權限管理的環境，在頁面上清楚告知「操作會被記錄」（專案已內建這行提示），並遵守你所在地的個資與資安相關法規。
> 不要拿收集到的資料去攻擊或騷擾任何人。

## 功能

- **可以真的玩的遊戲**：單人、俯視速食店廚房（類似 Overcooked 的簡易版），6 個關卡、套餐與多餐點訂單、排行榜、中英文介面。
- **誘餌**：結算 API、排行榜店名、假員工登入頁、`robots.txt`、留言區。
- **偵測**：8 種遊戲作弊、敏感路徑掃描、SQL／XSS／指令注入／路徑穿越、撞帳密；偵測到仍回傳成功，不打草驚蛇。
- **分析**：ELK 8.19.14（Docker Compose），事件儀表板＋訪客分類（攻擊者、作弊玩家、掃描探測者、自動化程式、爬蟲、正常玩家、一般瀏覽）。
- **部署與防護**：GCP 免費額度的 e2-micro、Caddy、Gunicorn、systemd 沙箱、fail2ban、速率限制、log 與資料庫自動清理、預算超支自動停用計費。
- **151 個自動化測試**，含「正常玩一局不能被誤判」。

技術設計的完整說明在 **[docs/architecture.md](docs/architecture.md)**（架構、請求流程、偵測規則、資料流、設計取捨）；防護機制與公開前待辦在 **[docs/security.md](docs/security.md)**。

## 三個執行環境與網址

| 環境 | 網址 | 用途 | `labels.env` |
|---|---|---|---|
| 本機開發（Windows） | `http://127.0.0.1:5000/` | 改程式、試玩、跑測試 | `dev` |
| 雲端正式（GCP） | `http://<主機外部IP>/` | 正式蒐集 log；預設防火牆只放行自己的 IP | `prod` |
| ELK 虛擬機（VirtualBox） | Kibana `http://127.0.0.1:5601`、SSH `<使用者>@127.0.0.1 -P 22`（`<使用者>` 換成你的虛擬機帳號） | 分析 log（經連接埠轉送） | — |
| 模擬資料 | （`elk/tools/simulate.py` 產生） | 示範七種訪客標籤 | `test` |

`127.0.0.1:5000` 只在自己電腦執行 `app.py` 時打得開；雲端版走 Caddy 的 80 埠。

## 架構一覽

```mermaid
flowchart LR
  P[玩家／機器人／攻擊者] -- HTTP:80 --> C[Caddy]
  C --> G[Gunicorn + Flask<br/>遊戲 API・誘餌・偵測]
  G --> DB[(SQLite<br/>遊戲狀態)]
  G --> L[/NDJSON log<br/>/var/log/kitchen/]
  V[ELK 主機] -- 每 15 分鐘 rsync 唯讀拉取 --> L
  V --> LS[Logstash] --> ES[(Elasticsearch)]
  ES --> T[Transform<br/>訪客彙整＋貼標籤] --> ES
  ES --> K[Kibana 儀表板]
```

## 快速開始（Windows PowerShell）

```powershell
py -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python -m pytest -q          # 151 passed
.\.venv\Scripts\python app.py                # 開 http://127.0.0.1:5000/
```

另開一個 PowerShell 看 log（檔名與時間都是 UTC，比台灣慢 8 小時）：

```powershell
Get-Content logs\events-*.ndjson -Encoding UTF8 -Tail 5
```

試試誘餌（都會被記成可疑）：

```powershell
curl.exe http://127.0.0.1:5000/.env                                   # 掃描 sensitive_path
curl.exe "http://127.0.0.1:5000/?q=1'%20or%20'1'='1"                  # 注入 injection_pattern
curl.exe -d "username=admin&password=123456" http://127.0.0.1:5000/staff/login   # 假登入 login_attempt
.\.venv\Scripts\python demo.py                                        # 用程式跑一局（含作弊示範）
```

## 目錄

```
app.py            Flask 進入點：每個請求的偵測、速率限制、寫 log、安全標頭
api.py            遊戲 API（/api/game/*、/api/order/*、/api/cook/*、排行榜）
game.py           遊戲規則與作弊判定（後端說了算）
detectors.py      偵測規則：敏感路徑、注入特徵、User-Agent 用戶端分類
logger_utils.py   組出 log 事件（ECS 風格欄位）並寫成 NDJSON
feedback.py       玩家留言（存檔、頻率限制；直接執行可列出／匯出 CSV）
maintenance.py    資料庫定期清理（舊對局明細）
staff.py          假員工登入頁（誘餌）
config.py         所有設定與關卡數值（LEVELS）
db.py             SQLite
demo.py           指令列試玩
templates/ static/   前端：Canvas 2D 俯視廚房，圖像全部程式繪製；static/i18n.js 是中英文翻譯
tests/            pytest（誘餌、遊戲、log、訪客分類）
deploy/           雲端部署：Caddy、Gunicorn、systemd、log 清理、拉 log 腳本 → deploy/README.md
elk/              ELK：Docker Compose、Logstash、索引範本、訪客 Transform、儀表板 → elk/README.md
docs/             技術設計（architecture.md）、防護規劃（security.md）
```

## 遊戲

- 單人、俯視速食店廚房（類似 Overcooked 的簡易版）。WASD／方向鍵移動＋空白鍵操作，或滑鼠點要去的地方；H 切換提示。
- 流程：煎台煎牛肉／炸爐炸雞排、辣雞排、魚排、雞塊、薯條、派 → 起鍋放保溫區 → 調理台由右到左組裝漢堡 →
  放上**出餐盤**；薯條、雞塊、派點保溫區拿到組裝位置，再「裝袋・放上出餐盤」→ 一張單湊齊自動送到櫃台。
- 三層巨堡（比照大麥克）：右邊中層麵包、左邊大麵包底各自加料 → 疊起來 → 蓋上大麵包頭。
  兩層都有的料（特調醬、生菜、牛肉）按第一下放右邊、第二下放左邊；酸黃瓜、起司片放到選中的那一邊。
- 套餐價格：主餐（漢堡或雞塊）＋薯條＝主餐＋（薯條價 −15）；漢堡＋雞塊＝漢堡＋（薯條價 −10）（`config.combo_side_price`）。
- 垃圾桶有兩個：左下角、炸爐和冷凍庫中間。
- 關卡全部在 `config.py` 的 `LEVELS`（0–5）：

| 關卡 | 菜單 | 一局 | 訂單時間 | 進單間隔（場上未滿／滿 4 單） | 特色 |
|---|---|---|---|---|---|
| 0 新手教學 | 招牌牛堡、薯條 | 5 分 | 120 秒 | 60 秒 | 提示全開、不上榜，不合格品整批丟 |
| 1 第1關 | ＋雙層起司堡、脆雞堡 | 4 分 | 60 秒 | 30 秒（依表現加減） | 不合格品可用但客人抗議 |
| 2 第2關 | ＋魚排堡、派 | 4 分 | 55 秒 | 10–14／22–26 秒 | 場上最多 8 單 |
| 3 第3關 | 全菜單 | 5 分 | 90 秒 | 6–8／18–22 秒 | 開始有套餐（25%）與排隊客人（120 秒） |
| 4 普通 | 全菜單 | 5 分 | 90 秒 | 6–8／18–22 秒 | 套餐 50%、連續完成獎勵、結算 ×1.2 |
| 5 困難 | 全菜單 | 5 分 | 120 秒 | 3–5／10–12 秒 | 套餐 60%、多餐點 25%（一單最多 5 樣）、排隊 90 秒、連續完成獎勵、結算 ×1.5 |

- **大批顧客**（第1關起）：連續 4 單又快又對就觸發，期間金幣 ×1.5，失誤或逾時 2 次結束。
- **連續完成獎勵**（普通、困難）：連續正確第 3 單起每單 +1、+2…（最多 +15）；失誤 −3、逾時 −10，最低 0。
- **排隊客人**：訂單滿 8 張時新客人在後面排隊，等太久就離開（不扣分，結算顯示流失人數）。
- 排行榜各關分開，比的是乘倍率後的分數。
- 保溫時間比一張訂單長；**保溫時間算到送出為止**，放在組裝台或出餐盤上也會過期（過期的那份不能送出）。
- 分數、進單、熟度、庫存、獎勵、倍率都以後端為準；前端只負責畫面。
- 右上角 ✕：中途結束這一局、回到選單（不列入排行榜）。
- **多語言（中文／English）**：開始畫面右上角和遊戲上方的按鈕切換，會記在瀏覽器；網址加 `?lang=en` 也可以。
  程式內部仍用中文名稱當識別碼（後端判定不變），只有顯示時翻譯：翻譯都在 `static/i18n.js`。
  新增文字時，程式寫 `tr("中文{0}", 值)`、HTML 加 `data-i18n`，再到 `i18n.js` 補英文；`tests/test_i18n.py` 會檢查有沒有漏翻。
  員工登入頁（誘餌）跟著遊戲頁的語言（`lang` cookie）。
- **意見回饋／留言**：開始畫面和結束畫面都有，存在資料庫 `feedback` 表（只有管理者看得到，不會顯示給其他玩家）。
  看留言：雲端主機 `sudo bash deploy/show-feedback.sh`（加 `--csv /tmp/feedback.csv` 存成 Excel 可開的檔案），
  或 Kibana Discover 搜尋 `url.path : "/api/feedback"`。每人每小時最多 5 則、每則 500 字。

## 常用操作

| 做什麼 | 怎麼做 |
|---|---|
| 跑測試 | `.\.venv\Scripts\python -m pytest -q` |
| 更新雲端 | 推到自己的 repo 後，雲端主機執行 `cd ~/kitchen_honeypot && git pull && sudo bash deploy/setup-server.sh` |
| 換了地方連不上雲端 | 防火牆 `kitchen-allow-home` 加上目前的 IPv4（`deploy/README.md` 第 2 節） |
| 更新 ELK 設定 | `scp -P 22 -r .\elk <使用者>@127.0.0.1:~/`，虛擬機 `docker compose run --rm setup` |
| 產生示範資料 | `.\.venv\Scripts\python elk\tools\simulate.py`，複製到虛擬機 `~/elk/input/` |
| 不開 ELK 看訪客分類 | `.\.venv\Scripts\python elk\tools\visitors.py logs\*.ndjson` |

## 想修改程式時

- **改遊戲後**：正常玩一局，log 必須全部是 `normal`；出現 cheat 代表誤判，要先修（見 `docs/architecture.md`「避免誤判」）。
- **新增關卡**：在 `config.LEVELS` 加一筆（後端判定都讀這裡；前端從頁面內嵌的 `game_config()` 和 `/api/game/start` 回應取得數值），首頁選單在 `templates/index.html` 加一個 `data-level` 按鈕、排行榜下拉選單加一個選項；記得補 `tests/test_levels.py`。
- **新增餐點**：`config.MENU`（步驟）、需要煎炸的加 `COOK`、炸爐新區加 `FRYER_ZONES`／`FRYER_SLOTS`；前端 `static/game.js` 的 `FREEZER`、`HOLD_PRODUCTS`、配料按鈕與圖示。
- **新增偵測規則**：`detectors.py`（請求層）或 `game.py`（遊戲層）加規則名稱，並登記到 `RULE_CATEGORY`／`CHEAT_RULES`。
- **改訪客標籤規則**：兩處要一起改：`elk/setup/visitors/label-pipeline.json`（Painless）和 `elk/tools/visitors.py`，測試會比對兩邊。
- 秘密不進 Git：`elk/.env`、雲端 `/etc/kitchen/kitchen.env`；log 與資料庫也不進 Git。
- 送 Pull Request 前請先跑完測試（`pytest -q` 全部通過），並確認沒有把自己的 IP、金鑰或 log 放進 commit。

## 授權

[MIT License](LICENSE)。可以自由使用、修改、散布，請保留授權聲明。
