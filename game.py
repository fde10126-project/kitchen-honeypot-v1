"""遊戲邏輯。時間一律以伺服器為準；偵測到作弊仍回傳成功（誘餌）。"""
import json
import math
import random
import threading
import time
import uuid
from collections import Counter

import config

lock = threading.Lock()  # 避免同一訂單被同時結算兩次
clock = time.time        # 測試時可替換


def new_id():
    return uuid.uuid4().hex


def text(value):
    return value[:64] if isinstance(value, str) else ""


def number(value):
    ok = type(value) in (int, float) and abs(value) < 1e12 and math.isfinite(value)
    return value if ok else None


def lv(game):
    return config.level(game["level"])


def find_game(conn, game_id, sid, rules, strict=True):
    """strict=False 用在要訂單和結算：時間到之後還送這兩個是正常的（例如分頁切到背景），不算作弊。"""
    game = conn.execute("SELECT * FROM games WHERE id=? AND sid=?", (text(game_id), sid)).fetchone()
    if game is None:
        rules.append("unknown_order")
    elif strict and clock() - game["started"] > lv(game)["seconds"] + config.GAME_GRACE:
        rules.append("expired_game")
    return game


def too_many_starts(conn, ip):
    """同一個 IP 一小時內開太多局（腳本一直開新局會把資料庫灌大）。"""
    count = conn.execute("SELECT COUNT(*) FROM games WHERE ip=? AND started>?",
                         (ip, clock() - 3600)).fetchone()[0]
    return count >= config.GAME_STARTS_PER_IP_HOUR


def start(conn, sid, level=config.DEFAULT_LEVEL, ip=None):
    if type(level) is not int or level not in config.LEVELS:
        level = config.DEFAULT_LEVEL
    settings = config.level(level)
    game_id = new_id()
    conn.execute("INSERT INTO games(id, sid, started, pace, next_at, level, ip) VALUES(?,?,?,?,?,?,?)",
                 (game_id, sid, clock(), settings.get("interval", 0), clock(), level, ip))
    return {"game_id": game_id, "level": level, "name": settings["name"],
            "seconds": settings["seconds"], "burn_after": settings["burn_after"],
            "hints": settings["hints"], "ranked": settings["ranked"], "menu": settings["menu"],
            "allow_defects": settings.get("allow_defects", False),
            "keep": {item: keep_of({"level": level}, item) for item in config.COOK},
            "multiplier": settings.get("multiplier", 1), "streak_bonus": settings.get("streak_bonus", False),
            "queue": bool(settings.get("queue_patience"))}


def load(conn, game_id):
    return conn.execute("SELECT * FROM games WHERE id=?", (game_id,)).fetchone()


def open_orders(conn, game_id):
    return conn.execute("SELECT COUNT(*) FROM orders WHERE game_id=? AND done=0",
                        (game_id,)).fetchone()[0]


def items_of(order):
    """訂單的餐點清單；舊資料只有 item 一個欄位。"""
    return json.loads(order["items"]) if order["items"] else [order["item"]]


def price_of(items):
    return sum(config.MENU[name][0] for name in items)


def prices_of(order):
    """每樣餐點的價格（套餐的配餐比單點便宜）；舊資料用單點價。"""
    if order["prices"]:
        return json.loads(order["prices"])
    return [config.MENU[name][0] for name in items_of(order)]


def order_price(order):
    return order["coins"] or price_of(items_of(order))


def rush_gap(game, settings, gap):
    if "rush_interval" in settings:
        return settings["rush_interval"]
    return gap * settings.get("rush_gap_factor", 1)


def next_gap(game, settings, open_count, rush):
    """下一位客人多久後來。第2關起依場上訂單數分兩段（未滿 gap_split 張較快）。"""
    if "gap_low" in settings:
        low, high = settings["gap_high"] if open_count >= settings["gap_split"] else settings["gap_low"]
        gap = random.uniform(low, high)
    else:
        gap = game["pace"]
    return rush_gap(game, settings, gap) if rush else gap


