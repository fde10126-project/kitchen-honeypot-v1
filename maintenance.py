"""資料庫定期清理：刪掉舊對局的明細，避免機器人一直開局把 SQLite 灌大。

- 超過 KEEP_GAME_DAYS 天的對局：訂單、炸物批次、排隊紀錄全部刪掉。
- 沒上排行榜的舊對局整筆刪掉；上榜的保留（排行榜要用分數）。
- 留言不刪（給開發者看的回饋）。

雲端主機每天由 kitchen-cleanup.timer 執行（以 kitchen 帳號，見 deploy/cleanup-logs.sh）。
手動執行：python maintenance.py [資料庫路徑] [--days 14]
"""
import argparse
import sqlite3
import time

import config


def cleanup(conn, days=config.KEEP_GAME_DAYS, now=None):
    cutoff = (now if now is not None else time.time()) - days * 86400
    old = "SELECT id FROM games WHERE started<?"
    removed = {}
    for table in ("orders", "batches", "queue"):
        removed[table] = conn.execute(f"DELETE FROM {table} WHERE game_id IN ({old})", (cutoff,)).rowcount
    removed["games"] = conn.execute("DELETE FROM games WHERE started<? AND shop_name IS NULL", (cutoff,)).rowcount
    return removed


def main(argv=None):
    parser = argparse.ArgumentParser(description="清理舊的對局資料")
    parser.add_argument("db", nargs="?", default=str(config.DB_PATH))
    parser.add_argument("--days", type=int, default=config.KEEP_GAME_DAYS)
    args = parser.parse_args(argv)
    conn = sqlite3.connect(args.db, timeout=30)
    try:
        with conn:
            removed = cleanup(conn, args.days)
        if sum(removed.values()):
            conn.execute("VACUUM")   # 把空間還給硬碟
        print("清理完成：" + "、".join(f"{k} {v} 筆" for k, v in removed.items()))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
