// 多語言（中文／English）。程式內部一律用中文名稱當識別碼（後端判定也是），只有顯示時才翻譯。
// 新增文字：程式裡用 tr("中文{0}", 值)，再到下面 EN 加一行翻譯；HTML 用 data-i18n。
// 少了翻譯時直接顯示中文，並記在 I18N.missing（自動化測試會檢查）。
"use strict";

(() => {
  const NAMES = {
    // 餐點
    "招牌牛堡": "Classic Burger", "雙層起司堡": "Double Cheese", "三層巨堡": "Big Stack",
    "脆雞堡": "Crispy Chicken", "辣味脆雞堡": "Spicy Chicken Burger", "魚排堡": "Fish Burger",
    "薯條": "Fries", "雞塊": "Nuggets", "派": "Pie",
    // 熟食與食材
    "牛肉": "Beef", "雞排": "Chicken", "辣雞排": "Spicy Chicken", "魚排": "Fish",
    "麵包": "Bun", "芝麻麵包": "Sesame Bun", "大麵包": "Big Bun", "芝麻": "Sesame",
    "麵包頭": "Bun Top", "麵包底": "Bun Heel", "芝麻麵包頭": "Sesame Top", "芝麻麵包底": "Sesame Heel",
    "大麵包頭": "Big Top", "大麵包底": "Big Heel", "中層麵包": "Middle Bun",
    "黃醬": "Mustard", "紅醬": "Ketchup", "雞堡醬": "Chicken Sauce", "塔塔醬": "Tartar Sauce",
    "特調醬": "Special Sauce", "酸黃瓜": "Pickles", "起司片": "Cheese", "生菜": "Lettuce",
    "疊起來": "Stack", "煎台": "Grill",
    // 關卡
    "新手教學": "Tutorial", "第1關": "Level 1", "第2關": "Level 2", "第3關": "Level 3",
    "普通關卡": "Normal", "困難關卡": "Hard",
    // 品質與狀態
    "生的": "raw", "焦的": "burned", "不合格": "bad quality", "熟": "cooked",
    "焦掉了": " burned", "放錯炸槽，品質不合格": " went in the wrong fryer — bad quality", "還是生的": " is still raw",
    "沒熟的": "raw", "焦掉的": "burned", "品質不合格的": "bad-quality", "不合格的": "bad-quality", "、": ", ",
    "炸": "fried", "煎": "grilled",
    "右邊的中層麵包": "the middle bun (right)", "左邊的大麵包底": "the big heel (left)",
    "無名小店": "Nameless Diner",
  };

  const EN = {
    // ---- 頁面 ----
    "廚房小遊戲": "Kitchen Rush", "廚房": "Kitchen",
    "速食店廚房開張！煎肉、炸薯條、在調理台組裝漢堡，趕在客人等不及之前送到櫃台。":
      "The burger kitchen is open! Grill patties, fry fries, build burgers at the prep table, and serve them before customers give up.",
    "第一次玩選這個 · 每單 2 分鐘": "Start here · 2 minutes per order",
    "牛堡、起司堡、脆雞堡、薯條": "Burgers, cheese, crispy chicken, fries",
    "加魚排堡、派": "Adds fish burger and pie",
    "全菜單 · 開始有套餐和排隊": "Full menu · combos and queues begin",
    "正常經營模式 · 套餐 · 結算 ×1.2": "Regular service · combos · score ×1.2",
    "尖峰繁忙模式 · 一單最多 5 樣 · 結算 ×1.5": "Rush hour · up to 5 items per order · score ×1.5",
    "WASD 或方向鍵移動，空白鍵拿取／放下／操作；也可以直接用滑鼠點要去的地方。":
      "Move with WASD or the arrow keys, press Space to pick up / put down / use. You can also click where you want to go.",
    "煎台：拿生牛肉下鍋 → 煎好撒碎洋蔥 → 拿到調理台的保溫區。":
      "Grill: put raw beef on the grill → add onions when done → take it to the holding area at the prep table.",
    "炸爐：從冷凍庫拿炸物，放進對應的區，放錯會品質不合格。":
      "Fryer: take frozen food from the freezer and put it in its own zone. The wrong zone ruins the quality.",
    "調理台：打開後從右到左做，做好放上出餐盤；一張單湊齊了自動送到櫃台。":
      "Prep table: build from right to left and put finished items on the tray. A complete order is served automatically.",
    "普通、困難關卡：連續做對 3 單起每單有額外獎勵，失誤會扣回來。":
      "Normal & Hard: from your 3rd correct order in a row you earn a streak bonus; mistakes take it away.",
    "WASD 移動 · 空白鍵拿取／放下 · 也可直接點地點": "WASD to move · Space to pick up / put down · or click a spot",
    "排行榜": "Leaderboard", "選擇關卡": "Choose level", "時間": "Time", "金幣": "Coins",
    "本局金幣": "Coins this round", "完成": "Served", "單": "orders", "店名": "Shop name", "上榜": "Submit",
    "再玩這一關": "Play again", "回選單": "Main menu",
    "測試環境，操作會被記錄，請勿輸入真實密碼。": "Test environment. Activity is logged — do not enter real passwords.",
    "員工專區": "Staff area",
    "意見回饋／留言": "Feedback",
    "玩起來的感覺、哪裡太難、遇到的問題……都歡迎留言": "How did it feel? What was too hard? Any problems? Tell us here.",
    "暱稱（可不填）": "Nickname (optional)", "送出留言": "Send",
    "留言只有開發者看得到。請勿留下個人資料或密碼。": "Only the developer can read feedback. Please don't include personal data or passwords.",
    "要結束這一局嗎？": "Quit this round?", "這一局的分數不會列入排行榜。": "This round won't count on the leaderboard.",
    "結束，回選單": "Quit to menu", "繼續玩": "Keep playing", "結束這一局，回到選單": "Quit this round and go back to the menu",
    "保溫區": "Holding area", "每種熟食 2 格": "2 slots per item", "配料": "Toppings", "紅醬｜黃醬": "Ketchup | Mustard",
    "醬料區": "Sauces", "麵包架": "Bun rack", "麵包下面墊包裝紙": "Buns sit on wrapping paper",
    "順序（右到左）：拿麵包 → 打醬 → 加配料 → 放熟食（做在麵包頭上）→ 蓋上麵包底包裝 → 放上出餐盤；薯條、雞塊、派點保溫區拿到組裝位置再裝袋放上出餐盤；一張單湊齊自動送到櫃台。三層巨堡：特調醬、生菜、牛肉按第一下放右邊、第二下放左邊":
      "Order (right to left): bun → sauce → toppings → cooked meat (built on the bun top) → close with the heel → put on the tray. Fries, nuggets and pie: click the holding area, then bag them onto the tray. A complete order is served automatically. Big Stack: special sauce, lettuce and beef go right on the 1st click, left on the 2nd.",
    "離開調理台（Esc）": "Leave prep table (Esc)",
    "提示：開": "Hints: on", "提示：關": "Hints: off",
    "大批顧客來了！金幣 ×1.5": "Rush! Coins ×1.5", "人潮散去，把剩下的單清完吧": "The rush is over — finish the remaining orders",
    // ---- 畫面上的地點 ----
    "櫃台": "Counter", "冷凍庫": "Freezer", "物料補貨區": "Supplies", "（尚未開放）": "(coming soon)",
    "調理台（按空白鍵或點一下打開）": "Prep table (press Space or click to open)", "麵包台": "Buns",
    "垃圾桶": "Trash", "生牛肉": "Raw beef", "煎台 {0}": "Grill {0}", "{0}區": "{0}",
    "起鍋！": "Lift!", "撒洋蔥！": "Onions!", "焦了…": "Burned…",
    "謝謝！": "Thanks!", "太慢了！": "Too slow!", "嗯…": "Hmm…", "{0} 樣": "{0} items", "排隊 {0}": "Queue {0}",
    // ---- 訂單與出餐盤 ----
    "{0} 金幣": "{0} coins", "新訂單：{0}": "New order: {0}", "剩 {0} 秒": "{0}s left", "客人快走了…": "Leaving soon…",
    "出餐盤": "Tray", "先點上方的訂單": "Pick an order at the top first",
    "出餐盤 → {0}（{1}/{2}）": "Tray → {0} ({1}/{2})", "拿掉（丟掉）": "Remove (discard)",
    "組裝位置做好的餐點按「放上出餐盤」會放到這裡，湊齊自動送出":
      "Items you finish at the build spots land here. A complete order is served automatically.",
    "做錯的餐點": "Wrong item", "這張單已經逾時了": "This order has already timed out",
    "{0} 送到櫃台！+{1} 金幣{2}": "{0} served! +{1} coins{2}", "（連續獎勵 +{0}）": " (streak bonus +{0})",
    "客人吃到{0}餐點，抗議了！訂單失敗，來客變慢": "The customer got {0} food and complained! Order failed; customers slow down",
    "做錯了，客人只付 {0} 金幣": "Wrong order — the customer only paid {0} coins",
    "送出失敗，請再試一次": "Couldn't send. Please try again",
    "客人等太久走了，向顧客致歉 −{0} 金幣": "A customer waited too long and left. Apology −{0} coins",
    "排隊的客人等太久，走了 {0} 位": "{0} queued customer(s) gave up and left",
    "連續 {0} 單": "Streak {0}", "連續 {0} 單・獎勵 +{1}": "Streak {0} · bonus +{1}",
    "這張單的出餐盤已經放滿了": "This order's tray is already full", "從出餐盤拿掉，丟掉了": "Removed from the tray and discarded",
    "保溫區的{0}已經過期或丟掉了，出餐盤上用到它的那份要拿掉重做":
      "The {0} in the holding area expired or was discarded. Remove the item that uses it from the tray and remake it",
    // ---- 組裝位置 ----
    "丟掉": "Discard", "清掉": "Clear", "空": "Empty", "這關不用": "Not used", "炸好薯條區": "Fries station",
    "點一下拿到組裝位置": "Click to move it to a build spot",
    "蓋上包裝・放上出餐盤": "Wrap · put on tray", "蓋上麵包底・放上出餐盤": "Add heel · put on tray",
    "蓋上大麵包頭・放上出餐盤": "Add big top · put on tray", "裝袋・放上出餐盤": "Bag · put on tray", "疊起來": "Stack",
    "位置 {0}": "Spot {0}", "（訂單已取消）": "(order cancelled)", "右：": "Right:", "左：": "Left:",
    "選好上方訂單，從右邊麵包架拿麵包": "Pick an order, then take a bun from the rack on the right",
    "按「裝袋・放上出餐盤」": "Press “Bag · put on tray”", "疊好了": "Stacked",
    "蓋上大麵包頭就完成": "Add the big top to finish",
    "大麵包底（點這邊加料）": "Big heel (click to add here)", "中層麵包（點這邊加料）": "Middle bun (click to add here)",
    "芝麻麵包底部": "Sesame heel", "麵包底部": "Bun heel", "麵包頭部（在這上面做）": "Bun top (build on this)",
    "（{0}）": " ({0})",
    // ---- 操作訊息 ----
    "保溫區的{0} ×{1}{2} 丟掉了": "Discarded {0} ×{1}{2} from the holding area",
    "保溫區的{0}放滿了，先用掉再放": "The {0} holding slots are full — use some first",
    "{0} ×{1} 放進保溫區": "{0} ×{1} put in the holding area", "（{0}，客人吃到會抗議）": " ({0} — customers will complain)",
    "{0} ×{1}": "{0} ×{1}", "{0} ×{1}（{2}）": "{0} ×{1} ({2})", "生牛肉 ×6": "Raw beef ×6", "冷凍{0}": "Frozen {0}",
    "手上：": "Holding: ", "手上已經有東西了": "Your hands are full", "手上沒有東西": "You're not holding anything",
    "{0} 丟掉了": "{0} discarded",
    "生牛肉要先拿去煎台煎": "Raw beef goes on the grill first", "冷凍炸物要先拿去炸爐炸": "Frozen food goes in the fryer first",
    "物料補貨區還沒開放": "The supply area isn't open yet",
    "在調理台把餐點放上出餐盤，湊齊了會自動送到櫃台": "Put items on the tray at the prep table; complete orders are served automatically",
    "這一關用不到{0}": "{0} isn't used in this level", "這一關用不到{0}區": "The {0} zone isn't used in this level",
    "下鍋失敗，請再試一次": "Couldn't start cooking. Please try again",
    "手上有東西，先放下才能起鍋": "Put down what you're holding before lifting",
    "{0}{1}，整批丟掉": "{0}{1} — the whole batch is discarded",
    "{0}{1}！還是能用，但客人吃到會抗議（可以丟垃圾桶）": "{0}{1}! It can still be used, but customers will complain (you can trash it)",
    "{0}還沒{1}好（{2} 秒）": "{0} isn't {1} yet ({2}s)",
    "{0}還沒{1}好！2 秒內再按一次會提早起鍋（生的，客人會抗議）":
      "{0} isn't {1} yet! Press again within 2s to lift early (it'll be raw — customers will complain)",
    "先到冷凍庫拿炸物": "Get frozen food from the freezer first", "牛肉要放煎台": "Beef goes on the grill",
    "熟食要放到調理台的保溫區": "Cooked food goes to the holding area at the prep table",
    "撒上碎洋蔥了，再按一次拿起來": "Onions added — press again to lift", "先到旁邊拿生牛肉": "Get raw beef next to the grill first",
    "炸物要放炸爐": "Frozen food goes in the fryer",
    "兩個位置都在用，先把做好的放上出餐盤或清掉": "Both build spots are busy — put one on the tray or clear it",
    "先點上方的訂單，選要做哪一張": "Click an order at the top to choose what to make",
    "這張單還缺的是薯條、雞塊或派，直接點保溫區": "This order still needs fries, nuggets or pie — click the holding area",
    "這張單的漢堡都做好了": "All burgers for this order are done",
    "先從右邊麵包架拿麵包": "Take a bun from the rack on the right first", "這格是{0}，不能加配料": "This spot holds {0} — no toppings",
    "已經疊起來了，蓋上大麵包頭就好": "Already stacked — just add the big top",
    "保溫區沒有{0}了，先去{1}": "No {0} left in the holding area — go make some ({1})",
    "這格還是空的": "This spot is empty", "兩邊麵包都放好配料再疊起來": "Finish both sides before stacking",
    "這份沒有對應的訂單，點上方訂單指定給它": "This item has no order — click an order at the top to assign it",
    "保溫太久：{0} ×{1} 丟掉了": "Held too long: {0} ×{1} discarded",
    "組裝位置上用到的{0}也過期了，那一份要清掉重做": "The {0} used at a build spot expired too — clear it and remake",
    "{0}放太久，丟掉了": "{0} sat too long and was discarded",
    "跟著上方的橘色提示一步一步做就好": "Just follow the orange hints at the top, step by step",
    "開店失敗，請重新整理頁面": "Couldn't start the game. Please reload the page",
    "這個網路一小時內開太多局了，休息一下再來": "Too many games from this network in the last hour — please take a break",
    // ---- 提示 ----
    "保溫區沒有{0}，按 Esc 離開去準備": "No {0} in the holding area — press Esc and go make some",
    "保溫區最舊的{0}是{1}，先按「丟掉」": "The oldest {0} is {1} — press “Discard” first",
    "放上{0}（保溫區）": "Add {0} (holding area)", "下一步：{0}": "Next: {0}",
    "這張單湊齊了，送出中…": "Order complete, serving…",
    "做「{0}」：先從右邊麵包架拿{1}": "Make “{0}”: take a {1} from the rack on the right",
    "點保溫區的{0}，拿到組裝位置": "Click the {0} in the holding area to move it to a build spot",
    "保溫區沒有{0}，按 Esc 離開去炸": "No {0} in the holding area — press Esc and fry some",
    "另一個位置正在做這張單的漢堡": "The other spot is making this order's burger",
    "{0}裝袋，放上出餐盤": "Bag the {0} and put it on the tray",
    "放錯了，按「清掉」重做": "Wrong step — press “Clear” and start over",
    "蓋上大麵包頭，放上出餐盤": "Add the big top and put it on the tray",
    "點{0}，再放{1}": "Click {0}, then add {1}", "點{0}，繼續加料": "Click {0} and keep adding",
    "兩邊都好了，按「疊起來」": "Both sides done — press “Stack”",
    "蓋上麵包底，放上出餐盤": "Add the heel and put it on the tray",
    "等客人點餐中…可以先煎肉、炸薯條備料": "Waiting for customers… prep some beef and fries",
    "這盤{0}是{1}，丟到垃圾桶": "This {0} is {1} — throw it in the trash",
    "把{0}拿到調理台的保溫區": "Take the {0} to the holding area at the prep table",
    "焦掉了！起鍋後丟到垃圾桶": "Burned! Lift it and throw it away", "焦掉了！拿起來（會整批丟掉）": "Burned! Lift it (the batch will be discarded)",
    "牛肉煎好了，撒碎洋蔥": "Beef is done — add onions", "{0}好了，起鍋！": "{0} is ready — lift it!",
    "{0}{1}中（{2} 秒），先去調理台拿麵包": "{0} being {1} ({2}s) — go get a bun at the prep table",
    "{0}{1}中，還要 {2} 秒": "{0} being {1}, {2}s left",
    "放到煎台上煎": "Put it on the grill", "煎台都在用，等一下": "Both grills are busy — wait a moment",
    "放進炸爐的「{0}區」": "Put it in the fryer's “{0}” zone", "{0}區都在用，等一下": "The {0} zone is busy — wait a moment",
    "先把手上的東西放好（不要的丟垃圾桶）": "Put down what you're holding first (trash what you don't need)",
    "去拿生牛肉": "Get raw beef", "到冷凍庫拿{0}": "Get {0} from the freezer",
    "把{0}放到調理台的保溫區": "Put the {0} in the holding area at the prep table",
    "材料夠了，到調理台做「{0}」": "Ingredients ready — go make “{0}” at the prep table",
    // ---- 結束與排行榜 ----
    "打烊了！": "Closing time!", "教學完成！": "Tutorial complete!",
    "流失客人 {0} 位": "{0} customers lost", "最高連續 {0} 單": "Best streak {0}",
    "教學關不列入排行榜，準備好就挑戰第1關吧！": "The tutorial isn't ranked. Ready? Try Level 1!",
    "排行榜（{0}）": "Leaderboard ({0})", "上榜了！目前第 {0} 名": "You're on the board! Rank #{0}",
    "上榜失敗，請再試一次": "Couldn't submit. Please try again", "教學關沒有排行榜": "No leaderboard for the tutorial",
    "還沒有人上榜": "No entries yet", "排行榜暫時讀不到": "Leaderboard unavailable right now",
    // ---- 留言 ----
    "請先寫下留言內容": "Please write something first", "謝謝你的回饋！": "Thanks for your feedback!",
    "留言太頻繁了，休息一下再來": "Too many messages — please wait a while", "送出失敗，請稍後再試": "Couldn't send. Please try later",
  };

  let lang = "zh";
  try { lang = localStorage.getItem("lang") === "en" ? "en" : "zh"; } catch (err) { /* 瀏覽器不給存就用中文 */ }
  if (/[?&]lang=en\b/.test(location.search)) lang = "en";
  if (/[?&]lang=zh\b/.test(location.search)) lang = "zh";
  const missing = new Set();
  const CJK = /[\u4e00-\u9fff]/;

  // 餐點、食材等名稱（也處理「XX套餐」「N 份餐點」）
  function nm(name) {
    if (lang !== "en" || typeof name !== "string") return name;
    if (NAMES[name]) return NAMES[name];
    if (EN[name]) return EN[name];
    if (name.endsWith("套餐") && NAMES[name.slice(0, -2)]) return NAMES[name.slice(0, -2)] + " Combo";
    const multi = /^(\d+) 份餐點$/.exec(name);
    if (multi) return `${multi[1]} items`;
    if (CJK.test(name)) missing.add(name);
    return name;
  }

  // 介面文字：tr("中文{0}", 值)；值是名稱時一起翻譯
  function tr(text, ...args) {
    let out = text;
    if (lang === "en") {
      out = EN[text] ?? NAMES[text];
      if (out === undefined) { if (CJK.test(text)) missing.add(text); out = text; }
    }
    return out.replace(/\{(\d+)\}/g, (_, i) => {
      const v = args[Number(i)];
      return v === undefined || v === null ? "" : String(nm(v));
    });
  }

  // 顧客頭上的短名稱
  function shortName(name) {
    const text = nm(name);
    return lang === "en" ? text.split(" ")[0].slice(0, 7) : text.slice(0, 4);
  }

  // 套用到 HTML：data-i18n（文字）、data-i18n-placeholder、data-i18n-title、data-i18n-label
  function applyStatic(root) {
    (root || document).querySelectorAll("[data-i18n]").forEach((node) => {
      if (!node.dataset.key) node.dataset.key = node.textContent.trim();
      node.textContent = tr(node.dataset.key);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((n) => { n.placeholder = tr(n.dataset.i18nPlaceholder); });
    document.querySelectorAll("[data-i18n-title]").forEach((n) => { n.title = tr(n.dataset.i18nTitle); });
    document.querySelectorAll("[data-i18n-label]").forEach((n) => n.setAttribute("aria-label", tr(n.dataset.i18nLabel)));
    document.documentElement.lang = lang === "en" ? "en" : "zh-Hant";
    document.querySelectorAll(".lang-toggle").forEach((b) => { b.textContent = lang === "en" ? "中文" : "English"; });
  }

  function setLang(next) {
    lang = next === "en" ? "en" : "zh";
    try { localStorage.setItem("lang", lang); } catch (err) { /* 存不了就只影響這一頁 */ }
    document.cookie = `lang=${lang}; path=/; SameSite=Lax; max-age=31536000`;   // 員工登入頁也跟著換
    applyStatic();
  }

  window.I18N = { tr, nm, shortName, applyStatic, setLang, missing, get lang() { return lang; } };
})();