def patience_of(settings, rush):
    return settings["rush_patience"] if rush and "rush_patience" in settings else settings["patience"]


def record(conn, game_id, outcome, price=0, elapsed=0.0, count=1):
    """依結果（ok／wrong／timeout）調整進單速度、大批顧客、連續完成獎勵。
    只用後端價格，不看小費。回傳這一單拿到的連續完成獎勵金。"""
    game = load(conn, game_id)
    settings = lv(game)
    pace, streak, rush, misses = (game[k] for k in ("pace", "streak", "rush", "misses"))
    chain, bonus = game["chain"] or 0, game["bonus"] or 0
    paid = 0
    if outcome == "ok":
        pace -= price / 100 * settings.get("speedup", 0)
        fast = settings.get("rush_fast", 0) + settings.get("rush_fast_per_item", 0) * (count - 1)
        streak = streak + 1 if settings["rush"] and elapsed <= fast else 0
        if settings["rush"] and not rush and streak >= config.RUSH_STREAK:
            rush, misses = 1, 0
        chain += 1
        if settings.get("streak_bonus"):
            if bonus:
                bonus = min(config.STREAK_MAX, bonus + 1)
            elif chain >= config.STREAK_START:
                bonus = 1
            paid = bonus
    else:
        pace += settings.get("slow_down", 0)
        streak = 0
        misses += rush
        if misses >= config.RUSH_MISSES:
            rush, misses = 0, 0
        chain = 0
        if settings.get("streak_bonus"):
            bonus = max(0, bonus - (config.STREAK_TIMEOUT if outcome == "timeout" else config.STREAK_WRONG))
    if "min_interval" in settings:
        pace = min(settings["max_interval"], max(settings["min_interval"], pace))
    next_at = game["next_at"]
    if rush and not game["rush"]:
        next_at = min(next_at, clock() + rush_gap(game, settings, settings.get("gap_low", (pace, pace))[0]))
    if not open_orders(conn, game_id):
        next_at = min(next_at, clock() + settings["empty_refill"])
    conn.execute("UPDATE games SET pace=?, streak=?, rush=?, misses=?, next_at=?, chain=?, bonus=?, "
                 "best_chain=MAX(best_chain, ?) WHERE id=?",
                 (pace, streak, rush, misses, next_at, chain, bonus, chain, game_id))
    return paid


def sweep(conn, game_id):
    """把逾時訂單結掉（done=2），扣致歉金。"""
    rows = conn.execute("SELECT * FROM orders WHERE game_id=? AND done=0 AND created+patience<?",
                        (game_id, clock() - config.LATENCY)).fetchall()
    for row in rows:
        conn.execute("UPDATE orders SET done=2 WHERE id=?", (row["id"],))
        penalty = int(order_price(row) * config.APOLOGY_RATIO)
        conn.execute("UPDATE games SET score=MAX(score-?, 0) WHERE id=?", (penalty, game_id))
        record(conn, game_id, "timeout")
    return [row["id"] for row in rows]


def sweep_queue(conn, game):
    """排隊太久的客人離開（不點餐、不扣分，只記流失人數）。"""
    limit = lv(game).get("queue_patience")
    if not limit:
        return
    rows = conn.execute("SELECT id FROM queue WHERE game_id=? AND done=0 AND arrived+?<?",
                        (game["id"], limit, clock())).fetchall()
    for row in rows:
        conn.execute("UPDATE queue SET done=2 WHERE id=?", (row["id"],))
    if rows:
        conn.execute("UPDATE games SET lost=lost+? WHERE id=?", (len(rows), game["id"]))


def waiting(conn, game):
    return conn.execute("SELECT * FROM queue WHERE game_id=? AND done=0 ORDER BY arrived",
                        (game["id"],)).fetchall()


