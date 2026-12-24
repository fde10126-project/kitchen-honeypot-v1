"""多語言：程式裡每一句 tr("…")、HTML 的 data-i18n、所有餐點／食材／關卡名稱都要有英文。"""
import re
from pathlib import Path

import config

ROOT = Path(__file__).resolve().parent.parent
I18N = (ROOT / "static" / "i18n.js").read_text(encoding="utf-8")
KEYS = set(re.findall(r'"((?:[^"\\]|\\.)+)":\s*"', I18N))
CJK = re.compile(r"[\u4e00-\u9fff]")


def test_every_tr_call_has_english():
    js = (ROOT / "static" / "game.js").read_text(encoding="utf-8")
    used = {k.replace('\\"', '"') for k in re.findall(r'tr\("((?:[^"\\]|\\.)*)"', js)}
    missing = sorted(k for k in used if CJK.search(k) and k not in KEYS)
    assert not missing, missing


def test_every_html_text_has_english():
    html = (ROOT / "templates" / "index.html").read_text(encoding="utf-8")
    used = {m.strip() for m in re.findall(r"<[^>]*\bdata-i18n\b[^>]*>([^<]*)<", html)}
    used |= set(re.findall(r'data-i18n-(?:placeholder|title|label)="([^"]+)"', html))
    missing = sorted(k for k in used if CJK.search(k) and k not in KEYS)
    assert not missing, missing


def test_every_game_name_has_english():
    names = set(config.MENU) | set(config.COOK) | {lv["name"] for lv in config.LEVELS.values()}
    for _, steps in config.MENU.values():
        names |= set(steps)
    assert sorted(n for n in names if n not in KEYS) == []
