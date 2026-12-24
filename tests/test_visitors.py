"""訪客分類規則（elk/tools/visitors.py；Painless 版在 elk/setup/visitors/label-pipeline.json）。"""
import importlib.util
import json
import pathlib

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("visitors", ROOT / "elk" / "tools" / "visitors.py")
visitors = importlib.util.module_from_spec(spec)
spec.loader.exec_module(visitors)

BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0 Safari/537.36"


@pytest.mark.parametrize("stats, label", [
    ({"attack": 1, "cheat": 3, "scan": 2, "client_rank": 4}, "attacker"),
    ({"cheat": 1, "games": 2, "client_rank": 1}, "cheater"),
    ({"scan": 1, "games": 3, "client_rank": 1}, "prober"),
    ({"client_rank": 4}, "bot"),
    ({"client_rank": 3, "games": 2}, "bot"),           # 用程式在玩遊戲也算自動化
    ({"client_rank": 2}, "crawler"),
    ({"client_rank": 1, "games": 1}, "player"),
    ({"client_rank": 1}, "visitor"),
    ({}, "visitor"),
])
def test_classify_visitor(stats, label):
    assert visitors.classify_visitor(stats) == label


def ev(ip, path="/", category="normal", rules=(), ua=BROWSER, env="prod", status=200, ts="2026-12-16T01:00:00.000Z",
       client_type=None):
    hp = {"category": category, "rules": list(rules)}
    if client_type:
        hp["client_type"] = client_type
    return {"@timestamp": ts, "source": {"ip": ip}, "url": {"path": path}, "labels": {"env": env},
            "http": {"response": {"status_code": status}}, "user_agent": {"original": ua}, "honeypot": hp}


def test_summarize_groups_by_env_and_ip():
    events = [
        ev("1.1.1.1", "/api/game/start", client_type="browser"),
        ev("1.1.1.1", "/api/order/submit", client_type="browser"),
        ev("1.1.1.1", "/api/order/submit", status=404, category="cheat", rules=["unknown_order"],
           client_type="browser", ts="2026-12-16T02:00:00.000Z"),
        ev("2.2.2.2", "/.env", category="scan", ua="curl/8.5.0"),          # 舊 log：沒有 client_type，由 UA 判斷
        ev("3.3.3.3", "/api/game/start"),
        ev("3.3.3.3", "/api/game/start", env="test"),
        ev("4.4.4.4", "/staff/login", category="attack", rules=["login_attempt"], ua="Mozilla/5.0 (compatible; Hydra)"),
    ]
    rows = {(r["env"], r["ip"]): r for r in visitors.summarize(events)}
    a = rows[("prod", "1.1.1.1")]
    assert (a["label"], a["requests"], a["games"], a["orders"], a["cheat"]) == ("cheater", 3, 1, 1, 1)
    assert a["last_seen"] == "2026-12-16T02:00:00.000Z"
    assert rows[("prod", "2.2.2.2")]["label"] == "prober" and rows[("prod", "2.2.2.2")]["client"] == "script"
    assert rows[("prod", "3.3.3.3")]["label"] == "player"
    assert rows[("test", "3.3.3.3")]["label"] == "player"        # 不同環境分開算
    h = rows[("prod", "4.4.4.4")]
    assert (h["label_zh"], h["logins"], h["client"]) == ("攻擊者", 1, "scanner")


def test_rules_match_painless_pipeline():
    """Painless 版本的標籤與中文名稱要跟 Python 版本一樣（防止只改一邊）。"""
    source = json.loads((ROOT / "elk" / "setup" / "visitors" / "label-pipeline.json").read_text(encoding="utf-8"))
    script = next(p["script"]["source"] for p in source["processors"] if "script" in p)
    for code, zh in visitors.LABEL_ZH.items():
        assert f"'{code}': '{zh}'" in script
    order = [script.index(f"code = '{c}'") for c in visitors.LABEL_ZH]
    assert order == sorted(order), "Painless 的判斷順序要跟 classify_visitor 一樣"


def test_simulated_logs_end_to_end(tmp_path):
    """用 simulate.py 的情境跑一次：正常玩家要被標成 player，不能被誤判。"""
    import subprocess
    import sys
    subprocess.run([sys.executable, str(ROOT / "elk" / "tools" / "simulate.py"), "--out", str(tmp_path),
                    "--seed", "3", "--rounds", "2"], check=True, capture_output=True)
    rows = visitors.summarize(visitors.read_events([str(tmp_path / "*.ndjson")]))
    by_ip = {r["ip"]: r["label"] for r in rows}
    assert set(by_ip.values()) == set(visitors.LABEL_ZH)          # 七種標籤都出現
    assert [by_ip[ip] for ip in ("8.8.8.8", "1.1.1.1", "9.9.9.9")] == ["player"] * 3   # 正常玩家沒被誤判


def test_transform_scripts_guard_missing_fields():
    """舊索引可能沒有新欄位，script 讀 doc[...] 前要先 containsKey，否則 Transform 會 failed。"""
    import re
    transform = json.loads((ROOT / "elk" / "setup" / "visitors" / "transform.json").read_text(encoding="utf-8"))
    sources = []

    def walk(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key == "source" and isinstance(value, str) and "doc[" in value:
                    sources.append(value)
                else:
                    walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(transform)
    assert len(sources) == 7
    for source in sources:
        for field in set(re.findall(r"doc\['([^']+)'\]", source)):
            assert f"doc.containsKey('{field}')" in source, field
