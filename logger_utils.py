"""把一個請求組成一筆 JSON 事件，寫入每日的 NDJSON 檔。"""
import json
import threading
import uuid
from datetime import datetime, timezone

import config
import detectors

_lock = threading.Lock()


def truncate(value, limit=config.MAX_FIELD_CHARS):
    return value if value is None else str(value)[:limit]


def client_fields(request):
    client_type, tool = detectors.classify_client(request.headers.get("User-Agent", ""))
    fields = {"client_type": client_type}
    if tool:
        fields["client_tool"] = tool
    return fields


def build_event(request, status_code, body, session_id, rules, category, extra=None,
                details=None):
    now = datetime.now(timezone.utc)
    headers = {
        truncate(name, 64).lower(): truncate(value)
        for name, value in list(request.headers.items())[: config.MAX_HEADERS]
    }
    event = {
        "@timestamp": now.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "event": {"id": str(uuid.uuid4())},
        "source": {"ip": request.remote_addr},
        "http": {
            "request": {
                "method": truncate(request.method, 16),
                "headers": headers,
                "body": {
                    "content": body[: config.MAX_BODY_LOG_BYTES].decode("utf-8", "replace"),
                    "bytes": request.content_length,
                },
            },
            "response": {"status_code": status_code},
        },
        "url": {
            "path": truncate(request.path),
            "query": truncate(request.query_string.decode("utf-8", "replace")),
        },
        "user_agent": {"original": truncate(request.headers.get("User-Agent", ""))},
        "session": {"id": truncate(session_id, 64)},
        "honeypot": {"category": category, "rules": rules, **client_fields(request), **(details or {})},
        "labels": {"env": config.APP_ENV},
    }
    if extra:  # 遊戲與登入請求另外放 game、login 等欄位
        event.update(extra)
    return event


def write_event(event):
    line = json.dumps(event, ensure_ascii=False) + "\n"
    day = event["@timestamp"][:10]
    path = config.LOG_DIR / f"events-{day}.ndjson"
    with _lock:
        config.LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(path, "a", encoding="utf-8", errors="replace", newline="\n") as f:
            f.write(line)
