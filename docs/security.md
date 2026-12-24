# 廚房蜜罐：防護機制規劃

對應程式版本：v1.0（151 個測試）。
架構與資料流見 [architecture.md](architecture.md)；部署與操作指令見 [../deploy/README.md](../deploy/README.md)。

## 1. 目前的部署狀態

- **預設不公開**：GCP 防火牆只放行白名單 IPv4（管理者自己的網路，以及測試用的 Wi-Fi），沒有網域、只有 HTTP。
- 公開的前提（網域、HTTPS、Cloudflare）列在第 4 節「公開前待辦」。
- 蜜罐的原則：**要收到攻擊紀錄，但主機不能被打掛、費用不能失控**。所以防護以「限速、隔離、設上限」為主，攻擊和作弊照樣放進來記錄，只有「灌爆」的來源才封鎖。

## 2. 防護分層

```mermaid
flowchart TB
  A[網際網路：玩家／機器人／攻擊者] --> F1
  subgraph GCP
    F1[① VPC 防火牆<br/>白名單 IP：tcp 80、22<br/>SSH 另放 Google IAP] --> H
    subgraph H[e2-micro 主機]
      F2[② fail2ban<br/>封灌爆的 IP（nftables／iptables）] --> C[③ Caddy :80<br/>請求上限 1 MB、覆蓋 X-Forwarded-For]
      C --> G[④ Gunicorn<br/>30 秒逾時、標頭上限、8 執行緒]
      G --> P[⑤ Flask 應用<br/>16 KB 上限、速率限制、開局上限<br/>偵測規則、CSP]
      P --> S[⑥ systemd 沙箱<br/>kitchen 帳號、唯讀系統、記憶體 400 MB]
    end
  end
  P -.每 15 分鐘唯讀拉 log.-> E[ELK 主機]
```

## 3. 已實作的防護

### ① 網路與雲端（GCP）

| 項目 | 設定 | 防什麼 |
|---|---|---|
| 防火牆白名單 | `kitchen-allow-home`：指定 IPv4/32，tcp 22、80 | 陌生人與全網掃描碰不到主機 |
| SSH 來源 | `kitchen-allow-iap-ssh`：只放 Google IAP 網段（瀏覽器 SSH） | SSH 暴力破解 |
| 刪除預設規則 | 刪掉 default-allow-ssh／rdp | 預設全開的風險 |
| 無服務帳戶 | VM 不綁服務帳戶 | 主機被入侵也拿不到 GCP 權限 |
| 固定規格 | e2-micro，不自動擴充 | 流量暴增時運算費用不會跟著暴增 |
| 預算警報 | 1 美元，寄信通知 | 有任何費用馬上知道 |

### ② 主機

| 項目 | 設定 | 防什麼 |
|---|---|---|
| **fail2ban** | 10 分鐘內被速率限制擋 30 次 → 封 1 小時；SSH 暴力猜測也會被封 | 持續灌爆的來源；只封灌爆，不封攻擊（蜜罐要紀錄） |
| 自動安全更新 | unattended-upgrades | 已知漏洞 |
| swap 1 GB | 記憶體只有 1 GB | 記憶體不足被系統砍掉 |
| log 清理 | 保留 14 天、總量上限 3 GB（硬碟 30 GB） | 硬碟被 log 灌滿 |
| **資料庫清理** | 每天刪掉 14 天前對局的明細；沒上榜的舊對局整筆刪除 | 機器人一直開局把 SQLite 灌大 |

### ③④ 網頁伺服器

| 項目 | 設定 |
|---|---|
| Caddy | 請求 body 超過 1 MB 直接拒絕；覆蓋外部偽造的 `X-Forwarded-For`（來源 IP 無法偽造） |
| Gunicorn | 每個請求最多 30 秒；網址 4 KB、標頭 100 個、單一標頭 8 KB；同時 8 個請求 |

### ⑤ 應用程式（防機器人與防濫用）

