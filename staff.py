"""假的員工登入頁（誘餌）：一律登入失敗，只記錄對方送了什麼帳密。"""
from flask import Blueprint, g, render_template, request

import logger_utils

bp = Blueprint("staff", __name__)
FIELD_CHARS = 128


def _field(data, name):
    value = data.get(name)
    return logger_utils.truncate(value, FIELD_CHARS) if isinstance(value, str) else None


def _en():
    """跟遊戲頁同一個語言（遊戲頁會設 lang cookie）。"""
    return request.args.get("lang", request.cookies.get("lang")) == "en"


@bp.route("/staff/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return render_template("staff_login.html", error=False, en=_en())
    data = request.get_json(silent=True) if request.is_json else request.form
    data = data if hasattr(data, "get") else {}
    g.rules.append("login_attempt")
    g.log_extra["login"] = {"username": _field(data, "username"),
                            "password": _field(data, "password")}
    # 不把帳號回填到畫面上，避免變成反射型 XSS 的入口
    return render_template("staff_login.html", error=True, en=_en())
