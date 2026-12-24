"""防護：每個 IP 開局次數上限、資料庫定期清理、fail2ban 規則只抓真的被限流的來源。"""
import json
import re
from pathlib import Path

import pytest

import config
import db
import game
import maintenance
from app import create_app

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "LOG_DIR", tmp_path)
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    return create_app().test_client()


def test_game_starts_per_ip_limited(client, monkeypatch):
    monkeypatch.setattr(config, "GAME_STARTS_PER_IP_HOUR", 3)
    codes = [client.post("/api/game/start", json={"level": 1}).status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    event = json.loads(next(config.LOG_DIR.glob("events-*.ndjson")).read_text(encoding="utf-8").splitlines()[-1])
    assert event["honeypot"]["rules"] == ["rate_limited"]


def test_cleanup_removes_old_details_keeps_ranked(client, monkeypatch):
    now = [1_000_000.0]
    monkeypatch.setattr(game, "clock", lambda: now[0])
    old_ranked = client.post("/api/game/start", json={"level": 1}).json["game_id"]
    client.post("/api/order/new", json={"game_id": old_ranked})
    old_plain = client.post("/api/game/start", json={"level": 1}).json["game_id"]
    with db.connect() as conn:
        conn.execute("UPDATE games SET shop_name='老店' WHERE id=?", (old_ranked,))
    now[0] += 20 * 86400
    fresh = client.post("/api/game/start", json={"level": 1}).json["game_id"]
    client.post("/api/order/new", json={"game_id": fresh})
    with db.connect() as conn:
        removed = maintenance.cleanup(conn, days=14, now=now[0])
        ids = {r["id"] for r in conn.execute("SELECT id FROM games")}
        orders = {r["game_id"] for r in conn.execute("SELECT game_id FROM orders")}
    assert removed["games"] == 1 and removed["orders"] >= 1
    assert ids == {old_ranked, fresh} and orders == {fresh}


def test_cleanup_cli(client, capsys):
    client.post("/api/game/start", json={"level": 1})
    maintenance.main([str(config.DB_PATH), "--days", "0"])
    assert "清理完成" in capsys.readouterr().out


def test_fail2ban_filter_matches_only_real_source(client, monkeypatch):
    """failregex 抓 log 裡真正的 source.ip；使用者在標頭或內容偽造的字串不算。"""
    conf = (ROOT / "deploy" / "fail2ban" / "kitchen-flood.conf").read_text(encoding="utf-8")
    failregex = re.search(r"^failregex = (.+)$", conf, re.M).group(1)
    pattern = re.compile(failregex.replace("<HOST>", r"(?P<host>[0-9a-f.:]+)"))
    monkeypatch.setattr(config, "RATE_LIMIT_PER_MINUTE", 2)
    fake = 'x", "source": {"ip": "6.6.6.6"}, "rules": ["rate_limited"]'
    for _ in range(4):
        client.get("/", headers={"User-Agent": fake})
    lines = next(config.LOG_DIR.glob("events-*.ndjson")).read_text(encoding="utf-8").splitlines()
    hosts = [m.group("host") for m in map(pattern.search, lines) if m]
    assert hosts == ["127.0.0.1", "127.0.0.1"]       # 只有被限流的 2 次，而且是真的來源
