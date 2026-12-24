# Gunicorn 設定（雲端主機用）。1 個 worker、多執行緒，寫 log 時有鎖，行與行不會交錯。
# 只聽主機內部，外面一律經過 Caddy。
bind = "127.0.0.1:8000"
workers = 1          # 速率限制和遊戲鎖都在同一個行程的記憶體裡，不能開多個 worker
threads = 8
timeout = 30
graceful_timeout = 10
accesslog = None     # 每個請求程式自己會寫 JSON log，不用重複
errorlog = "-"       # 錯誤訊息進 systemd journal：journalctl -u kitchen
loglevel = "warning"
limit_request_line = 4094
limit_request_fields = 100
limit_request_field_size = 8190
