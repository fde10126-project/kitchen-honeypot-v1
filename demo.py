"""不用前端也能試玩一單：先啟動 app.py，再另開視窗執行本檔。"""
import json
import time
import urllib.request
from http.cookiejar import CookieJar

opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))


def call(path, **data):
    request = urllib.request.Request(f"http://127.0.0.1:5000/api/{path}",
                                     json.dumps(data).encode(), {"Content-Type": "application/json"})
    result = json.load(opener.open(request))
    print(path, result)
    return result


game_id = call("game/start")["game_id"]
batches = {item: call("cook/start", game_id=game_id, item=item)["batch_id"]
           for item in ("牛肉", "雞排", "薯條")}
time.sleep(6.5)
for batch_id in batches.values():
    call("cook/lift", game_id=game_id, batch_id=batch_id)
order = call("order/new", game_id=game_id)
time.sleep(2)
body = dict(game_id=game_id, order_id=order["order_id"], steps=order["steps"], tips=5, cook_time=5)
call("order/submit", **body)
print("--- 以下是作弊：重送同一單 ---")
call("order/submit", **body)
print("--- 結束遊戲並上榜 ---")
call("game/finish", game_id=game_id, score=call("order/new", game_id=game_id)["score"])
call("leaderboard", game_id=game_id, shop_name="示範小店")
print("--- 以下是攻擊：店名注入，只有自己看得到 ---")
game2 = call("game/start")["game_id"]
call("game/finish", game_id=game2, score=0)
call("leaderboard", game_id=game2, shop_name="<script>alert(1)</script>")
print(json.load(opener.open("http://127.0.0.1:5000/api/leaderboard")))
