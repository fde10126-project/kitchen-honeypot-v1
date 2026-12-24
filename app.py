"""建立 Flask app：所有請求（含 404、413、429）都會留下一筆 log。"""
import threading
import time
import uuid
from collections import deque

from flask import Flask, abort, g, render_template, request, session
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

import api
import config
import detectors
import logger_utils
import staff


def game_config():
    """給前端畫畫面用的數值；判定一律以後端為準。"""
    cooked = set(config.COOK)
    ingredients = []
    for _, steps in config.MENU.values():
        for step in steps:
            if step not in cooked and step != config.STACK_STEP and step not in ingredients:
                ingredients.append(step)
    return {
        "visible_orders": config.VISIBLE_ORDERS, "apology_ratio": config.APOLOGY_RATIO,
        "max_tips": config.MAX_TIPS,
        "cook": {item: {"seconds": c[0], "keep": c[1], "size": c[2], "zone": config.COOK_ZONE[item]}
                 for item, c in config.COOK.items()},
        "fryer_zones": config.FRYER_ZONES,
        "fryer_slots": {zone: config.FRYER_SLOTS.get(zone, 2) for zone in config.FRYER_ZONES},
        "sides": list(config.SIDES), "stack_step": config.STACK_STEP,
        "ingredients": ingredients,
        "menu": {name: {"coins": price, "steps": steps} for name, (price, steps) in config.MENU.items()},
        "levels": {n: {"name": lv["name"], "seconds": lv["seconds"], "patience": lv["patience"],
                       "menu": lv["menu"], "ranked": lv["ranked"], "multiplier": lv.get("multiplier", 1)}
                   for n, lv in config.LEVELS.items()},
    }


def create_app():
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=config.SECRET_KEY,
        MAX_CONTENT_LENGTH=config.MAX_REQUEST_BYTES,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=config.COOKIE_SECURE,
    )
    if config.TRUST_PROXY:
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

    hits, hits_lock = {}, threading.Lock()

    def too_many(key, limit):
        now = time.monotonic()
        with hits_lock:
            if len(hits) > 10000:  # 避免記憶體一直長大
                hits.clear()
            queue = hits.setdefault(key, deque())
            while queue and now - queue[0] > 60:
                queue.popleft()
            if len(queue) >= limit:
                return True
            queue.append(now)
            return False

    @app.before_request
    def prepare():
        g.body, g.rules, g.log_extra, g.injection = b"", [], {}, []
        session.setdefault("sid", uuid.uuid4().hex)
        g.rules += detectors.check_request(request.path)
        if (request.content_length or 0) > config.MAX_REQUEST_BYTES:
            g.rules.append("oversize_request")
            abort(413)
        try:
            g.body = request.get_data(cache=True)
        except HTTPException:
            g.rules.append("oversize_request")
            raise
        g.injection = detectors.find_injection(
            request.environ.get("RAW_URI") or request.environ.get("REQUEST_URI") or "",
            request.path,
            request.query_string.decode("utf-8", "replace"),
            g.body.decode("utf-8", "replace"),
            request.headers.get("User-Agent", ""),
            request.headers.get("Referer", ""),
        )
        if g.injection:
            g.rules.append("injection_pattern")
        # 每個玩家一個額度；同一個 IP（例如同一個 Wi-Fi）另有較高的總額度，換 cookie 也躲不掉
        ip = request.remote_addr
        if (too_many(("ip", ip), config.RATE_LIMIT_PER_IP)
                or too_many(("sid", ip, session["sid"]), config.RATE_LIMIT_PER_MINUTE)):
            g.rules.append("rate_limited")
            abort(429)

    @app.after_request
    def log_request(response):
        try:
            rules = g.get("rules", [])
            logger_utils.write_event(logger_utils.build_event(
                request, response.status_code, g.get("body", b""), session.get("sid"),
                rules, detectors.categorize(rules), g.get("log_extra"),
                {"injection_types": g.injection} if g.get("injection") else None,
            ))
        except Exception:  # 寫 log 失敗不能讓網站掛掉
            app.logger.exception("寫入 log 失敗")
        return response

    app.register_blueprint(api.bp)
    app.register_blueprint(staff.bp)

    @app.after_request
    def security_headers(response):
        # 縱深防禦：就算有 XSS 漏網，也不執行外來或行內的腳本
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        return response

    @app.get("/")
    def index():
        return render_template("index.html", game_config=game_config())

    @app.get("/robots.txt")
    def robots():  # 誘餌：告訴爬蟲「不要看」，反而會引來掃描器
        return "User-agent: *\nDisallow: /staff/\n", 200, {"Content-Type": "text/plain"}

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)
