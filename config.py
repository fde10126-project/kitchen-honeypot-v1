"""集中管理設定，之後調整只改這裡。"""
import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent

APP_ENV = os.environ.get("APP_ENV", "dev")
SECRET_KEY = os.environ.get("SECRET_KEY")
if not SECRET_KEY:
    if APP_ENV == "prod":
        raise RuntimeError("正式環境必須設定 SECRET_KEY")
    SECRET_KEY = secrets.token_hex(32)  # 開發用，每次重啟都不同

LOG_DIR = Path(os.environ.get("LOG_DIR", BASE_DIR / "logs"))
TRUST_PROXY = os.environ.get("TRUST_PROXY") == "1"  # 只有放在 Caddy 後面才開
COOKIE_SECURE = os.environ.get("COOKIE_SECURE") == "1"  # 有 HTTPS（有網域）才開

MAX_REQUEST_BYTES = 16 * 1024
MAX_BODY_LOG_BYTES = 4 * 1024
MAX_FIELD_CHARS = 512
MAX_HEADERS = 40
RATE_LIMIT_PER_MINUTE = 240    # 每個玩家（同一個 session）
RATE_LIMIT_PER_IP = 2400      # 每個 IP：同一個 Wi-Fi 的人共用一個對外 IP，約可 10 人同時玩
GAME_STARTS_PER_IP_HOUR = 120  # 每個 IP 每小時最多開幾局（擋腳本一直開新局把資料庫灌大）
KEEP_GAME_DAYS = 14            # 資料庫保留幾天的對局；排行榜上的局保留分數，其餘明細刪掉

DB_PATH = Path(os.environ.get("DB_PATH", BASE_DIR / "game.db"))
GAME_GRACE = 3
VISIBLE_ORDERS = 8       # 畫面只顯示這麼多，其餘顯示 +N
APOLOGY_RATIO = 0.3      # 逾時致歉扣餐點金幣的比例
RUSH_BONUS = 1.5         # 大批顧客期間做對的金幣倍率
RUSH_STREAK = 4          # 連續幾單又快又對就觸發
RUSH_MISSES = 2          # 失誤或逾時幾次就結束
WRONG_RATIO = 0.5        # 做錯最多拿幾成

# 第2關以後的保溫秒數（比一張訂單的時間長）
KEEP = {"牛肉": 120, "雞排": 120, "薯條": 90, "魚排": 120, "辣雞排": 120, "雞塊": 90, "派": 180}
FULL_MENU = ["招牌牛堡", "雙層起司堡", "三層巨堡", "脆雞堡", "辣味脆雞堡", "魚排堡", "薯條", "雞塊", "派"]

# 訂單內容（mix）：single 單點、combo 套餐、multi 一張單多個餐點
# 套餐：主餐（任一漢堡，或雞塊）＋薯條；或主餐漢堡＋雞塊。配餐的價格見 combo_side_price()
COMBO_SIDES = ["薯條", "雞塊"]
MULTI_SIZES = {2: 0.4, 3: 0.3, 4: 0.2, 5: 0.1}
MAX_ORDER_ITEMS = 5
# 連續完成獎勵（普通、困難）：連續正確第 3 單起 +1、+2…，每單最多 +15；失誤 −3、逾時 −10，最低 0
STREAK_START = 3
STREAK_MAX = 15
STREAK_WRONG = 3
STREAK_TIMEOUT = 10

