import pytest

import config
import game
from app import create_app


@pytest.fixture
def t(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "LOG_DIR", tmp_path)
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setitem(config.LEVELS, 1, {**config.LEVELS[1], "menu": ["招牌牛堡"]})
    now = [1000.0]
    monkeypatch.setattr(game, "clock", lambda: now[0])
    client = create_app().test_client()
    gid = client.post("/api/game/start").json["game_id"]

    def call(path, wait=0, **data):
        now[0] += wait
        return client.post(f"/api/{path}", json={"game_id": gid, **data}).json

    return call


def last_rules():
    path = next(config.LOG_DIR.glob("events-*.ndjson"))
    import json
    return json.loads(path.read_text(encoding="utf-8").strip().split("\n")[-1])["honeypot"]["rules"]


def serve(t, wait=3, **extra):
    order = t("order/new")
    body = {"order_id": order["order_id"], "steps": order["steps"], "tips": 5, "cook_time": 5, **extra}
    return order, body, t("order/submit", wait=wait, **body)


def tick(t, wait):
    """只讓時間往前走、不影響遊戲狀態的請求。"""
    t("cook/discard", wait=wait, batch_id="tick")


def cook(t, wait=5):
    batch = t("cook/start", item="牛肉")["batch_id"]
    t("cook/lift", wait=wait, batch_id=batch)


def test_normal_then_replay(t):
    cook(t)
    _, body, result = serve(t)
    assert (result["result"], result["coins"]) == ("ok", 44) and last_rules() == []
    t("order/submit", **body)
    assert last_rules() == ["replay"]
    assert t("game/finish", score=44)["score"] == 44 and last_rules() == []


def test_undercooked(t):
    cook(t, wait=0)
    assert last_rules() == ["undercooked"]


def test_cheats(t):
    _, _, result = serve(t, wait=0, tips=999999)
    assert result["result"] == "ok"
    assert last_rules() == ["abnormal_value", "too_fast", "no_stock"]


def test_expired_stock(t):
    cook(t)
    tick(t, 121)   # 第1關牛肉保溫 120 秒
    serve(t)
    assert last_rules() == ["no_stock"]


def test_wrong_dish_pays_less(t):
    _, _, result = serve(t, steps=["麵包頭", "黃醬", "紅醬"], tips=20)
    assert (result["result"], result["coins"]) == ("wrong", 9)
    _, _, result = serve(t, steps=[])
    assert result["coins"] == 0


def test_pacing_and_timeout(t):
    first, second = t("order/new"), t("order/new")
    assert first["patience"] == 60 and "order_id" in second
    assert t("order/new")["wait"] == 30
    result = t("order/submit", wait=61, order_id=first["order_id"], steps=first["steps"])
    assert result["result"] == "timeout" and last_rules() == []


def test_rush_starts_and_ends(t):
    for _ in range(4):
        cook(t)
        _, _, result = serve(t)
    assert result["rush"] is True
    for _ in range(2):
        tick(t, 3)
        _, _, result = serve(t, steps=[])
    assert result["rush"] is False


def test_apology_penalty(t):
    cook(t)
    serve(t)
    order = t("order/new", wait=3)
    result = t("order/new", wait=61)
    assert order["order_id"] in result["expired"] and result["score"] == 44 - 11
    assert t("game/finish", score=33)["score"] == 33 and last_rules() == []


def test_rush_bonus_and_patience(t):
    for _ in range(4):
        cook(t)
        serve(t)
    cook(t)
    order, _, result = serve(t)
    assert order["patience"] == 30 and result["coins"] == 63


def test_speedup_after_correct_order(t):
    cook(t)
    serve(t)
    t("order/new")  # 第 2 張（開局給 2 張）
    assert t("order/new")["wait"] == pytest.approx(30 - 39 / 100 * 5, abs=0.01)


def test_wrong_fryer_zone_is_bad_not_cheat(t):
    batch = t("cook/start", item="雞排", zone="薯條")["batch_id"]
    result = t("cook/lift", wait=6, batch_id=batch)
    assert (result["result"], result["count"]) == ("bad", 6) and last_rules() == []  # 第1關還能用
    batch = t("cook/start", item="雞排", zone="雞排")["batch_id"]
    assert t("cook/lift", wait=6, batch_id=batch)["count"] == 6


def test_grill_zone(t):
    batch = t("cook/start", item="牛肉", zone="煎台")["batch_id"]
    assert t("cook/lift", wait=5, batch_id=batch)["result"] == "ok"


def test_burned_beef_causes_complaint(t):
    batch = t("cook/start", item="牛肉", zone="煎台")["batch_id"]
    lifted = t("cook/lift", wait=5 + 6, batch_id=batch)
    assert (lifted["result"], lifted["count"]) == ("burned", 6)
    order, body, result = serve(t)
    assert (result["result"], result["coins"], result["defects"]) == ("complaint", 0, ["burned"])
    assert last_rules() == []                      # 失誤不是作弊
    t("order/new")
    assert t("order/new")["wait"] == 30 + 4        # 進單變慢


def test_early_lift_by_choice_is_raw_not_cheat(t):
    batch = t("cook/start", item="牛肉", zone="煎台")["batch_id"]
    lifted = t("cook/lift", wait=1, batch_id=batch, early=True)
    assert (lifted["result"], lifted["count"]) == ("raw", 6) and last_rules() == []
    _, _, result = serve(t)
    assert result["result"] == "complaint" and result["defects"] == ["raw"]


def test_early_lift_without_flag_is_cheat_and_decoy(t):
    batch = t("cook/start", item="牛肉", zone="煎台")["batch_id"]
    lifted = t("cook/lift", wait=1, batch_id=batch)
    assert lifted["result"] == "ok" and last_rules() == ["undercooked"]
    _, _, result = serve(t)
    assert result["result"] == "complaint"


def test_discard_defective_then_serve_good(t):
    bad = t("cook/start", item="牛肉", zone="煎台")["batch_id"]
    t("cook/lift", wait=11, batch_id=bad)
    assert t("cook/discard", batch_id=bad)["result"] == "ok" and last_rules() == []
    cook(t)
    _, _, result = serve(t)
    assert result["result"] == "ok"


def test_discard_unknown_batch(t):
    t("cook/discard", batch_id="nope")
    assert last_rules() == ["unknown_order"]


def test_after_time_up_polling_and_finish_are_not_cheat(t):
    """分頁切到背景、時間到了才送的要訂單和結算是正常的；結束後出餐才算作弊。"""
    order = t("order/new")
    over = t("order/new", wait=config.level(1)["seconds"] + 60)
    assert over["over"] is True and "order_id" not in over and last_rules() == []
    t("game/finish", score=over["score"])
    assert last_rules() == []
    t("order/submit", order_id=order["order_id"], steps=order["steps"])
    assert "expired_game" in last_rules()
