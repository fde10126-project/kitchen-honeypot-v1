"""遊戲 API。"""
from flask import Blueprint, abort, g, jsonify, request, session

import config
import db
import detectors
import feedback
import game

bp = Blueprint("api", __name__, url_prefix="/api")


@bp.post("/game/start")
def start():
    data = request.get_json(silent=True)
    data = data if isinstance(data, dict) else {}
    with game.lock, db.connect() as conn:
        if game.too_many_starts(conn, request.remote_addr):
            g.rules.append("rate_limited")
            return jsonify({"error": "too_many_games"}), 429
        result = game.start(conn, session["sid"], data.get("level", config.DEFAULT_LEVEL), request.remote_addr)
    g.log_extra = {"game": {"id": result["game_id"], "level": result["level"]}}
    return jsonify(result)


def play(action):
    data = request.get_json(silent=True)
    data = data if isinstance(data, dict) else {}
    info = {key: game.text(data.get(key)) for key in ("order_id", "batch_id") if data.get(key)}
    g.log_extra = {"game": info}
    with game.lock, db.connect() as conn:
        strict = action not in ("order/new", "game/finish")
        current = game.find_game(conn, data.get("game_id"), session["sid"], g.rules, strict)
        if current is None:
            abort(404)
        info["id"] = current["id"]
        if action == "order/new":
            result = game.new_order(conn, current)
            if "order_id" in result:
                info["order_id"] = result["order_id"]
        elif action == "cook/start":
            item, zone = game.text(data.get("item")), game.text(data.get("zone"))
            if item not in config.COOK:
                abort(400)
            if zone:
                info["zone"] = zone
            result = game.cook_start(conn, current, item, zone)
            info["batch_id"] = result["batch_id"]
        elif action == "cook/lift":
            if data.get("early") is True:
                info["early"] = True
            result = game.cook_lift(conn, current, data.get("batch_id"), g.rules, data.get("early") is True)
        elif action == "cook/discard":
            result = game.discard(conn, current, data.get("batch_id"), g.rules)
        elif action == "order/submit":
            result = game.submit(conn, current, data, g.rules, info)
        else:
            result = game.finish(conn, current, data.get("score"), g.rules)
        if detectors.at_least(g.rules, "cheat"):
            game.flag(conn, current["id"])
    return jsonify(result)


@bp.get("/leaderboard")
def leaderboard():
    with db.connect() as conn:
        level = request.args.get("level", config.DEFAULT_LEVEL, type=int)
        if level not in config.LEVELS:
            level = config.DEFAULT_LEVEL
        return jsonify({"level": level, "entries": game.leaderboard(conn, session["sid"], level)})


@bp.post("/leaderboard")
def join_leaderboard():
    data = request.get_json(silent=True)
    data = data if isinstance(data, dict) else {}
    name = data.get("shop_name")
    info = {"shop_name": name[:config.MAX_FIELD_CHARS] if isinstance(name, str) else None}
    g.log_extra = {"game": info}
    with game.lock, db.connect() as conn:
        found = []  # 遊戲結束後才上榜是正常的，所以不採用 expired_game
        current = game.find_game(conn, data.get("game_id"), session["sid"], found)
        if current is None:
            g.rules += found
            abort(404)
        info["id"] = current["id"]
        if not game.ended(current) or not game.lv(current)["ranked"]:
            abort(409)  # 還在遊戲中或教學關，不能上榜
        result = game.submit_name(conn, current, name, g.rules)
        if detectors.at_least(g.rules, "cheat"):
            game.flag(conn, current["id"])
    return jsonify(result)


for name in ("order/new", "cook/start", "cook/lift", "cook/discard", "order/submit", "game/finish"):
    bp.add_url_rule(f"/{name}", name.replace("/", "_"), play,
                    methods=["POST"], defaults={"action": name})


@bp.post("/feedback")
def leave_feedback():
    data = request.get_json(silent=True)
    data = data if isinstance(data, dict) else {}
    with db.connect() as conn:
        result, status = feedback.save(conn, session["sid"], data)
    g.log_extra = {"feedback": {"place": data.get("place") if data.get("place") in feedback.PLACES else "start",
                                "length": len(data["message"]) if isinstance(data.get("message"), str) else 0}}
    return jsonify(result), status