# 關卡數值。訂單時間參考現實製作：新手 1.5–2 分鐘、一般 45–60 秒、熟手 25–30 秒。
LEVELS = {
    0: {
        "name": "新手教學", "ranked": False, "hints": True,
        "seconds": 300,          # 一局秒數
        "menu": ["招牌牛堡", "薯條"],
        "start_orders": 1,       # 開局先給幾張
        "max_open": 2,           # 同時最多幾張
        "interval": 60.0, "min_interval": 45.0, "max_interval": 75.0,  # 進單間隔
        "speedup": 0.0,          # 做對：間隔縮短「金幣 ÷ 100 × speedup」秒
        "slow_down": 0.0,        # 做錯或逾時：間隔增加幾秒
        "patience": 120.0,       # 訂單時間
        "empty_refill": 3.0,     # 手上沒單時最多等幾秒
        "burn_after": 10,        # 熟了之後幾秒內要起鍋
        "keep": {"牛肉": 240, "雞排": 240, "薯條": 180},  # 保溫秒數：比一張訂單的時間長
        "allow_defects": False,  # 教學關：焦掉或放錯區的整批直接丟掉
        "rush": False,
    },
    1: {
        "name": "第1關", "ranked": True, "hints": True,   # 預設開提示（H 可關）
        "seconds": 240,
        "menu": ["招牌牛堡", "雙層起司堡", "脆雞堡", "薯條"],
        "start_orders": 2,
        "max_open": 16,          # 模擬 2 台機器
        "interval": 30.0, "min_interval": 18.0, "max_interval": 40.0,
        "speedup": 5.0,
        "slow_down": 4.0,
        "patience": 60.0,
        "empty_refill": 3.0,
        "burn_after": 5,
        "keep": {"牛肉": 120, "雞排": 120, "薯條": 90},
        "allow_defects": True,   # 生的、焦的、放錯區的還是能用，但客人吃到會抗議（訂單失敗、進單變慢）
        "rush": True,
        "rush_fast": 30.0,       # 幾秒內完成算「快」
        "rush_interval": 10.0,   # 大批顧客期間的進單間隔
        "rush_patience": 30.0,   # 大批顧客期間的訂單時間
    },
    2: {
        "name": "第2關", "ranked": True, "hints": True,   # 預設開提示（H 可關）
        "seconds": 240,
        "menu": ["招牌牛堡", "雙層起司堡", "脆雞堡", "魚排堡", "薯條", "派"],
        "start_orders": 2,
        "max_open": 8,
        "gap_low": (10.0, 14.0), "gap_high": (22.0, 26.0), "gap_split": 4,  # 場上未滿／已滿 4 單的進單間隔
        "patience": 55.0,
        "empty_refill": 3.0,
        "burn_after": 5,
        "keep": KEEP,
        "allow_defects": True,
        "mix": {"single": 1.0},
        "rush": True, "rush_fast": 30.0, "rush_interval": 6.0, "rush_patience": 35.0,
    },
    3: {
        "name": "第3關", "ranked": True, "hints": True,   # 預設開提示（H 可關）
        "seconds": 300,
        "menu": FULL_MENU,
        "start_orders": 2,
        "max_open": 8,
        "gap_low": (6.0, 8.0), "gap_high": (18.0, 22.0), "gap_split": 4,
        "patience": 90.0,   # 客人等多久就離開（試玩後放寬）
        "queue_patience": 120.0,  # 訂單滿了，後面排隊的客人等多久就離開（不點餐）
        "empty_refill": 3.0,
        "burn_after": 5,
        "keep": KEEP,
        "allow_defects": True,
        "mix": {"single": 0.75, "combo": 0.25},
        "rush": True, "rush_fast": 30.0, "rush_interval": 5.0,   # 大批顧客期間訂單時間不縮短
    },
    4: {
        "name": "普通關卡", "ranked": True, "hints": False,
        "seconds": 300,
        "menu": FULL_MENU,
        "start_orders": 2,
        "max_open": 8,
        "gap_low": (6.0, 8.0), "gap_high": (18.0, 22.0), "gap_split": 4,
        "patience": 90.0,   # 客人等多久就離開（試玩後放寬）
        "queue_patience": 120.0,
        "empty_refill": 3.0,
        "burn_after": 5,
        "keep": KEEP,
        "allow_defects": True,
        "mix": {"single": 0.5, "combo": 0.5},
        "rush": True, "rush_fast": 30.0, "rush_fast_per_item": 10.0, "rush_gap_factor": 0.5,
        "streak_bonus": True,
        "multiplier": 1.2,
    },
    5: {
        "name": "困難關卡", "ranked": True, "hints": False,
        "seconds": 300,
        "menu": FULL_MENU,
        "start_orders": 2,
        "max_open": 8,
        "gap_low": (3.0, 5.0), "gap_high": (10.0, 12.0), "gap_split": 4,
        "patience": 120.0,   # 客人等多久就離開（試玩後放寬）
        "queue_patience": 90.0,
        "empty_refill": 3.0,
        "burn_after": 5,
        "keep": KEEP,
        "allow_defects": True,
        "mix": {"combo": 0.6, "single": 0.15, "multi": 0.25},
        "rush": True, "rush_fast": 30.0, "rush_fast_per_item": 10.0, "rush_gap_factor": 0.5,
        "streak_bonus": True,
        "multiplier": 1.5,
    },
}
DEFAULT_LEVEL = 1