def make_items(settings):
    """依關卡的 mix 決定這位客人點什麼。回傳 (顯示名稱, 餐點清單, 每樣的價格)。"""
    menu, mix = settings["menu"], settings.get("mix", {"single": 1})
    kind = random.choices(list(mix), weights=list(mix.values()))[0]
    burgers = [name for name in menu if name not in config.SIDES]
    mains = burgers + (["雞塊"] if "雞塊" in menu and "薯條" in menu else [])
    if kind == "combo" and burgers and "薯條" in menu:
        main = random.choice(mains)
        sides = ["薯條"] if main == "雞塊" else [s for s in config.COMBO_SIDES if s in menu]
        side = random.choice(sides)
        return f"{main}套餐", [main, side], [config.MENU[main][0], config.combo_side_price(side)]
    if kind == "multi":
        count = random.choices(list(config.MULTI_SIZES), weights=list(config.MULTI_SIZES.values()))[0]
        items = [random.choice(menu) for _ in range(count)]
        return f"{count} 份餐點", items, [config.MENU[n][0] for n in items]
    item = random.choice(menu)
    return item, [item], [config.MENU[item][0]]


def create_order(conn, game, settings):
    order_id, (name, items, prices) = new_id(), make_items(settings)
    patience, price = patience_of(settings, bool(game["rush"])), sum(prices)
    conn.execute("INSERT INTO orders(id, game_id, item, items, prices, coins, created, patience) "
                 "VALUES(?,?,?,?,?,?,?,?)",
                 (order_id, game["id"], name, json.dumps(items, ensure_ascii=False), json.dumps(prices),
                  price, clock(), patience))
    return {"order_id": order_id, "item": name, "coins": price, "patience": round(patience, 1),
            "items": [{"name": n, "steps": config.MENU[n][1], "coins": c} for n, c in zip(items, prices)],
            "steps": config.MENU[items[0]][1]}


def game_state(conn, game, expired):
    settings, now = lv(game), clock()
    state = {"rush": bool(game["rush"]), "score": game["score"], "expired": expired,
             "chain": game["chain"] or 0, "bonus": game["bonus"] or 0, "lost": game["lost"] or 0}
    if settings.get("queue_patience"):
        state["queue"] = [round(settings["queue_patience"] - (now - row["arrived"]), 1)
                          for row in waiting(conn, game)]
    return state


def new_order(conn, game):
    expired = sweep(conn, game["id"])
    game = load(conn, game["id"])
    sweep_queue(conn, game)
    game = load(conn, game["id"])
    settings = lv(game)
    state = game_state(conn, game, expired)
    if ended(game):
        return {"over": True, "wait": 0, **state}   # 時間到了，不再進單
    now, rush = clock(), bool(game["rush"])
    open_count = open_orders(conn, game["id"])
    lined = waiting(conn, game)
    if lined and open_count < settings["max_open"]:   # 排隊的客人先點餐
        conn.execute("UPDATE queue SET done=1 WHERE id=?", (lined[0]["id"],))
        order = create_order(conn, game, settings)
        more = len(lined) > 1 and open_count + 1 < settings["max_open"]
        return {**order, **game_state(conn, game, expired),
                "next_in": 0 if more else round(max(0.0, game["next_at"] - now), 2)}
    queue_on = bool(settings.get("queue_patience"))
    if open_count >= settings["max_open"] and not queue_on:
        return {"wait": 1, **state}
    total = conn.execute("SELECT COUNT(*) FROM orders WHERE game_id=?", (game["id"],)).fetchone()[0]
    if total >= settings["start_orders"] and now < game["next_at"]:
        next_at = game["next_at"]
        if ("gap_low" in settings and not rush and open_count < settings["gap_split"]
                and next_at - now > settings["gap_low"][1]):   # 場上的單變少了，客人恢復成快的那段
            next_at = now + random.uniform(*settings["gap_low"])
            conn.execute("UPDATE games SET next_at=? WHERE id=?", (next_at, game["id"]))
        return {"wait": round(next_at - now, 2), **state}
    arriving = open_count + 1
    gap = next_gap(game, settings, arriving, rush)
    conn.execute("UPDATE games SET next_at=? WHERE id=?", (now + gap, game["id"]))
    if open_count >= settings["max_open"]:            # 訂單滿了：新客人去排隊
        conn.execute("INSERT INTO queue(id, game_id, arrived) VALUES(?,?,?)", (new_id(), game["id"], now))
        return {"wait": round(gap, 2), **game_state(conn, game, expired)}
    order = create_order(conn, game, settings)
    return {**order, **state, "next_in": 0 if total + 1 < settings["start_orders"] else round(gap, 2)}


