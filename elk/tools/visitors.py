"""訪客分類（以「環境＋來源 IP」為一個訪客）。

這支是 Elasticsearch 訪客 Transform 的「參考實作」：
- 規則跟 elk/setup/visitors/label-pipeline.json（Painless）一致，改規則兩邊都要改，並跑 tests/test_visitors.py。
- 沒開 ELK 時也能直接看 log：
      .\\.venv\\Scripts\\python elk\\tools\\visitors.py logs\\events-2026-12-16.ndjson
      .\\.venv\\Scripts\\python elk\\tools\\visitors.py logs\\*.ndjson --csv visitors.csv

標籤（優先順序由上到下，先符合的為準）：
    attacker 攻擊者       有任何 attack 事件（注入、假登入）
    cheater  作弊玩家     有任何 cheat 事件（改數值、重送、偽造訂單…）
    prober   掃描探測者   有任何 scan 事件（/.env、/admin…）
    bot      自動化程式   用過程式腳本、攻擊工具或不明的 User-Agent
    crawler  搜尋引擎爬蟲 用過爬蟲的 User-Agent（且沒有上面的行為）
    player   正常玩家     用瀏覽器，有開始過遊戲
    visitor  一般瀏覽     用瀏覽器，只看了頁面
"""
import argparse
import csv
import glob
import json
import pathlib
import sys
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import detectors  # noqa: E402

CLIENT_RANK = {"browser": 1, "crawler": 2, "script": 3, "unknown": 3, "scanner": 4}
RANK_CLIENT = {4: "scanner", 3: "script", 2: "crawler", 1: "browser", 0: "unknown"}
LABEL_ZH = {"attacker": "攻擊者", "cheater": "作弊玩家", "prober": "掃描探測者", "bot": "自動化程式",
            "crawler": "搜尋引擎爬蟲", "player": "正常玩家", "visitor": "一般瀏覽"}


def classify_visitor(stats):
    """stats 至少要有 attack、cheat、scan、games、client_rank。跟 Painless 版本一致。"""
    if stats.get("attack", 0) > 0:
        return "attacker"
    if stats.get("cheat", 0) > 0:
        return "cheater"
    if stats.get("scan", 0) > 0:
        return "prober"
    rank = stats.get("client_rank", 0)
    if rank >= 3:
        return "bot"
    if rank == 2:
        return "crawler"
    if stats.get("games", 0) > 0:
        return "player"
    return "visitor"


def client_type_of(event):
    hp = event.get("honeypot", {})
    if "client_type" in hp:
        return hp["client_type"]
    return detectors.classify_client(event.get("user_agent", {}).get("original", ""))[0]  # 舊 log 沒有這個欄位


def summarize(events):
    """把事件依（環境, IP）彙整，回傳每個訪客一筆 dict，欄位跟 kitchen-visitors 索引相同。"""
    visitors = defaultdict(lambda: {"requests": 0, "games": 0, "orders": 0, "cheat": 0, "attack": 0,
                                    "scan": 0, "logins": 0, "client_rank": 0, "first_seen": None,
                                    "last_seen": None, "latest": {}})
    for e in events:
        ip = e.get("source", {}).get("ip")
        if not ip:
            continue
        v = visitors[(e.get("labels", {}).get("env", ""), ip)]
        hp = e.get("honeypot", {})
        path = e.get("url", {}).get("path", "")
        status = e.get("http", {}).get("response", {}).get("status_code")
        ts = e.get("@timestamp", "")
        v["requests"] += 1
        v["games"] += path == "/api/game/start"
        v["orders"] += path == "/api/order/submit" and status == 200
        v["cheat"] += hp.get("category") == "cheat"
        v["attack"] += hp.get("category") == "attack"
        v["scan"] += hp.get("category") == "scan"
        v["logins"] += "login_attempt" in hp.get("rules", [])
        v["client_rank"] = max(v["client_rank"], CLIENT_RANK.get(client_type_of(e), 0))
        v["first_seen"] = min(v["first_seen"] or ts, ts)
        if not v["last_seen"] or ts >= v["last_seen"]:
            v["last_seen"] = ts
            v["latest"] = {"tool": hp.get("client_tool", ""),
                           "country": e.get("source", {}).get("geo", {}).get("country_name", ""),
                           "user_agent": e.get("user_agent", {}).get("original", "")}
    rows = []
    for (env, ip), v in visitors.items():
        label = classify_visitor(v)
        rows.append({"env": env, "ip": ip, **v, "label": label, "label_zh": LABEL_ZH[label],
                     "client": RANK_CLIENT[v["client_rank"]]})
    order = list(LABEL_ZH)
    rows.sort(key=lambda r: (order.index(r["label"]), -r["requests"]))
    return rows


def read_events(patterns):
    for pattern in patterns:
        for path in sorted(glob.glob(pattern)) or [pattern]:
            with open(path, encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line:
                        yield json.loads(line)


def main():
    parser = argparse.ArgumentParser(description="依 log 列出每個訪客與分類")
    parser.add_argument("files", nargs="+", help="log 檔（可用 * ）")
    parser.add_argument("--csv", help="另存成 CSV（Excel 可開）")
    parser.add_argument("--env", help="只看某個環境，例如 prod")
    args = parser.parse_args()
    rows = [r for r in summarize(read_events(args.files)) if not args.env or r["env"] == args.env]
    cols = ["label_zh", "env", "ip", "client", "requests", "games", "orders", "cheat", "attack", "scan", "logins"]
    print("\t".join(cols))
    for r in rows:
        print("\t".join(str(r[c]) for c in cols))
    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, fieldnames=cols + ["first_seen", "last_seen"], extrasaction="ignore")
            writer.writeheader()
            writer.writerows(rows)
        print(f"已存成 {args.csv}")


if __name__ == "__main__":
    main()
