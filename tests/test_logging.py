import json

import pytest

import config
from app import create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "LOG_DIR", tmp_path)
    return create_app().test_client()


def events():
    return [json.loads(line)
            for path in config.LOG_DIR.glob("events-*.ndjson")
            for line in path.read_text(encoding="utf-8").split("\n") if line]


def test_home_is_normal(client):
    assert client.get("/").status_code == 200
    assert events()[0]["honeypot"]["category"] == "normal"


def test_unknown_url_is_logged(client):
    client.get("/nothing?x=1")
    event = events()[0]
    assert event["http"]["response"]["status_code"] == 404
    assert event["url"] == {"path": "/nothing", "query": "x=1"}


def test_env_is_scan(client):
    client.get("/.env")
    assert {k: events()[0]["honeypot"][k] for k in ("category", "rules")} == {"category": "scan", "rules": ["sensitive_path"]}


def test_post_body_is_kept(client):
    client.post("/nothing", data="帳號=a")
    assert events()[0]["http"]["request"]["body"]["content"] == "帳號=a"


def test_oversize_returns_413_and_is_logged(client):
    assert client.post("/", data=b"a" * 1024 * 1024).status_code == 413
    assert "oversize_request" in events()[0]["honeypot"]["rules"]


def test_rate_limit(client, monkeypatch):
    monkeypatch.setattr(config, "RATE_LIMIT_PER_MINUTE", 2)
    codes = [client.get("/").status_code for _ in range(3)]
    assert codes == [200, 200, 429]
    assert len(events()) == 3


def test_rate_limit_per_player_on_shared_ip(client, monkeypatch):
    """同一個 Wi-Fi 的人共用對外 IP：每人各自計算，IP 另有總額度。"""
    from app import create_app
    monkeypatch.setattr(config, "RATE_LIMIT_PER_MINUTE", 2)
    monkeypatch.setattr(config, "RATE_LIMIT_PER_IP", 5)
    app = create_app()
    a, b, c = app.test_client(), app.test_client(), app.test_client()
    assert [a.get("/").status_code for _ in range(2)] == [200, 200]
    assert [b.get("/").status_code for _ in range(2)] == [200, 200]   # 別人不受影響
    assert [c.get("/").status_code for _ in range(2)] == [200, 429]   # IP 總額度 5 用完