| 項目 | 設定 |
|---|---|
| 請求大小 | 超過 16 KB 回 413；log 欄位截斷（單欄 512 字、body 4 KB、標頭 40 個） |
| 速率限制 | 每位玩家（session）每分鐘 240 次、每個 IP 每分鐘 2400 次（同一 Wi-Fi 共用 IP），超過回 429 並記 `rate_limited` |
| **開局上限** | 每個 IP 每小時最多開 120 局，超過回 429 |
| 留言 | 每人每小時 5 則、每則 500 字；只給管理者看 |
| 偵測與記錄 | 敏感路徑掃描、注入攻擊（SQL／XSS／指令／路徑穿越）、假登入撞帳密、8 種遊戲作弊；User-Agent 分出瀏覽器／爬蟲／腳本／攻擊工具；ELK 標成 7 種訪客 |
| 後端權威 | 分數、庫存、時間、獎勵都由後端計算，前端送來的值只用來比對 |
| 網頁安全標頭 | CSP（禁止外來與行內腳本、禁止被嵌入）、nosniff、Referrer-Policy |
| 輸入處理 | 顯示一律 `textContent`（防 XSS）；資料庫一律參數化查詢（防 SQL 注入） |

### ⑥ 程式執行環境

| 項目 | 設定 |
|---|---|
| 專用帳號 | `kitchen`：非 root、無 sudo、不能登入；程式檔屬於 root，遊戲只能讀 |
| systemd 沙箱 | 系統唯讀（只能寫資料與 log 資料夾）、NoNewPrivileges、PrivateTmp、看不到 /home、只能用網路 socket |
| 資源上限 | 記憶體 400 MB（MemoryMax），超過只會重啟遊戲，不會拖垮主機；掛掉 3 秒後自動重啟 |
| 秘密 | `SECRET_KEY` 在權限 640 的 `/etc/kitchen/kitchen.env`，不進 Git |

### 資料與 log

- log 由 ELK 主機**主動來拉**，用只能唯讀讀 log 資料夾的專用金鑰（`rrsync -ro`）；雲端主機沒有任何能連回 ELK 主機的憑證。
- ELK 只綁本機 127.0.0.1、有帳號密碼，從 Windows 經 VirtualBox 連接埠轉送連線。

## 4. 公開前待辦（依優先順序）

| 優先 | 項目 | 為什麼 | 做法 | 費用 |
|---|---|---|---|---|
| 1 | 網域＋Cloudflare | 公開後最大的風險是 DDoS 與對外流量費用；Cloudflare 免費方案提供 DDoS 防護、Bot 防護、限流、快取、HTTPS | 買網域 → DNS 交給 Cloudflare → 防火牆只放行 Cloudflare 的 IP 段 | 網域每年約數百元 |
| 2 | HTTPS | 公開網站不能傳明文 | 有網域後 Caddy 自動申請（`Caddyfile` 註解已寫好），設 `COOKIE_SECURE=1` | 免費 |
| 3 | 預算自動停用計費（已附程式：`deploy/billing-kill-switch/`） | 預算警報**只寄信、不會停止扣款** | 預算 → Pub/Sub → Cloud Run functions 解除專案的計費帳戶（步驟見 deploy/README.md） | 免費額度內 |
| 4 | 監控警報（設定步驟見 deploy/README.md） | 主機掛了要知道 | Cloud Monitoring：CPU 超過 80% 持續 5 分鐘、VM 停止回報 10 分鐘 | 免費額度內 |
| 5 | 人機驗證 | 腳本可以灌排行榜和留言 | 上榜、留言前加 Cloudflare Turnstile | 免費（需網域） |
| 6 | 限流移到更前面 | Python 層的限流還是會吃 CPU | Cloudflare 限流規則（或 Caddy 限流外掛） | 免費方案有基本額度 |

不建議：GCP Cloud Armor（WAF／DDoS）要搭配付費的負載平衡器，每月約十幾美元起，不在免費額度內，個人專案用 Cloudflare 免費方案代替。

## 5. 日常檢查清單

| 頻率 | 檢查 | 指令或位置 |
|---|---|---|
| 每次部署後 | 自我檢查 200、fail2ban 狀態 | `setup-server.sh` 最後的輸出 |
| 每週 | 有沒有被封的 IP | `sudo fail2ban-client status kitchen-flood` |
| 每週 | 硬碟空間 | `df -h /` |
| 每週 | ELK 訪客分類有沒有異常（大量攻擊者、作弊玩家） | Kibana 儀表板 |
| 每月 | 帳單 | GCP 帳單頁面 |
| 換地方連不上 | 防火牆白名單 | deploy/README.md 第 2 節 |
| 免費試用到期前 | 升級付費帳戶（試用到期主機會被停） | GCP 帳單頁面 |
