"""偵測規則。規則只負責標記，原始內容一律保留在 log 裡，之後可以重新分析。"""
import json
import re
from urllib.parse import unquote_plus

SEVERITY = {"normal": 0, "scan": 1, "cheat": 2, "attack": 3}
CHEAT_RULES = ("unknown_order", "replay", "undercooked", "no_stock", "too_fast",
               "abnormal_value", "expired_game", "score_mismatch")
RULE_CATEGORY = {
    "sensitive_path": "scan",
    "injection_pattern": "attack",
    "login_attempt": "attack",
    **{rule: "cheat" for rule in CHEAT_RULES},
}
SENSITIVE_PREFIXES = ("/.env", "/.git", "/wp-login.php", "/wp-admin", "/admin", "/phpmyadmin")

# 注入特徵。寧可漏抓也不要誤判正常玩家，所以每條都要求明顯的攻擊語法。
INJECTION_PATTERNS = {
    "sqli": [
        r"\bunion\b[\s/*+]+(?:all[\s/*+]+)?select\b",
        r"'\s*(?:or|and)\s+['\"\d(]",             # ' or '1'='1、' and 1=1
        r"\b(?:or|and)\s+(\d+)\s*=\s*\1\b",       # or 1=1
        r"'\s*\)?\s*;?\s*(?:--|#)",                # admin'--、admin')#
        r";\s*(?:drop|delete|insert|update|select|truncate)\b",
        r"\b(?:sleep|benchmark|pg_sleep)\s*\(\s*\d",
        r"\bwaitfor\s+delay\b",
        r"\b(?:information_schema|sqlite_master)\b",
    ],
    "xss": [
        r"<\s*script\b",
        r"<\s*/?\s*(?:iframe|svg|img|object|embed|body|math)\b",
        r"<[^>]*\bon[a-z]+\s*=",                   # <x onerror=...
        r"\bjavascript\s*:",
        r"\bdocument\s*\.\s*(?:cookie|domain|location)\b",
        r"\b(?:alert|prompt|confirm)\s*\(",
    ],
    "cmdi": [
        r"(?:;|\|\|?|&&|`|\$\()\s*(?:cat|ls|id|whoami|uname|wget|curl|nc|ncat|bash|sh|"
        r"ping|rm|chmod|powershell|cmd)(?=$|[\s;|&`)])",
        r"/bin/(?:ba)?sh\b",
        r"\$\{\s*jndi\s*:",                        # Log4Shell
    ],
    "traversal": [
        r"(?:^|[/\\=])\.\.[/\\]",              # ../ 或 ..\
        r"/etc/(?:passwd|shadow|hosts)\b",
        r"\b(?:c:\\windows|win\.ini|boot\.ini)\b",
        r"\bphp://(?:filter|input)\b",
    ],
}
_COMPILED = {kind: [re.compile(p, re.IGNORECASE) for p in patterns]
             for kind, patterns in INJECTION_PATTERNS.items()}
MAX_SCAN_CHARS = 16 * 1024


# 用戶端類型（依 User-Agent）。順序有意義：先比對攻擊工具，再比對程式腳本、爬蟲，最後才是瀏覽器。
# 修改這裡要同步更新 elk/setup/ 的訪客規則說明（client_rank：browser 1、crawler 2、script/unknown 3、scanner 4）。
CLIENT_PATTERNS = [
    ("scanner", r"(sqlmap|nikto|nmap|masscan|zgrab|zmap|nuclei|wpscan|dirbuster|gobuster|ffuf|feroxbuster|"
                r"hydra|acunetix|nessus|openvas|netsparker|wfuzz|whatweb|censysinspect|expanse|"
                r"internet-measurement|shodan|leakix|(?<!python-)httpx)"),
    ("script", r"(python-requests|python-urllib|python-httpx|aiohttp|curl|wget|go-http-client|okhttp|"
               r"java/|apache-httpclient|libwww-perl|postmanruntime|node-fetch|axios|undici|powershell|"
               r"guzzlehttp|ruby|scrapy)"),
    ("crawler", r"(googlebot|bingbot|baiduspider|yandexbot|duckduckbot|applebot|ahrefsbot|semrushbot|"
                r"mj12bot|petalbot|facebookexternalhit|twitterbot|gptbot|claudebot|ccbot|bytespider)"),
]
_CLIENT_RE = [(kind, re.compile(p, re.IGNORECASE)) for kind, p in CLIENT_PATTERNS]
_BROWSER_RE = re.compile(r"^Mozilla/5\.0 \((Windows|Macintosh|X11|Linux|iPhone|iPad|Android)[^)]*\).*"
                         r"(AppleWebKit|Gecko/)", re.IGNORECASE)


def classify_client(user_agent):
    """回傳 (類型, 工具名稱)。類型：browser、crawler、script、scanner、unknown。"""
    ua = (user_agent or "").strip()
    if not ua:
        return "unknown", ""
    for kind, pattern in _CLIENT_RE:
        found = pattern.search(ua)
        if found:
            return kind, found.group(1).lower().rstrip("/")
    if _BROWSER_RE.search(ua):
        return "browser", ""
    return "unknown", ""


def check_request(path):
    return ["sensitive_path"] if path.lower().startswith(SENSITIVE_PREFIXES) else []


def _json_strings(value):
    """把 JSON 裡所有字串攤平，才抓得到用 \\u003c 之類跳脫藏起來的內容。"""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _json_strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _json_strings(item)


def _variants(text):
    """原文、URL 解碼一次、解碼兩次（雙重編碼）。"""
    text = text[:MAX_SCAN_CHARS]
    once = unquote_plus(text)
    return {text, once, unquote_plus(once)}


def find_injection(*texts):
    """回傳命中的注入類型，例如 ["sqli", "xss"]；沒有就回傳空串列。"""
    pieces = []
    for text in texts:
        if not text:
            continue
        pieces += _variants(text)
        try:
            pieces += [s for s in _json_strings(json.loads(text)) for s in _variants(s)]
        except ValueError:
            pass
    return [kind for kind, patterns in _COMPILED.items()
            if any(p.search(piece) for p in patterns for piece in pieces)]


def categorize(rules):
    found = [RULE_CATEGORY.get(rule, "normal") for rule in rules]
    return max(found, key=SEVERITY.get, default="normal")


def at_least(rules, category):
    return SEVERITY[categorize(rules)] >= SEVERITY[category]