def level(number):
    return LEVELS.get(number, LEVELS[DEFAULT_LEVEL])


LATENCY = 0.5           # 容許的網路誤差
MIN_STEP_SECONDS = 0.2
MAX_TIPS = 20
SHOP_NAME_MAX = 200      # 店名長度上限
DEFAULT_SHOP_NAME = "無名小店"
LEADERBOARD_SIZE = 10
FEEDBACK_MAX = 500       # 留言長度上限
FEEDBACK_NAME_MAX = 20   # 留言暱稱長度上限
FEEDBACK_PER_HOUR = 5    # 每位玩家每小時最多留言幾則
# 品項: (煎炸秒數, 保溫秒數, 一批數量)；保溫秒數會被關卡的 keep 蓋過
COOK = {"牛肉": (5, 30, 6), "雞排": (6, 30, 6), "薯條": (6, 15, 4),
        "魚排": (6, 30, 6), "辣雞排": (9, 30, 6), "雞塊": (7, 20, 7), "派": (10, 90, 4)}
# 每個品項該放的位置；炸爐每區的炸槽數見 FRYER_SLOTS，放錯區那一批品質不合格
GRILL_ZONE = "煎台"
FRYER_ZONES = ["薯條", "辣雞排", "雞排", "雞塊", "派", "魚排"]
FRYER_SLOTS = {"派": 1}   # 沒列的區都是 2 槽
COOK_ZONE = {"牛肉": GRILL_ZONE, **{zone: zone for zone in FRYER_ZONES}}
# 三層巨堡（比照大麥克）：中層麵包那一段、大麵包底那一段，疊起來後蓋上大麵包頭
STACK_STEP = "疊起來"
# 餐點: (金幣, 步驟)；步驟名稱在 COOK 裡的會消耗庫存
MENU = {
    "招牌牛堡": (39, ["麵包頭", "黃醬", "紅醬", "酸黃瓜", "牛肉", "麵包底"]),
    "雙層起司堡": (69, ["麵包頭", "黃醬", "紅醬", "酸黃瓜", "起司片", "牛肉", "起司片", "牛肉", "麵包底"]),
    "三層巨堡": (79, ["中層麵包", "特調醬", "生菜", "酸黃瓜", "牛肉",
                     "大麵包底", "特調醬", "生菜", "起司片", "牛肉", STACK_STEP, "大麵包頭"]),
    "脆雞堡": (49, ["芝麻麵包頭", "雞堡醬", "生菜", "雞排", "芝麻麵包底"]),
    "辣味脆雞堡": (79, ["芝麻麵包頭", "雞堡醬", "生菜", "辣雞排", "芝麻麵包底"]),
    "魚排堡": (49, ["麵包頭", "塔塔醬", "魚排", "起司片", "麵包底"]),
    "薯條": (25, ["薯條"]),
    "雞塊": (40, ["雞塊"]),
    "派": (30, ["派"]),
}
SIDES = ("薯條", "雞塊", "派")   # 不用組裝：從保溫區拿到組裝位置，裝袋放上出餐盤


def combo_side_price(side):
    """套餐裡配餐的價格：配薯條＝薯條價 −15；配雞塊＝薯條價 −10。"""
    fries = MENU["薯條"][0]
    return fries - 15 if side == "薯條" else fries - 10
