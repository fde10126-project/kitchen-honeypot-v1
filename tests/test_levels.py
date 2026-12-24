"""第2關以後的機制：多餐點訂單、套餐、排隊客人、兩段進單間隔、連續完成獎勵、結算倍率、各關排行榜。"""
import json
import random

import pytest

import config
import db
import game
from app import create_app


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "LOG_DIR", tmp_path)
    monkeypatch.setattr(config, "DB_PATH", tmp_path / "t.db")
    now = [1000.0]
    monkeypatch.setattr(game, "clock", lambda: now[0])
    random.seed(7)
    return monkeypatch, now


def start(env, level, **overrides):
    monkeypatch, now = env
    monkeypatch.setitem(config.LEVELS, level, {**config.LEVELS[level], **overrides})
    client = create_app().test_client()
    gid = client.post("/api/game/start", json={"level": level}).json["game_id"]

    def call(path, wait=0, **data):
        now[0] += wait
        return client.post(f"/api/{path}", json={"game_id": gid, **data}).json

    call.client, call.gid = client, gid
    return call


def last_rules():
    path = next(config.LOG_DIR.glob("events-*.ndjson"))
    return json.loads(path.read_text(encoding="utf-8").strip().split("\n")[-1])["honeypot"]["rules"]


def stock_up(t, items=("牛肉", "牛肉", "薯條", "雞塊")):
    for item in items:
        batch = t("cook/start", item=item, zone=config.COOK_ZONE[item])["batch_id"]
        t("cook/lift", wait=config.COOK[item][0], batch_id=batch)


def deliver(t, order, wait=5, **extra):
    body = {"order_id": order["order_id"], "items": [i["steps"] for i in order["items"]],
            "tips": 0, "cook_time": 5, **extra}
    return t("order/submit", wait=wait, **body)


def test_combo_order_correct_and_normal(env):
    t = start(env, 4, mix={"combo": 1.0}, menu=["招牌牛堡", "薯條"])
    stock_up(t)
    order = t("order/new")
    assert order["item"] == "招牌牛堡套餐" and [i["name"] for i in order["items"]] == ["招牌牛堡", "薯條"]
    assert order["coins"] == 39 + (25 - 15) and order["patience"] == 90     # 套餐配薯條：薯條價 −15
    result = deliver(t, order)
    assert (result["result"], result["coins"]) == ("ok", 49) and last_rules() == []


def test_combo_prices_and_nugget_main(env):
    t = start(env, 4, mix={"combo": 1.0}, menu=["招牌牛堡", "薯條", "雞塊"], max_open=50, patience=999.0)
    seen = {}
    for _ in range(40):
        order = t("order/new", wait=30)
        if "order_id" in order:
            seen[order["item"]] = ([i["name"] for i in order["items"]], order["coins"])
    assert seen["雞塊套餐"] == (["雞塊", "薯條"], 40 + 10)
    assert seen["招牌牛堡套餐"][1] in (39 + 10, 39 + 15)                      # 配薯條 +10、配雞塊 +15


def test_combo_items_in_any_order(env):
    t = start(env, 4, mix={"combo": 1.0}, menu=["招牌牛堡", "薯條"])
    stock_up(t)
    order = t("order/new")
    items = [i["steps"] for i in order["items"]][::-1]
    result = t("order/submit", wait=5, order_id=order["order_id"], items=items, tips=0, cook_time=5)
    assert result["result"] == "ok" and last_rules() == []


def test_missing_item_pays_part(env):
    t = start(env, 4, mix={"combo": 1.0}, menu=["招牌牛堡", "薯條"])
    stock_up(t)
    order = t("order/new")
    result = t("order/submit", wait=5, order_id=order["order_id"], items=[order["items"][0]["steps"]],
               tips=0, cook_time=5)
    assert (result["result"], result["coins"]) == ("wrong", int(39 * 0.5)) and last_rules() == []


def test_multi_item_order_up_to_five(env):
    t = start(env, 5, mix={"multi": 1.0})
    for _ in range(20):
        order = t("order/new", wait=6)
        if "order_id" in order:
            assert 2 <= len(order["items"]) <= config.MAX_ORDER_ITEMS
            assert order["patience"] == 120                   # 困難：不隨餐點數增加
            assert order["coins"] == sum(i["coins"] for i in order["items"])


def test_big_burger_two_part_recipe(env):
    t = start(env, 4, mix={"single": 1.0}, menu=["三層巨堡"])
    stock_up(t, ("牛肉",))
    order = t("order/new")
    assert order["items"][0]["steps"][4:6] == ["牛肉", "大麵包底"] and config.STACK_STEP in order["steps"]
    result = deliver(t, order)
    assert result["result"] == "ok" and last_rules() == []