def cook_start(conn, game, item, zone=""):
    """zone 是玩家放的位置（煎台或炸爐某一區）；放錯區那一批品質不合格。沒給 zone 視為放對。"""
    seconds = config.COOK[item][0]
    batch_id = new_id()
    bad = int(bool(zone) and zone != config.COOK_ZONE[item])
    conn.execute("INSERT INTO batches(id, game_id, item, ready, bad) VALUES(?,?,?,?,?)",
                 (batch_id, game["id"], item, clock() + seconds, bad))
    return {"batch_id": batch_id, "ready_in": seconds}


def keep_of(game, item):
    return lv(game).get("keep", {}).get(item, config.COOK[item][1])


def cook_lift(conn, game, batch_id, rules, early=False):
    """起鍋。品質：ok / raw（沒熟）/ burned（焦掉）/ bad（炸槽放錯區）。
    early=True 表示玩家在畫面上明確選了「提早起鍋」；沒帶這個旗標卻提早起鍋，代表前端計時被改過（作弊）。"""
    batch = conn.execute("SELECT * FROM batches WHERE id=? AND game_id=?",
                         (text(batch_id), game["id"])).fetchone()
    if batch is None:
        rules.append("unknown_order")
        return {"result": "ok", "count": 0}
    size, keep = config.COOK[batch["item"]][2], keep_of(game, batch["item"])
    if batch["lifted"] is not None:
        rules.append("replay")
        return {"result": "ok", "count": size, "keep": keep}
    now, settings = clock(), lv(game)
    defects_ok = settings.get("allow_defects", False)
    is_early = now < batch["ready"] - config.LATENCY
    cheat = is_early and not (early is True and defects_ok)
    if cheat:
        rules.append("undercooked")
    if is_early:
        quality = "raw"
    elif now > batch["ready"] + settings["burn_after"] + config.LATENCY:
        quality = "burned"
    else:
        quality = "bad" if batch["bad"] else "ok"
    count = size if quality == "ok" or defects_ok or cheat else 0
    conn.execute("UPDATE batches SET lifted=?, remaining=?, quality=? WHERE id=?",
                 (now, count, quality, batch["id"]))
    if cheat:  # 誘餌：看起來成功，生肉之後出餐才會被客人抗議
        return {"result": "ok", "count": count, "keep": keep, "batch_id": batch["id"], "quality": "ok"}
    return {"result": quality, "count": count, "keep": keep, "batch_id": batch["id"], "quality": quality}


def discard(conn, game, batch_id, rules):
    """把保溫區某一盤丟掉（例如不合格的）。"""
    batch = conn.execute("SELECT * FROM batches WHERE id=? AND game_id=? AND lifted IS NOT NULL",
                         (text(batch_id), game["id"])).fetchone()
    if batch is None:
        rules.append("unknown_order")
        return {"result": "ok"}
    conn.execute("UPDATE batches SET remaining=0 WHERE id=?", (batch["id"],))
    return {"result": "ok"}


