"""玩家留言：存進資料庫、記進 log，有長度與頻率限制；內容原樣保存（顯示時用 textContent）。"""
import json

import pytest

import config
import db
import feedback
from app import create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "LOG_DIR", tmp_path)
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    return create_app().test_client()


def last_event():
    path = next(config.LOG_DIR.glob("events-*.ndjson"))
    return json.loads(path.read_text(encoding="utf-8").strip().split("\n")[-1])


def test_feedback_saved_and_logged(client):
    r = client.post("/api/feedback", json={"message": " 第2關太快了 ", "name": "小明", "place": "end", "level": 2})
    assert r.status_code == 200 and r.json["result"] == "ok"
    with db.connect() as conn:
        row = feedback.recent(conn)[0]
    assert (row["message"], row["name"], row["place"], row["level"]) == ("第2關太快了", "小明", "end", 2)
    event = last_event()
    assert event["feedback"] == {"place": "end", "length": len(" 第2關太快了 ")}
    assert event["honeypot"]["category"] == "normal"


def test_empty_and_bad_fields(client):
    assert client.post("/api/feedback", json={"message": "   "}).status_code == 400
    r = client.post("/api/feedback", json={"message": "x" * 900, "name": ["a"], "place": "<b>", "level": 99})
    assert r.status_code == 200
    with db.connect() as conn:
        row = feedback.recent(conn)[0]
    assert len(row["message"]) == config.FEEDBACK_MAX and row["name"] == "" and row["place"] == "start"
    assert row["level"] is None


def test_feedback_rate_limit(client):
    for _ in range(config.FEEDBACK_PER_HOUR):
        assert client.post("/api/feedback", json={"message": "好玩"}).status_code == 200
    assert client.post("/api/feedback", json={"message": "好玩"}).status_code == 429


def test_injection_in_feedback_is_detected_but_stored(client):
    payload = "<script>alert(1)</script>"
    assert client.post("/api/feedback", json={"message": payload}).status_code == 200
    assert last_event()["honeypot"]["category"] == "attack"
    with db.connect() as conn:
        assert feedback.recent(conn)[0]["message"] == payload   # 原樣保存，顯示時由前端轉成純文字


def test_cli_lists_and_exports(client, tmp_path, capsys):
    client.post("/api/feedback", json={"message": "提示很有用", "place": "start"})
    feedback.main([str(config.DB_PATH)])
    assert "提示很有用" in capsys.readouterr().out
    out = tmp_path / "f.csv"
    feedback.main([str(config.DB_PATH), "--csv", str(out)])
    assert "提示很有用" in out.read_text(encoding="utf-8-sig")
