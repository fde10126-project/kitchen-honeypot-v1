"""玩家留言（遊戲開始前、結束後的意見回饋）。

留言只存起來給開發者看，不會顯示給其他玩家。內容原樣保存（不轉義），
請用 elk/tools 或 tools/feedback.py 讀取；要顯示在網頁上時一律用 textContent。
"""
import time

import config

PLACES = ("start", "end")


def save(conn, sid, data):
    """存一則留言。回傳 (結果, HTTP 狀態碼)。"""
    message = data.get("message")
    message = message.strip()[:config.FEEDBACK_MAX] if isinstance(message, str) else ""
    if not message:
        return {"result": "empty", "message": "請先寫下留言內容"}, 400
    recent = conn.execute("SELECT COUNT(*) FROM feedback WHERE sid=? AND created>?",
                          (sid, time.time() - 3600)).fetchone()[0]
    if recent >= config.FEEDBACK_PER_HOUR:
        return {"result": "too_many", "message": "留言太頻繁了，休息一下再來"}, 429
    name = data.get("name")
    name = name.strip()[:config.FEEDBACK_NAME_MAX] if isinstance(name, str) else ""
    place = data.get("place") if data.get("place") in PLACES else "start"
    level = data.get("level") if type(data.get("level")) is int and data.get("level") in config.LEVELS else None
    game_id = data.get("game_id")[:64] if isinstance(data.get("game_id"), str) else None
    conn.execute("INSERT INTO feedback(created, sid, place, level, game_id, name, message) VALUES(?,?,?,?,?,?,?)",
                 (time.time(), sid, place, level, game_id, name, message))
    return {"result": "ok", "message": "謝謝你的回饋！"}, 200


def recent(conn, limit=100):
    return conn.execute("SELECT * FROM feedback ORDER BY id DESC LIMIT ?", (limit,)).fetchall()


def main(argv=None):
    """列出留言：python feedback.py [資料庫路徑] [--csv 檔名]（唯讀開啟，不影響正在跑的遊戲）。"""
    import argparse
    import csv
    import datetime
    import sqlite3
    import sys

    parser = argparse.ArgumentParser(description="列出玩家留言")
    parser.add_argument("db", nargs="?", default=str(config.DB_PATH))
    parser.add_argument("--csv", help="另存成 CSV（Excel 可開）")
    parser.add_argument("--limit", type=int, default=200)
    args = parser.parse_args(argv)
    conn = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        rows = recent(conn, args.limit)
    except sqlite3.OperationalError:
        rows = []   # 還沒有人留言（舊資料庫還沒建表）
    level_name = {n: lv["name"] for n, lv in config.LEVELS.items()}
    table = [{"時間": datetime.datetime.fromtimestamp(r["created"]).strftime("%Y-%m-%d %H:%M"),
              "位置": "遊戲前" if r["place"] == "start" else "遊戲後",
              "關卡": level_name.get(r["level"], ""), "暱稱": r["name"] or "", "留言": r["message"]}
             for r in rows]
    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, fieldnames=["時間", "位置", "關卡", "暱稱", "留言"])
            writer.writeheader()
            writer.writerows(table)
        print(f"已存 {len(table)} 則到 {args.csv}")
        return
    for row in table:
        print(f"[{row['時間']}] {row['位置']} {row['關卡']} {row['暱稱'] or '（匿名）'}")
        print("  " + row["留言"].replace("\n", "\n  "))
    print(f"共 {len(table)} 則", file=sys.stderr)


if __name__ == "__main__":
    main()