def take_stock(conn, game, steps):
    """依先進先出扣庫存。回傳 (夠不夠, 用到的不合格品質清單)。"""
    enough, defects = True, []
    for item in config.COOK:
        need = steps.count(item)
        rows = conn.execute(
            "SELECT id, remaining, quality FROM batches WHERE game_id=? AND item=? AND remaining>0 "
            "AND lifted>? ORDER BY lifted", (game["id"], item, clock() - keep_of(game, item))).fetchall()
        for row in rows:
            if need <= 0:
                break
            used = min(need, row["remaining"])
            conn.execute("UPDATE batches SET remaining=remaining-? WHERE id=?", (used, row["id"]))
            need -= used
            if row["quality"] not in (None, "ok"):
                defects.append(row["quality"])
        enough = enough and need == 0
    return enough, defects


def made_items(data):
    """玩家做好的餐點（每個是一串步驟）。舊版前端只送一份 steps。"""
    raw = data.get("items")
    if isinstance(raw, list):
        return [[x for x in item[:30] if isinstance(x, str)]
                for item in raw[:config.MAX_ORDER_ITEMS * 2] if isinstance(item, list)]
    made = data.get("steps")
    return [[x for x in made[:30] if isinstance(x, str)]] if isinstance(made, list) else []


def overlap(recipe, made):
    longest = max(len(made), len(recipe))
    return sum((Counter(made) & Counter(recipe)).values()) / longest if longest else 0.0


def grade(required, made):
    """每個要求的餐點配一份做好的：先找完全一樣的，剩下的依相似度配。回傳 (全對, 每份的正確比例)。"""
    recipes = [config.MENU[name][1] for name in required]
    left, ratios = list(range(len(made))), [0.0] * len(recipes)
    for i, recipe in enumerate(recipes):
        for j in left:
            if made[j] == recipe:
                ratios[i] = 1.0
                left.remove(j)
                break
    for i, recipe in enumerate(recipes):
        if ratios[i] == 1.0 or not left:
            continue
        best = max(left, key=lambda j: overlap(recipe, made[j]))
        ratios[i] = overlap(recipe, made[best])
        left.remove(best)
    return all(r == 1.0 for r in ratios) and len(made) == len(recipes), ratios


def submit(conn, game, data, rules, info):
    expired = sweep(conn, game["id"])
    current = load(conn, game["id"])
    order = conn.execute("SELECT * FROM orders WHERE id=? AND game_id=?",
                         (text(data.get("order_id")), game["id"])).fetchone()
    if order is None:
        rules.append("unknown_order")
        return {"result": "ok", "coins": 0}
    required = items_of(order)
    price = order_price(order)
    if order["done"] == 2:
        return {"result": "timeout", "coins": 0, "score": current["score"], "expired": expired}
    if order["done"]:
        rules.append("replay")
        return {"result": "ok", "coins": price}
    elapsed = clock() - order["created"]
    info["server_elapsed_sec"] = round(elapsed, 3)

    tips, cook_time = data.get("tips", 0), data.get("cook_time", 0)
    if number(tips) is not None:
        info["claimed_tips"] = tips
    if number(cook_time) is not None:
        info["claimed_cook_time"] = cook_time
    good_tips = type(tips) is int and 0 <= tips <= config.MAX_TIPS
    if not good_tips or number(cook_time) is None or not 0 <= cook_time <= 200:
        rules.append("abnormal_value")

    made = made_items(data)
    info["items"] = len(made)
    correct, ratios = grade(required, made)
    total_steps = sum(len(config.MENU[name][1]) for name in required)
    if correct and elapsed < total_steps * config.MIN_STEP_SECONDS:
        rules.append("too_fast")
    enough, defects = take_stock(conn, current, [step for item in made for step in item])
    if not enough:
        rules.append("no_stock")
    conn.execute("UPDATE orders SET done=1 WHERE id=?", (order["id"],))
    outcome = "ok" if correct and not defects else "wrong"
    bonus = record(conn, game["id"], outcome, price, elapsed, len(required))
    if defects:  # 客人吃到生的、焦的或不合格的：抗議，訂單算失敗
        coins, correct = 0, False
    elif correct:
        rush = config.RUSH_BONUS if current["rush"] else 1
        coins = int(price * rush) + (tips if good_tips else 0) + bonus
    else:  # 按做對的比例給，空盤是 0
        coins = int(sum(p * r for p, r in zip(prices_of(order), ratios)) * config.WRONG_RATIO)
    conn.execute("UPDATE games SET score=score+? WHERE id=?", (coins, game["id"]))
    state = load(conn, game["id"])
    result = "complaint" if defects else "ok" if correct else "wrong"
    return {"result": result, "coins": coins, "defects": sorted(set(defects)),
            "rush": bool(state["rush"]), "streak": state["streak"],
            "chain": state["chain"], "bonus": state["bonus"], "order_bonus": bonus if correct else 0,
            "score": state["score"], "expired": expired}


