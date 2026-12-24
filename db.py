"""SQLite 存取，查詢一律參數化。"""
import sqlite3
from contextlib import contextmanager

import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY, sid TEXT, started REAL,
  score INTEGER DEFAULT 0, flagged INTEGER DEFAULT 0,
  pace REAL, next_at REAL, streak INTEGER DEFAULT 0, rush INTEGER DEFAULT 0,
  misses INTEGER DEFAULT 0, finished INTEGER DEFAULT 0, shop_name TEXT, ranked_at REAL);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, game_id TEXT, item TEXT,
  created REAL, patience REAL, done INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, game_id TEXT, item TEXT,
  ready REAL, lifted REAL, remaining INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS queue(id TEXT PRIMARY KEY, game_id TEXT, arrived REAL, done INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY AUTOINCREMENT, created REAL, sid TEXT,
  place TEXT, level INTEGER, game_id TEXT, name TEXT, message TEXT);
"""
# 舊的 game.db 少了這些欄位時自動補上，不用再手動刪檔
ADDED_COLUMNS = {"games": {"finished": "INTEGER DEFAULT 0", "shop_name": "TEXT",
                           "ranked_at": "REAL", "level": "INTEGER DEFAULT 1",
                           "chain": "INTEGER DEFAULT 0", "ip": "TEXT", "best_chain": "INTEGER DEFAULT 0",
                           "bonus": "INTEGER DEFAULT 0", "lost": "INTEGER DEFAULT 0", "final": "INTEGER"},
                 "orders": {"items": "TEXT", "coins": "INTEGER DEFAULT 0", "prices": "TEXT"},
                 "batches": {"bad": "INTEGER DEFAULT 0", "quality": "TEXT DEFAULT 'ok'"}}


@contextmanager
def connect():
    conn = sqlite3.connect(config.DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript(SCHEMA)
        for table, columns in ADDED_COLUMNS.items():
            have = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
            for name, kind in columns.items():
                if name not in have:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")
        with conn:  # 成功就 commit，出錯就 rollback
            yield conn
    finally:
        conn.close()