def test_two_tier_arrival_gaps(env):
    t = start(env, 4, mix={"single": 1.0}, menu=["薯條"], patience=999.0, rush=False)
    first, second = t("order/new"), t("order/new")
    assert "order_id" in first and "order_id" in second
    gaps = []
    for _ in range(6):
        r = t("order/new", wait=30 if not gaps else gaps[-1] + 0.1)
        gaps.append(r["next_in"])
    low, high = config.LEVELS[4]["gap_low"], config.LEVELS[4]["gap_high"]
    assert low[0] <= gaps[0] <= low[1]          # 第 3 張：場上未滿 4 張
    assert high[0] <= gaps[-1] <= high[1]       # 之後場上已有 4 張以上


def test_queue_when_full_then_customer_leaves(env):
    t = start(env, 4, mix={"single": 1.0}, menu=["薯條"], max_open=2, patience=500.0)
    t("order/new"), t("order/new")
    r = t("order/new", wait=10)                 # 場上 2 張已滿：新客人排隊
    assert "order_id" not in r and len(r["queue"]) == 1
    r = t("order/new", wait=121)                # 排超過 120 秒
    assert r["lost"] >= 1 and last_rules() == []


def test_queue_customer_orders_when_slot_frees(env):
    t = start(env, 4, mix={"single": 1.0}, menu=["薯條"], max_open=2, patience=500.0)
    stock_up(t, ("薯條",))
    first = t("order/new")
    t("order/new")
    t("order/new", wait=10)
    deliver(t, first, wait=1)
    promoted = t("order/new")
    assert "order_id" in promoted and promoted["queue"] == []


def test_streak_bonus(env):
    t = start(env, 4, mix={"single": 1.0}, menu=["薯條"], max_open=20, rush=False)
    paid = []
    for _ in range(5):
        stock_up(t, ("薯條",))
        order = t("order/new", wait=30)
        paid.append(deliver(t, order)["order_bonus"])
    assert paid == [0, 0, 1, 2, 3]
    order = t("order/new", wait=30)
    result = t("order/submit", wait=5, order_id=order["order_id"], items=[["麵包頭"]], tips=0, cook_time=5)
    assert result["bonus"] == 0 and result["chain"] == 0     # 3 − 3 = 0
    stock_up(t, ("薯條",))
    order = t("order/new", wait=30)
    assert deliver(t, order)["order_bonus"] == 0              # 扣到 0：要重新連續 3 單


def test_streak_bonus_timeout_penalty_never_negative(env):
    t = start(env, 4, mix={"single": 1.0}, menu=["薯條"], max_open=20, rush=False)
    for _ in range(4):
        stock_up(t, ("薯條",))
        deliver(t, t("order/new", wait=30))
    t("order/new", wait=30)
    r = t("order/new", wait=100)                              # 逾時（訂單 90 秒）
    assert r["bonus"] == 0 and r["expired"]


def test_no_streak_bonus_in_level_3(env):
    t = start(env, 3, mix={"single": 1.0}, menu=["薯條"], max_open=20, rush=False)
    for _ in range(4):
        stock_up(t, ("薯條",))
        result = deliver(t, t("order/new", wait=30))
    assert result["order_bonus"] == 0 and result["coins"] == 25


def test_rush_threshold_grows_with_items(env):
    t = start(env, 5, mix={"combo": 1.0}, menu=["招牌牛堡", "薯條"], max_open=20)
    for _ in range(4):
        stock_up(t, ("牛肉", "薯條"))
        order = t("order/new", wait=30)
        result = deliver(t, order, wait=38)    # 套餐門檻 30 + 10 = 40 秒
    assert result["rush"] is True


def test_final_multiplier_and_board_per_level(env):
    t = start(env, 5, mix={"single": 1.0}, menu=["薯條"])
    stock_up(t, ("薯條",))
    deliver(t, t("order/new"))
    score = t("order/new")["score"]
    done = t("game/finish", wait=config.LEVELS[5]["seconds"], score=score)
    assert done["final"] == int(done["score"] * 1.5) and done["multiplier"] == 1.5 and last_rules() == []
    rank = t.client.post("/api/leaderboard", json={"game_id": t.gid, "shop_name": "快手"}).json
    assert rank["score"] == done["final"] and rank["rank"] == 1
    assert t.client.get("/api/leaderboard?level=5").json["entries"][0]["shop_name"] == "快手"
    assert t.client.get("/api/leaderboard?level=1").json["entries"] == []


def test_pie_has_own_fryer_zone(env):
    t = start(env, 2)
    batch = t("cook/start", item="派", zone="派")["batch_id"]
    lifted = t("cook/lift", wait=10, batch_id=batch)
    assert (lifted["result"], lifted["count"]) == ("ok", 4) and last_rules() == []


def test_old_orders_without_items_still_work(env):
    t = start(env, 1, menu=["薯條"])
    stock_up(t, ("薯條",))
    order = t("order/new")
    with db.connect() as conn:
        conn.execute("UPDATE orders SET items=NULL, coins=0 WHERE id=?", (order["order_id"],))
    result = t("order/submit", wait=5, order_id=order["order_id"], steps=["薯條"], tips=0, cook_time=5)
    assert result["result"] == "ok" and result["coins"] == 25