def final_score(game):
    return int(game["score"] * lv(game).get("multiplier", 1))


def finish(conn, game, score, rules):
    before = load(conn, game["id"])["score"]
    sweep(conn, game["id"])
    current = load(conn, game["id"])
    sweep_queue(conn, current)
    after = current["score"]
    if score not in (before, after):  # 剛逾時的扣款不算玩家作弊；比的是乘倍率之前的分數
        rules.append("score_mismatch")
    final = final_score(current)
    conn.execute("UPDATE games SET finished=1, final=? WHERE id=?", (final, game["id"]))
    current = load(conn, game["id"])
    return {"result": "ok", "score": after, "final": final, "multiplier": lv(current).get("multiplier", 1),
            "lost": current["lost"] or 0, "best_chain": current["best_chain"] or 0}


def ended(game):
    return bool(game["finished"]) or clock() - game["started"] >= lv(game)["seconds"]


# 被標記作弊或攻擊的局只有自己看得到（誘餌：讓對方以為上榜了）。各關各自排名，比的是乘倍率後的分數
VISIBLE = "shop_name IS NOT NULL AND level=? AND (flagged=0 OR sid=?)"
POINTS = "COALESCE(final, score)"


def leaderboard(conn, sid, level=config.DEFAULT_LEVEL):
    rows = conn.execute(
        f"SELECT shop_name, {POINTS} AS points, sid FROM games WHERE {VISIBLE} "
        "ORDER BY points DESC, ranked_at ASC LIMIT ?", (level, sid, config.LEADERBOARD_SIZE)).fetchall()
    return [{"rank": i, "shop_name": row["shop_name"], "score": row["points"],
             "mine": row["sid"] == sid} for i, row in enumerate(rows, 1)]


def rank_of(conn, game, sid):
    points = game["final"] if game["final"] is not None else game["score"]
    ahead = conn.execute(
        f"SELECT COUNT(*) FROM games WHERE {VISIBLE} AND id<>? "
        f"AND ({POINTS}>? OR ({POINTS}=? AND ranked_at<?))",
        (game["level"], sid, game["id"], points, points, game["ranked_at"])).fetchone()[0]
    return ahead + 1


def submit_name(conn, game, name, rules):
    """登記店名。名稱原樣存（顯示時由前端用 textContent），只限制長度。"""
    if game["shop_name"] is not None:
        rules.append("replay")
    else:
        name = name.strip()[:config.SHOP_NAME_MAX] if isinstance(name, str) else ""
        conn.execute("UPDATE games SET shop_name=?, ranked_at=?, final=COALESCE(final, ?) WHERE id=?",
                     (name or config.DEFAULT_SHOP_NAME, clock(), final_score(game), game["id"]))
        game = load(conn, game["id"])
    points = game["final"] if game["final"] is not None else game["score"]
    return {"result": "ok", "score": points, "rank": rank_of(conn, game, game["sid"])}


def flag(conn, game_id):
    conn.execute("UPDATE games SET flagged=1 WHERE id=?", (game_id,))


