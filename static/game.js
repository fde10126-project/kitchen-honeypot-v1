// 廚房小遊戲前端：俯視速食店廚房（版面照「關卡畫面設計」簡報）。
// 只負責畫面與送出操作；分數、訂單、熟度一律以後端回傳為準。
// 安全原則：後端或玩家給的文字一律用 textContent 顯示，不使用 innerHTML。
"use strict";

(() => {
  const { tr, nm, shortName } = window.I18N;
  const CFG = JSON.parse(document.getElementById("game-config").textContent);
  const $ = (id) => document.getElementById(id);
  const now = () => performance.now() / 1000;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ---------- 版面（世界座標 1200 × 600，對應簡報第 3 頁） ----------
  const W = 1200, H = 600, R = 20, SPEED = 300, REACH = 30;
  const RECTS = {
    counter: { x: 0, y: 0, w: 130, h: 600 },
    fryer: { x: 250, y: 0, w: 490, h: 118 },
    trash2: { x: 746, y: 14, w: 58, h: 90 },   // 炸爐和冷凍庫中間的垃圾桶
    freezer: { x: 810, y: 0, w: 252, h: 118 },
    supply: { x: 1080, y: 0, w: 120, h: 150 },
    table: { x: 150, y: 215, w: 705, h: 105 },
    buns: { x: 870, y: 200, w: 200, h: 150 },
    trash: { x: 165, y: 470, w: 110, h: 95 },
    beef: { x: 315, y: 440, w: 125, h: 145 },
    grill: { x: 460, y: 425, w: 365, h: 155 },
  };
  const OBSTACLES = Object.values(RECTS);
  const FRYER_ZONES = CFG.fryer_zones;                       // 薯條、辣雞排、雞排、雞塊、派、魚排
  const VATS = [];                                           // 每個炸槽屬於哪一區（派區只有 1 槽）
  FRYER_ZONES.forEach((zone) => { for (let k = 0; k < CFG.fryer_slots[zone]; k++) VATS.push({ zone, x: 255 + VATS.length * 44 }); });
  const FREEZER = ["薯條", "雞排", "辣雞排", "雞塊", "派", "魚排"];
  const HOLD_PRODUCTS = ["派", "薯條", "雞塊", "辣雞排", "雞排", "魚排", "牛肉"];
  const HOLD_SLOTS = 2;
  const MAX_STACK = 30;
  const SERVER_LATENCY = 0.7;
  const SIDES = CFG.sides;                                    // 薯條、雞塊、派：直接放進出餐盤
  const STACK = CFG.stack_step;                               // 三層巨堡的「疊起來」
  const available = (item) => Boolean(S && S.usable.has(item));   // 這一關菜單用不到的先鎖住
  const ingredientOk = available;

  const TARGETS = [];
  function target(id, rect, extra) { TARGETS.push({ id, rect, ...extra }); }
  VATS.forEach((v, i) => target("vat:" + i, { x: v.x, y: 22, w: 40, h: 90 }, { type: "vat", index: i, zone: v.zone }));
  FREEZER.forEach((item, i) => target("freezer:" + item, { x: 810 + i * 42, y: 0, w: 42, h: 118 },
    { type: "freezer", item }));
  target("beef", RECTS.beef, { type: "beef" });
  [0, 1].forEach((i) => target("grill:" + i, { x: 460 + i * 182.5, y: 425, w: 182.5, h: 155 },
    { type: "grill", index: i }));
  target("trash", RECTS.trash, { type: "trash" });
  target("trash2", RECTS.trash2, { type: "trash" });
  target("table", RECTS.table, { type: "table" });
  target("buns", RECTS.buns, { type: "table" });
  target("supply", RECTS.supply, { type: "supply" });
  target("counter", RECTS.counter, { type: "counter" });
  const byId = Object.fromEntries(TARGETS.map((t) => [t.id, t]));

  // ---------- 小工具 ----------
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  async function api(path, body) {
    const options = body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    };
    const res = await fetch("/api/" + path, options);
    if (!res.ok) {
      const err = new Error(path + " " + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  let lastToast = "";
  function toast(text, kind) {
    if (text === lastToast && $("toasts").childElementCount) return; // 同一句不要連續洗版
    lastToast = text;
    const node = el("div", "toast " + (kind || ""), text);
    $("toasts").append(node);
    setTimeout(() => { node.remove(); if (lastToast === text) lastToast = ""; }, 2600);
  }

  function clock(sec) {
    sec = Math.max(0, Math.ceil(sec));
    return String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");
  }

  function circleHitsRect(cx, cy, r, rc) {
    const nx = clamp(cx, rc.x, rc.x + rc.w), ny = clamp(cy, rc.y, rc.y + rc.h);
    return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
  }

  function distToRect(cx, cy, rc) {
    const nx = clamp(cx, rc.x, rc.x + rc.w), ny = clamp(cy, rc.y, rc.y + rc.h);
    return Math.hypot(cx - nx, cy - ny);
  }

  function blocked(x, y) {
    if (x < R || y < R || x > W - R || y > H - R) return true;
    return OBSTACLES.some((rc) => circleHitsRect(x, y, R, rc));
  }

  // ---------- 尋路（點地點移動用） ----------
  const CELL = 15, COLS = W / CELL, ROWS = H / CELL;
  const walkable = [];
  for (let c = 0; c < COLS; c++) {
    walkable.push([]);
    for (let r = 0; r < ROWS; r++) walkable[c].push(!blocked(c * CELL + CELL / 2, r * CELL + CELL / 2));
  }
  const cellOf = (x, y) => [clamp(Math.floor(x / CELL), 0, COLS - 1), clamp(Math.floor(y / CELL), 0, ROWS - 1)];
  const center = (c, r) => [c * CELL + CELL / 2, r * CELL + CELL / 2];

  function clearLine(x1, y1, x2, y2) {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 6);
    for (let i = 1; i <= steps; i++) {
      if (blocked(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps)) return false;
    }
    return true;
  }

  function findPath(sx, sy, tx, ty) {
    const [sc, sr] = cellOf(sx, sy), [tc, tr] = cellOf(tx, ty);
    if (blocked(tx, ty)) return null;
    const open_ = (c, r) => walkable[c][r] || (c === tc && r === tr);
    const key = (c, r) => c * ROWS + r;
    const open = [[sc, sr]], came = new Map(), g = new Map([[key(sc, sr), 0]]);
    const h = (c, r) => Math.hypot(c - tc, r - tr);
    const f = new Map([[key(sc, sr), h(sc, sr)]]);
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f.get(key(...open[i])) < f.get(key(...open[bi]))) bi = i;
      const [c, r] = open.splice(bi, 1)[0];
      if (c === tc && r === tr) {
        const cells = [[c, r]];
        let k = key(c, r);
        while (came.has(k)) { const p = came.get(k); cells.unshift(p); k = key(...p); }
        let pts = cells.map(([cc, rr]) => center(cc, rr));
        pts[pts.length - 1] = [tx, ty];
        const out = [];
        let from = [sx, sy], i = 0;          // 能直走就直走，路線比較自然
        while (i < pts.length) {
          let j = pts.length - 1;
          while (j > i && !clearLine(from[0], from[1], pts[j][0], pts[j][1])) j--;
          out.push(pts[j]);
          from = pts[j];
          i = j + 1;
        }
        return out;
      }
      for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
        if (!dc && !dr) continue;
        const nc = c + dc, nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS || !open_(nc, nr)) continue;
        if (dc && dr && (!open_(c + dc, r) || !open_(c, r + dr))) continue;
        const ng = g.get(key(c, r)) + (dc && dr ? 1.414 : 1);
        if (ng < (g.get(key(nc, nr)) ?? Infinity)) {
          came.set(key(nc, nr), [c, r]);
          g.set(key(nc, nr), ng);
          f.set(key(nc, nr), ng + h(nc, nr));
          if (!open.some(([oc, or]) => oc === nc && or === nr)) open.push([nc, nr]);
        }
      }
    }
    return null;
  }

  function accessPoint(t) {
    // 站點旁邊可以站的位置裡，離廚師最近的
    const rc = t.rect, d = R + 6, pts = [];
    for (let x = rc.x; x <= rc.x + rc.w; x += 10) { pts.push([x, rc.y - d], [x, rc.y + rc.h + d]); }
    for (let y = rc.y; y <= rc.y + rc.h; y += 10) { pts.push([rc.x - d, y], [rc.x + rc.w + d, y]); }
    const ok = pts.filter(([x, y]) => !blocked(x, y));
    ok.sort((a, b) => Math.hypot(a[0] - chef.x, a[1] - chef.y) - Math.hypot(b[0] - chef.x, b[1] - chef.y));
    return ok[0] || null;
  }

  // ---------- 狀態 ----------
  let S = null;
  const chef = { x: 1130, y: 390, fx: -1, fy: 0, path: [], goal: null, carry: null, walk: 0 };
  const keys = new Set();

  function newGame(start) {
    const t = now();
    return {
      gameId: start.game_id, level: start.level, name: start.name, ranked: start.ranked,
      burnAfter: start.burn_after, hints: start.hints, seconds: start.seconds, defectsOk: start.allow_defects,
      menu: start.menu, usable: usableOf(start.menu), multiplier: start.multiplier,
      streakOn: start.streak_bonus, queueOn: start.queue, queue: [], queueAt: t, lost: 0, chain: 0, bonus: 0,
      startAt: t, endAt: t + start.seconds, score: 0, rush: false, over: false, served: 0,
      orders: new Map(), focus: null, panelOpen: false, busy: false,
      pollTimer: null, polling: false, pollAgain: false,
      grills: [null, null], vats: Array(VATS.length).fill(null),
      holding: Object.fromEntries(HOLD_PRODUCTS.map((p) => [p, Array(HOLD_SLOTS).fill(null)])),
      spots: [newSpot(), newSpot()], activeSpot: 0, leaving: [], hint: null,
    };
  }

  function newSpot() { return { order: null, target: null, steps: [], heel: null, big: null, side: null }; }

  function usableOf(menu) {
    // 這一關會用到的食材與熟食
    const set = new Set();
    for (const name of menu) { set.add(name); for (const step of CFG.menu[name].steps) set.add(step); }
    return set;
  }

  // 組裝位置上目前放了哪些步驟（三層巨堡：中層麵包那段＋大麵包底那段）
  function stepsOf(sp) { return sp.big ? [...sp.big.club, ...sp.big.base] : sp.side ? [sp.side] : sp.steps; }
  function filled(sp) { return Boolean(sp.big || sp.side || sp.steps.length); }

  // ---------- 保溫區庫存 ----------
  function stock(item, t = now()) {
    return (S.holding[item] || []).reduce((sum, s) => sum + (s && s.expiresAt > t ? s.count : 0), 0);
  }

  function reserved(item) {
    // 已經放在組裝位置或出餐盤上、還沒送出的份數（送出時後端才扣庫存）
    let n = S.spots.reduce((sum, sp) => sum + stepsOf(sp).filter((x) => x === item).length, 0);
    for (const o of S.orders.values()) for (const x of o.tray) n += x.steps.filter((y) => y === item).length;
    return n;
  }

  const left = (item) => stock(item) - reserved(item);
  const QUALITY_TEXT = { raw: "生的", burned: "焦的", bad: "不合格" };
  const qText = (q) => tr(QUALITY_TEXT[q]);

  function liveSlots(item, t = now()) {
    // 依起鍋時間排序（先進先出，跟後端一致）
    return (S.holding[item] || []).map((s, i) => ({ s, i }))
      .filter(({ s }) => s && s.expiresAt > t && s.count > 0).sort((a, b) => a.s.lifted - b.s.lifted);
  }

  function qualityAt(item, k) {
    // 第 k 份（從 0 算）會用到哪一盤的品質
    for (const { s } of liveSlots(item)) { if (k < s.count) return s.quality || "ok"; k -= s.count; }
    return "ok";
  }

  function goodLeft(item) {
    // 還沒被組裝位置預留、而且品質正常的份數
    let k = reserved(item), good = 0;
    for (const { s } of liveSlots(item)) {
      const usable = Math.max(0, s.count - k);
      k = Math.max(0, k - s.count);
      if ((s.quality || "ok") === "ok") good += usable;
    }
    return good;
  }

  async function discardSlot(item, i) {
    const s = S.holding[item][i], game = S;
    if (!s) return;
    S.holding[item][i] = null;
    renderPanel();
    try { await api("cook/discard", { game_id: game.gameId, batch_id: s.batchId }); } catch (err) { /* 前端已經丟掉 */ }
    toast(tr("保溫區的{0} ×{1}{2} 丟掉了", item, s.count, s.quality && s.quality !== "ok" ? "（" + qText(s.quality) + "）" : ""));
  }

  function consume(steps) {
    const t = now();
    for (const item of Object.keys(CFG.cook)) {
      let need = steps.filter((x) => x === item).length;
      const slots = S.holding[item]
        .map((s, i) => ({ s, i })).filter(({ s }) => s && s.expiresAt > t && s.count > 0)
        .sort((a, b) => a.s.lifted - b.s.lifted);
      for (const { s } of slots) {
        if (need <= 0) break;
        const used = Math.min(need, s.count);
        s.count -= used;
        need -= used;
      }
      S.holding[item] = S.holding[item].map((s) => (s && s.count > 0 ? s : null));
    }
  }

  function putInHolding(tray) {
    const slots = S.holding[tray.item];
    const i = slots.findIndex((s) => !s || s.count <= 0 || s.expiresAt <= now());
    if (i < 0) { toast(tr("保溫區的{0}放滿了，先用掉再放", tray.item), "bad"); return false; }
    slots[i] = { count: tray.count, expiresAt: tray.expiresAt, keep: tray.keep, lifted: tray.lifted,
                 quality: tray.quality, batchId: tray.batchId };
    toast(tr("{0} ×{1} 放進保溫區", tray.item, tray.count) + (tray.quality !== "ok" ? tr("（{0}，客人吃到會抗議）", qText(tray.quality)) : ""),
          tray.quality !== "ok" ? "bad" : "");
    return true;
  }

  // ---------- 訂單與顧客 ----------
  function applyState(r) {
    if (typeof r.score === "number") S.score = r.score;
    if (typeof r.chain === "number") S.chain = r.chain;
    if (typeof r.bonus === "number") S.bonus = r.bonus;
    if (typeof r.lost === "number") {
      if (r.lost > S.lost) toast(tr("排隊的客人等太久，走了 {0} 位", r.lost - S.lost), "bad");
      S.lost = r.lost;
    }
    if (Array.isArray(r.queue)) { S.queue = r.queue; S.queueAt = now(); }
    if (typeof r.rush === "boolean" && r.rush !== S.rush) {
      S.rush = r.rush;
      toast(S.rush ? tr("大批顧客來了！金幣 ×1.5") : tr("人潮散去，把剩下的單清完吧"), "rush");
    }
    for (const id of r.expired || []) {
      const order = S.orders.get(id);
      if (!order) continue;
      leave(order, "angry");
      removeOrder(id);
      toast(tr("客人等太久走了，向顧客致歉 −{0} 金幣", Math.floor(order.coins * CFG.apology_ratio)), "bad");
    }
  }

  function schedulePoll(sec) {
    if (!S || S.over) return;
    clearTimeout(S.pollTimer);
    S.pollTimer = setTimeout(poll, Math.max(0, sec) * 1000);
  }

  function nextExpiry() {
    let soonest = Infinity;
    for (const o of S.orders.values()) if (!o.late) soonest = Math.min(soonest, o.deadline - now() + SERVER_LATENCY);
    return soonest;
  }

  async function poll() {
    const game = S;
    if (!game || game.over) return;
    if (now() >= game.endAt) { endGame(); return; }
    if (game.polling) { game.pollAgain = true; return; }
    game.polling = true;
    let next = 2;
    try {
      const r = await api("order/new", { game_id: game.gameId });
      if (game !== S || game.over) return;
      applyState(r);
      if (r.over) { game.polling = false; endGame(); return; }
      if (r.order_id) { addOrder(r); next = r.next_in; } else { next = r.wait; }
    } catch (err) {
      next = 2;
    } finally {
      game.polling = false;
    }
    if (game !== S || game.over) return;
    if (game.pollAgain) { game.pollAgain = false; next = 0; }
    schedulePoll(Math.min(next + 0.05, nextExpiry(), game.endAt - now() + 0.05));
  }

  function addOrder(r) {
    const t = now();
    const items = r.items || [{ name: r.item, steps: r.steps, coins: r.coins }];
    const order = { id: r.order_id, name: r.item, items, coins: r.coins, tray: [], created: t,
                    patience: r.patience, deadline: t + r.patience, late: false,
                    color: ["#e8862a", "#3c8d5a", "#2b6676", "#9b5d9e", "#c46a4a"][S.orders.size % 5] };
    const card = el("div", "order");
    const head = el("div", "order-head");
    head.append(el("span", null, nm(order.name)), el("small", null, tr("{0} 金幣", order.coins)));
    card.append(head);
    order.chips = [];
    if (items.length > 1) {   // 套餐、多餐點：列出每一樣，放上出餐盤的打勾
      const list = el("div", "order-items");
      order.chips = items.map((it) => list.appendChild(el("span", null, nm(it.name))));
      card.append(list);
    }
    const bar = el("div", "bar");
    order.fill = bar.appendChild(el("i"));
    order.timeText = el("div", "time");
    card.append(bar, order.timeText);
    card.addEventListener("click", () => selectOrder(order.id));
    order.card = card;
    S.orders.set(order.id, order);
    layoutOrders();
    if (!S.focus) selectOrder(order.id);
    toast(tr("新訂單：{0}", order.name));
  }

  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  function matchTray(order) {
    // 每個要求的餐點，出餐盤上有沒有一份做對的
    const used = order.tray.map(() => false);
    return order.items.map((it) => {
      const j = order.tray.findIndex((x, k) => !used[k] && same(x.steps, it.steps));
      if (j < 0) return false;
      used[j] = true;
      return true;
    });
  }

  function missingItems(order) {
    const done = matchTray(order);
    return order.items.filter((_, i) => !done[i]);
  }

  function updateCard(order) {
    const done = matchTray(order);
    order.chips.forEach((chip, i) => chip.classList.toggle("done", done[i]));
  }

  function removeOrder(id) {
    S.orders.delete(id);
    if (S.focus === id) S.focus = null;
    for (const sp of S.spots) if (sp.order === id) sp.order = null;
    layoutOrders();
    if (!S.focus) {
      const next = [...S.orders.values()].find((o) => !o.late);
      if (next) selectOrder(next.id);
    }
    renderPanel();
  }

  function layoutOrders() {
    const visible = [...S.orders.values()].slice(0, CFG.visible_orders);
    $("order-list").replaceChildren(...visible.map((o) => o.card));
    const hidden = S.orders.size - visible.length;
    $("more").hidden = hidden <= 0;
    $("more").textContent = "+" + hidden;
  }

  function selectOrder(id) {
    S.focus = id;
    const sp = S.spots[S.activeSpot];
    if (S.panelOpen && filled(sp) && !S.orders.has(sp.order)) sp.order = id; // 幫做好一半的那份指定訂單
    for (const o of S.orders.values()) o.card.classList.toggle("selected", o.id === id);
    renderPanel();
  }

  function leave(order, mood) {
    const i = [...S.orders.keys()].indexOf(order.id);
    S.leaving.push({ y: 50 + Math.max(0, i) * 68, color: order.color, mood, t0: now() });
  }

  // ---------- 站點操作 ----------
  function carryText(c) {
    if (!c) return "";
    if (c.kind === "raw") return tr("生牛肉 ×6");
    if (c.kind === "frozen") return tr("冷凍{0}", c.item);
    return tr("{0} ×{1}（{2}）", c.item, c.count, c.quality && c.quality !== "ok" ? qText(c.quality) : tr("熟"));
  }

  async function interact(t) {
    if (!S || S.over || !t) return;
    const c = chef.carry;
    switch (t.type) {
      case "freezer":
        if (!available(t.item)) return toast(tr("這一關用不到{0}", t.item));
        if (c) return toast(tr("手上已經有東西了"));
        chef.carry = { kind: "frozen", item: t.item };
        return;
      case "beef":
        if (c) return toast(tr("手上已經有東西了"));
        chef.carry = { kind: "raw", item: "牛肉" };
        return;
      case "vat": return useVat(t);
      case "grill": return useGrill(t);
      case "trash":
        if (!c) return toast(tr("手上沒有東西"));
        chef.carry = null;
        return toast(tr("{0} 丟掉了", carryText(c)));
      case "table":
        if (c && c.kind === "cooked") { if (putInHolding(c)) chef.carry = null; return; }
        if (c) return toast(c.kind === "raw" ? tr("生牛肉要先拿去煎台煎") : tr("冷凍炸物要先拿去炸爐炸"));
        return openPanel();
      case "supply": return toast(tr("物料補貨區還沒開放"));
      default: return toast(tr("在調理台把餐點放上出餐盤，湊齊了會自動送到櫃台"));
    }
  }

  async function startCook(slotList, i, item, zone) {
    const game = S;
    slotList[i] = { pending: true, item, zone };
    chef.carry = null;
    try {
      const r = await api("cook/start", { game_id: game.gameId, item, zone });
      if (game !== S) return;
      const readyAt = now() + r.ready_in;
      slotList[i] = { id: r.batch_id, item, zone, readyAt, burnAt: readyAt + game.burnAfter, total: r.ready_in, onion: false };
    } catch (err) {
      slotList[i] = null;
      chef.carry = { kind: item === "牛肉" ? "raw" : "frozen", item };
      toast(tr("下鍋失敗，請再試一次"), "bad");
    }
  }

  async function lift(slotList, i, early = false) {
    const b = slotList[i], game = S;
    if (chef.carry) return toast(tr("手上有東西，先放下才能起鍋"));
    b.lifting = true;
    const sentAt = now();  // 保溫從「送出起鍋請求」算起，前端一定比後端早過期，不會用到後端已過期的庫存
    try {
      const body = { game_id: game.gameId, batch_id: b.id };
      if (early) body.early = true;
      const r = await api("cook/lift", body);
      if (game !== S) return;
      slotList[i] = null;
      const why = { burned: "焦掉了", bad: "放錯炸槽，品質不合格", raw: "還是生的" }[r.result];
      if (!r.count) return toast(tr("{0}{1}，整批丟掉", b.item, why || ""), "bad");
      if (why) toast(tr("{0}{1}！還是能用，但客人吃到會抗議（可以丟垃圾桶）", b.item, why), "bad");
      chef.carry = { kind: "cooked", item: b.item, count: r.count, keep: r.keep, lifted: sentAt, expiresAt: sentAt + r.keep,
                     quality: r.result === "ok" ? "ok" : r.result, batchId: r.batch_id };
    } catch (err) {
      b.lifting = false;
    }
  }

  function tooEarly(list, i, b, what) {
    // 新手教學：擋住；正常關卡：連按兩次可以提早起鍋（生的）
    const n = now();
    if (!S.defectsOk) return toast(tr("{0}還沒{1}好（{2} 秒）", b.item, what, Math.ceil(b.readyAt - n)));
    if (b.armed && n - b.armed < 2.5) return lift(list, i, true);
    b.armed = n;
    return toast(tr("{0}還沒{1}好！2 秒內再按一次會提早起鍋（生的，客人會抗議）", b.item, what));
  }

  function useVat(t) {
    const b = S.vats[t.index], c = chef.carry;
    if (b) {
      if (b.pending || b.lifting) return;
      if (now() < b.readyAt) return tooEarly(S.vats, t.index, b, "炸");
      return lift(S.vats, t.index);
    }
    if (!c) return toast(tr("先到冷凍庫拿炸物"));
    if (c.kind === "raw") return toast(tr("牛肉要放煎台"));
    if (c.kind === "cooked") return toast(tr("熟食要放到調理台的保溫區"));
    if (!available(t.zone)) return toast(tr("這一關用不到{0}區", t.zone));
    return startCook(S.vats, t.index, c.item, t.zone);
  }

  function useGrill(t) {
    const b = S.grills[t.index], c = chef.carry;
    if (b) {
      if (b.pending || b.lifting) return;
      const n = now();
      if (n < b.readyAt) return tooEarly(S.grills, t.index, b, "煎");
      if (!b.onion && n < b.burnAt) { b.onion = true; return toast(tr("撒上碎洋蔥了，再按一次拿起來")); }
      return lift(S.grills, t.index);
    }
    if (!c) return toast(tr("先到旁邊拿生牛肉"));
    if (c.kind === "frozen") return toast(tr("炸物要放炸爐"));
    if (c.kind === "cooked") return toast(tr("熟食要放到調理台的保溫區"));
    return startCook(S.grills, t.index, "牛肉", "煎台");
  }

  function nearestTarget() {
    let best = null, bestScore = Infinity;
    for (const t of TARGETS) {
      const d = distToRect(chef.x, chef.y, t.rect);
      if (d > R + REACH) continue;
      const cx = t.rect.x + t.rect.w / 2, cy = t.rect.y + t.rect.h / 2;
      const len = Math.hypot(cx - chef.x, cy - chef.y) || 1;
      const facing = ((cx - chef.x) * chef.fx + (cy - chef.y) * chef.fy) / len;
      const score = d - facing * 14 + (t.type === "counter" ? 40 : 0);
      if (score < bestScore) { bestScore = score; best = t; }
    }
    return best;
  }

  function goTo(x, y, t) {
    const dest = t ? accessPoint(t) : [x, y];
    if (!dest) return;
    if (t && distToRect(chef.x, chef.y, t.rect) <= R + REACH) { chef.path = []; chef.goal = null; interact(t); return; }
    const path = findPath(chef.x, chef.y, dest[0], dest[1]);
    if (!path) return;
    chef.path = path;
    chef.goal = t || null;
  }

  // ---------- 調理台（簡報第 6 頁） ----------
  const BUNS = [{ name: "麵包", top: "麵包頭", heel: "麵包底" },
                { name: "芝麻麵包", top: "芝麻麵包頭", heel: "芝麻麵包底" },
                { name: "大麵包", top: "大麵包頭", heel: "大麵包底" }];
  const TOPPINGS = ["起司片", "酸黃瓜", "生菜"];
  const SAUCES = ["紅醬", "黃醬"];
  const SPECIAL = ["塔塔醬", "雞堡醬", "特調醬"];
  const LAYER = {
    "麵包頭": "bun-top", "麵包底": "bun-bottom", "芝麻麵包頭": "bun-top sesame", "芝麻麵包底": "bun-bottom sesame",
    "大麵包頭": "bun-top sesame", "大麵包底": "bun-bottom sesame", "中層麵包": "bun-bottom",
    "黃醬": "sauce-y", "紅醬": "sauce-r", "雞堡醬": "sauce-w", "塔塔醬": "sauce-w", "特調醬": "sauce-r",
    "酸黃瓜": "pickle", "起司片": "cheese", "生菜": "lettuce", "牛肉": "patty", "雞排": "chicken", "薯條": "fries",
    "辣雞排": "chicken", "魚排": "chicken",
  };
  const BIN_ICON = { "紅醬": "bottle-r", "黃醬": "bottle-y", "雞堡醬": "bottle-w", "塔塔醬": "bottle-w", "特調醬": "bottle-r" };
  const panelNodes = { holding: {}, bins: {}, spots: [] };

  function bin(name, icon, locked, onClick, key) {
    const node = el("button", "bin" + (locked ? " locked" : ""));
    node.type = "button";
    node.dataset.key = key;
    node.append(el("span", "ing " + icon), el("span", null, nm(name)));
    if (locked) node.append(el("span", "lock", tr("這關不用")));
    node.addEventListener("click", () => (locked ? toast(tr("這一關用不到{0}", name)) : onClick()));
    panelNodes.bins[key] = node;
    return node;
  }

  function buildPanel() {
    panelNodes.holding = {}; panelNodes.bins = {}; panelNodes.spots = [];
    shownHintKey = null;
    $("holding").replaceChildren(...HOLD_PRODUCTS.map((p) => {
      const col = el("div", "hold-col" + (available(p) ? "" : " locked"));
      col.append(el("div", null, p === "薯條" ? tr("炸好薯條區") : nm(p)));
      col.title = SIDES.includes(p) ? tr("點一下拿到組裝位置") : "";
      panelNodes.holding[p] = [];
      for (let i = 0; i < HOLD_SLOTS; i++) {
        const slot = el("div", "hold-slot");
        slot.dataset.key = "hold:" + p;
        const count = el("b"), tag = el("span", "qtag"), bar = el("div", "bar"), fill = bar.appendChild(el("i"));
        const drop = el("button", "drop", tr("丟掉"));
        drop.type = "button";
        drop.dataset.key = `discard:${p}:${i}`;
        drop.addEventListener("click", (e) => { e.stopPropagation(); discardSlot(p, i); });
        slot.append(count, tag, bar, drop);
        slot.addEventListener("click", () => takeCooked(p));
        panelNodes.holding[p].push({ slot, count, tag, bar, fill, drop });
        col.append(slot);
      }
      return col;
    }));
    $("bins-topping").replaceChildren(...TOPPINGS.map((n) => bin(n, LAYER[n], !ingredientOk(n), () => addLayer(n), "bin:" + n)));
    $("bins-sauce").replaceChildren(...SAUCES.map((n) => bin(n, BIN_ICON[n], !ingredientOk(n), () => addLayer(n), "bin:" + n)));
    $("bins-special").replaceChildren(...SPECIAL.map((n) => bin(n, BIN_ICON[n], !ingredientOk(n), () => addLayer(n), "bin:" + n)));
    $("bins-bun").replaceChildren(...BUNS.map((b) => {
      const node = bin(b.name, "", !ingredientOk(b.top), () => takeBun(b), "bun:" + b.name);
      node.firstChild.replaceWith(bunIcon(b.name));
      return node;
    }));
    $("spots").replaceChildren(...S.spots.map((sp, i) => {
      const node = el("div", "spot");
      const head = el("div", "spot-head"), title = el("span"), sub = el("small");
      head.append(title, sub);
      const recipe = el("div", "recipe-line");
      const body = el("div", "spot-body");
      const heel = el("div", "half"), crown = el("div", "half");
      heel.dataset.key = `half:${i}:base`;
      crown.dataset.key = `half:${i}:club`;
      heel.addEventListener("click", (e) => { e.stopPropagation(); pickPart(i, "base"); });
      crown.addEventListener("click", (e) => { e.stopPropagation(); pickPart(i, "club"); });
      body.append(heel, crown);   // 俯視：兩片麵包切面朝上放在包裝紙上
      const actions = el("div", "spot-actions");
      const clear = el("button", "small", tr("清掉"));
      clear.type = "button";
      clear.dataset.key = "clear:" + i;
      clear.addEventListener("click", (e) => { e.stopPropagation(); clearSpot(i); });
      const wrap = el("button", "small primary", tr("蓋上包裝・放上出餐盤"));
      wrap.type = "button";
      wrap.dataset.key = "wrap:" + i;
      wrap.addEventListener("click", (e) => { e.stopPropagation(); serve(i); });
      actions.append(clear, wrap);
      node.append(head, recipe, body, actions);
      node.addEventListener("click", () => { S.activeSpot = i; renderPanel(); });
      panelNodes.spots.push({ node, title, sub, recipe, heel, crown, clear, wrap });
      return node;
    }));
  }

  function openPanel() {
    S.panelOpen = true;
    chef.path = []; chef.goal = null;
    $("panel").hidden = false;
    renderPanel();
  }

  function closePanel() {
    if (!S) return;
    S.panelOpen = false;
    $("panel").hidden = true;
  }

  function activeSpot() { return S.spots[S.activeSpot]; }

  function freeSpot() {
    let sp = activeSpot();
    if (filled(sp)) {
      const free = S.spots.findIndex((x) => !filled(x));
      if (free < 0) { toast(tr("兩個位置都在用，先把做好的放上出餐盤或清掉")); return null; }
      S.activeSpot = free;
      sp = activeSpot();
    }
    return sp;
  }

  function burgersMissing(order) {
    // 還沒放上出餐盤、也沒有在組裝位置上做的漢堡
    const doing = S.spots.filter((x) => x.order === order.id && filled(x)).map((x) => x.target);
    const out = [];
    for (const it of missingItems(order)) {
      if (SIDES.includes(it.name)) continue;
      const k = doing.indexOf(it.name);
      if (k >= 0) { doing.splice(k, 1); continue; }
      out.push(it);
    }
    return out;
  }

  function takeBun(b) {
    const order = S.orders.get(S.focus);
    if (!order) return toast(tr("先點上方的訂單，選要做哪一張"));
    const todo = burgersMissing(order);
    if (!todo.length) {
      return toast(missingItems(order).length ? tr("這張單還缺的是薯條、雞塊或派，直接點保溫區") : tr("這張單的漢堡都做好了"));
    }
    const sp = freeSpot();
    if (!sp) return;
    const big = b.name === "大麵包";
    const match = todo.find((it) => (big ? it.steps[0] === "中層麵包" : it.steps[0] === b.top)) || todo[0];
    sp.order = order.id;
    sp.target = match.name;
    if (big) {
      sp.big = { club: ["中層麵包"], base: ["大麵包底"], part: "club", stacked: false };
      sp.steps = [];
      sp.heel = null;
    } else {
      sp.big = null;
      sp.steps = [b.top];
      sp.heel = b.heel;
    }
    renderPanel();
  }

  // 三層巨堡：上下兩層都有的料（特調醬、生菜、牛肉）按第一下放右邊（中層麵包）、第二下放左邊（大麵包底）；
  // 只有一邊有的料（酸黃瓜、起司片）放到目前選的那一邊
  function shared(name) {
    const r = CFG.menu["三層巨堡"].steps;
    return r.slice(0, 5).includes(name) && r.slice(5, 10).includes(name);
  }

  function routePart(sp, name) {
    if (!shared(name)) return sp.big.part;
    const n = (arr) => arr.filter((x) => x === name).length;
    return n(sp.big.club) <= n(sp.big.base) ? "club" : "base";
  }

  function pickPart(i, part) {
    // 三層巨堡：點哪一邊的麵包，配料就加到哪一邊
    S.activeSpot = i;
    const sp = S.spots[i];
    if (sp.big && !sp.big.stacked) sp.big.part = part;
    renderPanel();
  }

  function addLayer(name) {
    const sp = activeSpot();
    if (!filled(sp)) return toast(tr("先從右邊麵包架拿麵包"));
    if (sp.side) return toast(tr("這格是{0}，不能加配料", sp.side));
    if (sp.big) {
      if (sp.big.stacked) return toast(tr("已經疊起來了，蓋上大麵包頭就好"));
      const part = sp.big[routePart(sp, name)];
      if (part.length >= MAX_STACK) return;
      part.push(name);
    } else {
      if (sp.steps.length >= MAX_STACK) return;
      sp.steps.push(name);
    }
    renderPanel();
  }

  function popLayer() {
    const sp = activeSpot();
    if (sp.side) return clearSpot(S.activeSpot);
    if (sp.big) {
      if (sp.big.stacked) sp.big.stacked = false;
      else if (sp.big[sp.big.part].length > 1) sp.big[sp.big.part].pop();
      else return clearSpot(S.activeSpot);
    } else if (sp.steps.length > 1) sp.steps.pop();
    else return clearSpot(S.activeSpot);
    renderPanel();
  }

  function takeCooked(item) {
    if (!available(item)) return toast(tr("這一關用不到{0}", item));
    if (left(item) <= 0) return toast(tr("保溫區沒有{0}了，先去{1}", item, item === "牛肉" ? "煎" : "炸"));
    if (SIDES.includes(item)) {   // 薯條、雞塊、派：拿到組裝位置，再裝袋放上出餐盤
      const order = S.orders.get(S.focus);
      if (!order) return toast(tr("先點上方的訂單，選要做哪一張"));
      const sp = freeSpot();
      if (!sp) return;
      Object.assign(sp, newSpot(), { order: order.id, target: item, side: item });
      return renderPanel();
    }
    addLayer(item);
  }

  function putOnTray(order, steps) {
    if (order.tray.length >= order.items.length) return toast(tr("這張單的出餐盤已經放滿了"));
    order.tray.push({ steps });
    updateCard(order);
    renderPanel();
    if (order.tray.length >= order.items.length) submitOrder(order);   // 湊齊了自動送到櫃台
  }

  function dropFromTray(order, k) {
    if (order.sending) return;
    order.tray.splice(k, 1);
    updateCard(order);
    renderPanel();
    toast(tr("從出餐盤拿掉，丟掉了"));
  }

  function clearSpot(i) {
    S.spots[i] = newSpot();
    S.activeSpot = i;
    renderPanel();
  }

  function serve(i) {
    // 組裝位置做好的漢堡包好、放上出餐盤；三層巨堡要先「疊起來」
    if (!S || S.over) return;
    const sp = S.spots[i];
    if (!filled(sp)) return toast(tr("這格還是空的"));
    if (sp.big && !sp.big.stacked) {
      if (sp.big.club.length < 2 || sp.big.base.length < 2) return toast(tr("兩邊麵包都放好配料再疊起來"));
      sp.big.stacked = true;
      return renderPanel();
    }
    const order = S.orders.get(sp.order) || S.orders.get(S.focus);
    if (!order) return toast(tr("這份沒有對應的訂單，點上方訂單指定給它"));
    if (order.tray.length >= order.items.length) return toast(tr("這張單的出餐盤已經放滿了"));
    const steps = sp.big ? [...sp.big.club, ...sp.big.base, STACK, "大麵包頭"] : sp.side ? [sp.side] : [...sp.steps, sp.heel];
    S.spots[i] = newSpot();
    putOnTray(order, steps);
  }

  async function submitOrder(order) {
    const game = S;
    if (!game || game.over || order.sending) return;
    const steps = order.tray.map((x) => x.steps), flat = steps.flat();
    // 出餐盤只是預留保溫區的份數，送出時後端才扣庫存。保溫區那盤過期或被丟掉時照樣送出，
    // 會被後端判成 no_stock（作弊），所以先在前端擋下來。
    const soon = now() + SERVER_LATENCY;
    for (const item of Object.keys(CFG.cook)) {
      const need = flat.filter((x) => x === item).length;
      if (need && stock(item, soon) < need) {
        return toast(tr("保溫區的{0}已經過期或丟掉了，出餐盤上用到它的那份要拿掉重做", item), "bad");
      }
    }
    const elapsed = now() - order.created;
    const ratio = Math.max(0, (order.deadline - now()) / order.patience);
    order.sending = true;
    try {
      const r = await api("order/submit", {
        game_id: game.gameId, order_id: order.id, items: steps,
        cook_time: Math.min(200, Math.round(elapsed * 10) / 10),
        tips: Math.min(CFG.max_tips, Math.round(5 * ratio)),  // 越快送越多小費（前端參考值，後端另外驗證）
      });
      if (game !== S) return;
      if (r.result === "timeout") {
        toast(tr("這張單已經逾時了"), "bad");
      } else {
        consume(flat);
        if (r.result === "ok") {
          const extra = r.order_bonus ? tr("（連續獎勵 +{0}）", r.order_bonus) : "";
          toast(tr("{0} 送到櫃台！+{1} 金幣{2}", order.name, r.coins, extra), "good");
          game.served++;
          leave(order, "happy");
        } else if (r.result === "complaint") {
          const words = { raw: "沒熟的", burned: "焦掉的", bad: "品質不合格的" };
          const what = (r.defects || []).map((q) => tr(words[q] || "不合格的")).join(tr("、")) || tr("不合格的");
          toast(tr("客人吃到{0}餐點，抗議了！訂單失敗，來客變慢", what), "bad");
          leave(order, "angry");
        } else { toast(tr("做錯了，客人只付 {0} 金幣", r.coins), "bad"); leave(order, "meh"); }
      }
      removeOrder(order.id);
      applyState(r);
      schedulePoll(0);
    } catch (err) {
      order.sending = false;
      toast(tr("送出失敗，請再試一次"), "bad");
    }
  }

  function guessName(steps) {
    const hit = Object.entries(CFG.menu).find(([, m]) => same(m.steps, steps));
    return hit ? hit[0] : tr("做錯的餐點");
  }

  function renderTray() {
    const box = $("tray"), order = S.orders.get(S.focus);
    const sig = order ? JSON.stringify([order.id, order.tray]) : "none";
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    if (!order) { box.replaceChildren(el("h3", null, tr("出餐盤")), el("small", null, tr("先點上方的訂單"))); return; }
    const done = matchTray(order);
    const need = el("div", "tray-need");
    order.items.forEach((it, i) => need.append(el("span", done[i] ? "done" : null, nm(it.name))));
    const items = el("div", "tray-items");
    order.tray.forEach((x, k) => {
      const chip = el("button", "chip", nm(guessName(x.steps)) + " ✕");
      chip.type = "button";
      chip.title = tr("拿掉（丟掉）");
      chip.addEventListener("click", (e) => { e.stopPropagation(); dropFromTray(order, k); });
      items.append(chip);
    });
    if (!order.tray.length) items.append(el("small", null, tr("組裝位置做好的餐點按「放上出餐盤」會放到這裡，湊齊自動送出")));
    box.replaceChildren(el("h3", null, tr("出餐盤 → {0}（{1}/{2}）", order.name, order.tray.length, order.items.length)), need, items);
  }

  function renderPanel() {
    if (!S || !panelNodes.spots.length) return;
    const t = now();
    for (const p of HOLD_PRODUCTS) {
      const slots = S.holding[p];
      const firstLive = liveSlots(p, t)[0];
      panelNodes.holding[p].forEach((n, i) => {
        const s = slots[i];
        const live = s && s.expiresAt > t && s.count > 0;
        const q = live ? s.quality || "ok" : "ok";
        n.slot.classList.toggle("filled", Boolean(live));
        n.slot.classList.toggle("defect", q !== "ok");
        n.slot.classList.toggle("next", Boolean(live && firstLive && firstLive.i === i && liveSlots(p, t).length > 1));
        n.count.textContent = live ? tr("{0} ×{1}", p, s.count) : tr("空");
        n.tag.textContent = q !== "ok" ? qText(q) : "";
        n.drop.hidden = !live;
        n.bar.hidden = !live;
        if (live) {
          const ratio = (s.expiresAt - t) / s.keep;
          n.fill.style.width = 100 * ratio + "%";
          n.bar.className = "bar" + (ratio < 0.3 ? " warn" : "");
        }
      });
    }
    S.spots.forEach((sp, i) => {
      const n = panelNodes.spots[i], order = S.orders.get(sp.order);
      n.node.classList.toggle("active", i === S.activeSpot);
      const qualities = spotQualities(i);
      const sig = JSON.stringify([sp, order ? order.id : null, qualities]);
      if (n.sig === sig) return;   // 內容沒變就不重畫，避免點擊被吃掉
      n.sig = sig;
      n.title.textContent = filled(sp) ? (order ? "→ " + nm(sp.target) : tr("（訂單已取消）")) : tr("位置 {0}", i + 1);
      n.sub.textContent = filled(sp) && order ? nm(order.name) : "";
      const recipe = sp.target ? CFG.menu[sp.target].steps : [];
      n.heel.classList.toggle("picked", Boolean(sp.big && !sp.big.stacked && sp.big.part === "base"));
      n.crown.classList.toggle("picked", Boolean(sp.big && !sp.big.stacked && sp.big.part === "club"));
      if (sp.side) {
        n.recipe.replaceChildren(el("span", "done", nm(sp.side)));
        n.wrap.textContent = tr("裝袋・放上出餐盤");
      } else if (sp.big) {
        const club = recipe.slice(0, 5), base = recipe.slice(5, 10);
        n.recipe.replaceChildren(
          el("b", null, tr("右：")), ...club.map((st, k) => el("span", sp.big.club[k] === st ? "done" : null, nm(st))),
          el("b", null, tr("左：")), ...base.map((st, k) => el("span", sp.big.base[k] === st ? "done" : null, nm(st))),
          el("span", sp.big.stacked ? "done" : null, nm(STACK)));
        n.wrap.textContent = sp.big.stacked ? tr("蓋上大麵包頭・放上出餐盤") : tr("疊起來");
      } else {
        n.recipe.replaceChildren(...recipe.map((st, k) => el("span", sp.steps[k] === st ? "done" : null, nm(st))));
        n.wrap.textContent = tr("蓋上麵包底・放上出餐盤");
      }
      n.wrap.disabled = !filled(sp);
      if (!filled(sp)) {
        n.heel.replaceChildren(el("div", "spot-empty", tr("選好上方訂單，從右邊麵包架拿麵包")));
        n.crown.replaceChildren();
      } else if (sp.side) {
        n.heel.replaceChildren(sideSvg(sp.side), el("span", "cap", nm(sp.side) + (qualities[0] && qualities[0] !== "ok" ? tr("（{0}）", qText(qualities[0])) : "")));
        n.crown.replaceChildren(el("div", "spot-empty", tr("按「裝袋・放上出餐盤」")));
      } else if (sp.big) {
        const cq = qualities.slice(0, sp.big.club.length), bq = qualities.slice(sp.big.club.length);
        if (sp.big.stacked) {
          n.heel.replaceChildren(bunSvg([...sp.big.base.slice(1), ...sp.big.club.slice(1)], true, [...bq.slice(1), ...cq.slice(1)]),
            el("span", "cap", tr("疊好了")));
          n.crown.replaceChildren(el("div", "spot-empty", tr("蓋上大麵包頭就完成")));
        } else {
          n.heel.replaceChildren(bunSvg(sp.big.base.slice(1), true, bq.slice(1)), el("span", "cap", tr("大麵包底（點這邊加料）")));
          n.crown.replaceChildren(bunSvg(sp.big.club.slice(1), false, cq.slice(1)), el("span", "cap", tr("中層麵包（點這邊加料）")));
        }
      } else {
        const sesame = sp.heel.startsWith("芝麻");
        n.heel.replaceChildren(bunSvg([], sesame, []), el("span", "cap", sesame ? tr("芝麻麵包底部") : tr("麵包底部")));
        n.crown.replaceChildren(bunSvg(sp.steps.slice(1), sesame, qualities), el("span", "cap", tr("麵包頭部（在這上面做）")));
      }
    });
    renderTray();
    applyPanelHint();
  }

  // 每個組裝位置上的熟食，預計會用到哪個品質（先進先出：出餐盤上的先算，再照位置順序）
  function spotQualities(index) {
    const used = {};
    const take = (x) => {
      if (!CFG.cook[x]) return null;
      const k = used[x] || 0;
      used[x] = k + 1;
      return qualityAt(x, k);
    };
    for (const o of S.orders.values()) for (const x of o.tray) x.steps.forEach(take);
    let out = [];
    S.spots.forEach((sp, i) => {
      const q = stepsOf(sp).map(take);
      if (i === index) out = sp.big || sp.side ? q : q.slice(1);
    });
    return out;
  }

  // 俯視的食材圖（SVG，用 createElementNS 畫，不用 innerHTML）
  const SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }
  const SAUCE_COLOR = { "黃醬": "#e9b53f", "紅醬": "#c0412c", "雞堡醬": "#f3e6c4", "塔塔醬": "#eef0d8", "特調醬": "#e07a52" };
  const MEAT_COLOR = {
    "牛肉": { ok: "#6b3e26", raw: "#e98f97", burned: "#24150e", bad: "#6b3e26" },
    "雞排": { ok: "#cf8f3b", raw: "#f2d9b5", burned: "#3a2412", bad: "#a49a6a" },
    "辣雞排": { ok: "#b8501f", raw: "#f2c9b5", burned: "#3a1a0e", bad: "#9a6a4a" },
    "魚排": { ok: "#e3b25a", raw: "#f4ead2", burned: "#3a2a12", bad: "#b0a070" },
  };

  function bunSvg(layers, sesame, qualities) {
    const svg = svgEl("svg", { viewBox: "0 0 120 120", width: "112", height: "112", class: "bun-svg" });
    svg.append(svgEl("circle", { cx: 60, cy: 60, r: 52, fill: "#d79a50" }));                 // 外圈烤色
    svg.append(svgEl("circle", { cx: 60, cy: 60, r: 45, fill: sesame ? "#e9bf7c" : "#ecc489" })); // 切面
    for (let k = 0; k < 14; k++) {                                                             // 麵包組織
      const a = k * 2.4, r = 10 + (k * 7) % 30;
      svg.append(svgEl("circle", { cx: 60 + Math.cos(a) * r, cy: 60 + Math.sin(a) * r, r: 1.6, fill: "#d8a865", opacity: ".7" }));
    }
    if (sesame) for (let k = 0; k < 10; k++) {
      const a = k * 0.63;
      svg.append(svgEl("ellipse", { cx: 60 + Math.cos(a) * 49, cy: 60 + Math.sin(a) * 49, rx: 2.2, ry: 1.2,
                                    fill: "#fbf3df", transform: `rotate(${a * 57} ${60 + Math.cos(a) * 49} ${60 + Math.sin(a) * 49})` }));
    }
    layers.forEach((name, idx) => {
      const jx = ((idx * 37) % 9) - 4, jy = ((idx * 53) % 9) - 4, q = qualities[idx] || "ok";
      if (SAUCE_COLOR[name]) {
        let d = `M ${28 + jx} ${44 + jy}`;
        for (let k = 0; k < 6; k++) d += ` q 6 ${k % 2 ? 10 : -10} 12 0`;
        svg.append(svgEl("path", { d, stroke: SAUCE_COLOR[name], "stroke-width": 4.5, fill: "none",
                                   "stroke-linecap": "round", transform: `rotate(${idx * 25} 60 60)` }));
        svg.append(svgEl("path", { d, stroke: SAUCE_COLOR[name], "stroke-width": 4.5, fill: "none",
                                   "stroke-linecap": "round", transform: `rotate(${idx * 25 + 90} 60 60) translate(0 18)` }));
      } else if (name === "酸黃瓜") {
        for (const [x, y] of [[44, 48], [72, 46], [58, 70], [40, 72], [76, 72]]) {
          svg.append(svgEl("circle", { cx: x + jx, cy: y + jy, r: 7, fill: "#6f8f2e" }));
          svg.append(svgEl("circle", { cx: x + jx, cy: y + jy, r: 4.5, fill: "#a8c25a" }));
        }
      } else if (name === "起司片") {
        svg.append(svgEl("rect", { x: 22 + jx, y: 22 + jy, width: 76, height: 76, rx: 5, fill: "#f2b833", opacity: ".95",
                                   transform: `rotate(${12 + idx * 9} 60 60)` }));
      } else if (name === "生菜") {
        let d = "M 20 60";
        for (let k = 0; k <= 16; k++) {
          const a = (k / 16) * Math.PI * 2, r = 40 + (k % 2 ? 6 : -2);
          d += ` L ${60 + Math.cos(a) * r + jx} ${60 + Math.sin(a) * r + jy}`;
        }
        svg.append(svgEl("path", { d: d + " Z", fill: "#7fbf3f", opacity: ".95" }));
        svg.append(svgEl("path", { d: "M 34 60 Q 60 50 86 62", stroke: "#b7e07a", "stroke-width": 2, fill: "none" }));
      } else if (name === "牛肉") {
        svg.append(svgEl("circle", { cx: 60 + jx / 2, cy: 60 + jy / 2, r: 41, fill: MEAT_COLOR["牛肉"][q] }));
        if (q !== "burned") for (let k = 0; k < 12; k++) {      // 碎洋蔥
          const a = k * 1.9, r = 6 + (k * 5) % 28;
          svg.append(svgEl("rect", { x: 60 + Math.cos(a) * r, y: 60 + Math.sin(a) * r, width: 3, height: 3, fill: "#f3ead2" }));
        }
        if (q !== "ok") svg.append(qualityMark(q));
      } else if (MEAT_COLOR[name]) {   // 雞排、辣雞排、魚排
        const fish = name === "魚排";
        svg.append(svgEl(fish ? "rect" : "ellipse", fish
          ? { x: 22 + jx / 2, y: 30 + jy / 2, width: 76, height: 60, rx: 6, fill: MEAT_COLOR[name][q] }
          : { cx: 60 + jx / 2, cy: 60 + jy / 2, rx: 47, ry: 36, fill: MEAT_COLOR[name][q] }));
        for (let k = 0; k < 9; k++) {
          svg.append(svgEl("circle", { cx: 30 + (k * 23) % 60, cy: 42 + (k * 17) % 36, r: 3, fill: "#000", opacity: ".08" }));
        }
        if (q !== "ok") svg.append(qualityMark(q));
      }
    });
    return svg;
  }

  function qualityMark(q) {
    const g = svgEl("g", {});
    g.append(svgEl("rect", { x: 30, y: 52, width: 60, height: 18, rx: 9, fill: "#b6452c" }));
    const tx = svgEl("text", { x: 60, y: 65, "text-anchor": "middle", "font-size": 12, fill: "#fff", "font-weight": 700 });
    tx.textContent = qText(q);
    g.append(tx);
    return g;
  }

  // 麵包架的側面圖：麵包＝頭＋底；芝麻麵包＝芝麻頭＋底；大麵包＝芝麻頭＋中層＋底
  function bunIcon(name) {
    const big = name === "大麵包", sesame = name !== "麵包";
    const svg = svgEl("svg", { viewBox: "0 0 60 40", width: "54", height: "36", class: "bun-icon" });
    svg.append(svgEl("path", { d: "M 6 18 Q 30 -4 54 18 Z", fill: "#d9a05b" }));
    if (sesame) for (const [x, y] of [[20, 10], [30, 7], [40, 10], [25, 14], [35, 14]]) {
      svg.append(svgEl("ellipse", { cx: x, cy: y, rx: 2, ry: 1.1, fill: "#fbf3df" }));
    }
    if (big) svg.append(svgEl("rect", { x: 7, y: 21, width: 46, height: 5, rx: 2, fill: "#e7b878" }));
    svg.append(svgEl("rect", { x: 7, y: big ? 29 : 23, width: 46, height: 8, rx: 3, fill: "#c98b45" }));
    return svg;
  }

  function sideSvg(item) {
    if (item === "薯條") return friesSvg();
    const svg = svgEl("svg", { viewBox: "0 0 120 120", width: "100", height: "100" });
    if (item === "雞塊") {
      svg.append(svgEl("rect", { x: 22, y: 40, width: 76, height: 62, rx: 6, fill: "#e8862a" }));
      for (const [x, y] of [[40, 38], [60, 32], [80, 38], [48, 52], [72, 52], [60, 44]]) {
        svg.append(svgEl("ellipse", { cx: x, cy: y, rx: 11, ry: 8, fill: "#d9a045" }));
      }
    } else {   // 派
      svg.append(svgEl("rect", { x: 26, y: 36, width: 68, height: 48, rx: 10, fill: "#c27a3a" }));
      for (let k = 0; k < 4; k++) svg.append(svgEl("line", { x1: 36 + k * 16, y1: 44, x2: 44 + k * 16, y2: 76, stroke: "#8f4f22", "stroke-width": 3 }));
    }
    return svg;
  }

  function friesSvg() {
    const svg = svgEl("svg", { viewBox: "0 0 120 120", width: "100", height: "100" });
    for (let k = 0; k < 9; k++) {
      svg.append(svgEl("rect", { x: 34 + k * 6, y: 16 + (k % 3) * 6, width: 6, height: 50, rx: 2, fill: "#f4c542",
                                 transform: `rotate(${(k - 4) * 4} 60 70)` }));
    }
    svg.append(svgEl("path", { d: "M 28 50 L 92 50 L 84 108 L 36 108 Z", fill: "#e8862a" }));
    return svg;
  }

  // ---------- 提示（新手教學一律開，第1關可用 H 切換） ----------
  function focusOrder() {
    return S.orders.get(S.focus) || [...S.orders.values()].find((o) => !o.late) || null;
  }

  function nearTrash() {
    const d = (id) => distToRect(chef.x, chef.y, byId[id].rect);
    return d("trash2") < d("trash") ? "trash2" : "trash";
  }

  const BUN_OF = { "麵包頭": "麵包", "芝麻麵包頭": "芝麻麵包", "中層麵包": "大麵包" };

  function nextLayerHint(next) {
    if (CFG.cook[next]) {
      if (left(next) <= 0) return { text: tr("保溫區沒有{0}，按 Esc 離開去準備", next) };
      const q = qualityAt(next, reserved(next));
      if (q !== "ok") {
        const first = liveSlots(next)[0];
        return { panel: `discard:${next}:${first.i}`, text: tr("保溫區最舊的{0}是{1}，先按「丟掉」", next, qText(q)) };
      }
      return { panel: "hold:" + next, text: tr("放上{0}（保溫區）", next) };
    }
    return { panel: "bin:" + next, text: tr("下一步：{0}", next) };
  }

  function panelHint(order) {
    const spotIndex = S.spots.findIndex((sp) => sp.order === order.id && filled(sp));
    if (spotIndex < 0) {
      const missing = missingItems(order);
      if (!missing.length) return { text: tr("這張單湊齊了，送出中…") };
      const burger = burgersMissing(order)[0];
      if (burger) {
        const bun = BUN_OF[burger.steps[0]];
        return { panel: "bun:" + bun, text: tr("做「{0}」：先從右邊麵包架拿{1}", burger.name, bun) };
      }
      const side = missing.find((it) => SIDES.includes(it.name));
      if (side) {
        return left(side.name) > 0 ? { panel: "hold:" + side.name, text: tr("點保溫區的{0}，拿到組裝位置", side.name) }
                                   : { text: tr("保溫區沒有{0}，按 Esc 離開去炸", side.name) };
      }
      return { text: tr("另一個位置正在做這張單的漢堡") };
    }
    const sp = S.spots[spotIndex], recipe = CFG.menu[sp.target].steps;
    if (sp.side) return { panel: "wrap:" + spotIndex, text: tr("{0}裝袋，放上出餐盤", sp.side) };
    if (sp.big) {   // 三層巨堡：右邊中層麵包、左邊大麵包底，再疊起來
      const parts = [["club", recipe.slice(0, 5), "右邊的中層麵包"], ["base", recipe.slice(5, 10), "左邊的大麵包底"]];
      for (const [part, want] of parts) {
        if (sp.big[part].some((x, k) => x !== want[k])) return { panel: "clear:" + spotIndex, text: tr("放錯了，按「清掉」重做") };
      }
      if (sp.big.stacked) return { panel: "wrap:" + spotIndex, text: tr("蓋上大麵包頭，放上出餐盤") };
      const nextOf = (part, want) => (sp.big[part].length < want.length ? want[sp.big[part].length] : null);
      for (const [part, want] of [parts[1], parts[0]]) {   // 共用的料：按下去會自動放到該放的那一邊
        const next = nextOf(part, want);
        if (next && shared(next) && routePart(sp, next) === part) return nextLayerHint(next);
      }
      for (const [part, want, label] of parts) {
        const next = nextOf(part, want);
        if (!next || shared(next)) continue;
        if (sp.big.part !== part) return { panel: `half:${spotIndex}:${part}`, text: tr("點{0}，再放{1}", label, next) };
        return nextLayerHint(next);
      }
      for (const [part, want, label] of parts) {
        if (sp.big[part].length < want.length) return { panel: `half:${spotIndex}:${part}`, text: tr("點{0}，繼續加料", label) };
      }
      return { panel: "wrap:" + spotIndex, text: tr("兩邊都好了，按「疊起來」") };
    }
    const placed = sp.steps;
    if (recipe.slice(0, placed.length).some((x, k) => x !== placed[k]) || placed.length > recipe.length - 1) {
      return { panel: "clear:" + spotIndex, text: tr("放錯了，按「清掉」重做") };
    }
    if (placed.length === recipe.length - 1) return { panel: "wrap:" + spotIndex, text: tr("蓋上麵包底，放上出餐盤") };
    return nextLayerHint(recipe[placed.length]);
  }

  function computeHint() {
    const order = focusOrder();
    if (!order) return { text: tr("等客人點餐中…可以先煎肉、炸薯條備料") };
    if (S.panelOpen) return panelHint(order);
    // 廚房裡：先看這張單還缺哪種熟食（扣掉已經放在組裝位置上的）
    const counts = {};
    const onSpots = S.spots.filter((sp) => sp.order === order.id && filled(sp));
    const usedSpot = onSpots.map(() => false);
    for (const it of missingItems(order)) {
      it.steps.forEach((st) => { if (CFG.cook[st]) counts[st] = (counts[st] || 0) + 1; });
      const k = onSpots.findIndex((sp, j) => !usedSpot[j] && sp.target === it.name);
      if (k >= 0) {
        usedSpot[k] = true;
        stepsOf(onSpots[k]).forEach((st) => { if (CFG.cook[st]) counts[st] -= 1; });
      }
    }
    const need = Object.keys(counts).find((item) => counts[item] > 0 && goodLeft(item) < counts[item]);
    const c = chef.carry;
    if (c && c.kind === "cooked" && c.quality !== "ok") return { target: nearTrash(), text: tr("這盤{0}是{1}，丟到垃圾桶", c.item, qText(c.quality)) };
    if (need) {
      const isBeef = need === "牛肉";
      const verb = isBeef ? tr("煎") : tr("炸");
      if (c && c.kind === "cooked" && c.item === need) return { target: "table", text: tr("把{0}拿到調理台的保溫區", need) };
      const list = isBeef ? S.grills : S.vats;
      const ids = list.map((_, i) => (isBeef ? "grill:" : "vat:") + i);
      const t = now();
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        if (!b || b.item !== need || b.pending || b.lifting) continue;
        if (t >= b.readyAt) {
          if (t >= b.burnAt) return { target: ids[i], text: S.defectsOk ? tr("焦掉了！起鍋後丟到垃圾桶") : tr("焦掉了！拿起來（會整批丟掉）") };
          if (isBeef && !b.onion) return { target: ids[i], text: tr("牛肉煎好了，撒碎洋蔥") };
          if (c) return { target: nearTrash(), text: tr("手上有東西，先放下才能起鍋") };
          return { target: ids[i], text: tr("{0}好了，起鍋！", need) };
        }
      }
      const cooking = list.findIndex((b) => b && b.item === need && !b.pending && t < b.readyAt);
      if (cooking >= 0) {
        const sec = Math.ceil(list[cooking].readyAt - t);
        if (!onSpots.length && burgersMissing(order).length) return { target: "table", text: tr("{0}{1}中（{2} 秒），先去調理台拿麵包", need, verb, sec) };
        return { target: ids[cooking], text: tr("{0}{1}中，還要 {2} 秒", need, verb, sec) };
      }
      if (c && c.item === need && (c.kind === "raw" || c.kind === "frozen")) {
        if (isBeef) {
          const free = S.grills.findIndex((b) => !b);
          return free >= 0 ? { target: "grill:" + free, text: tr("放到煎台上煎") } : { text: tr("煎台都在用，等一下") };
        }
        const free = VATS.findIndex((v, i) => v.zone === need && !S.vats[i]);
        return free >= 0 ? { target: "vat:" + free, text: tr("放進炸爐的「{0}區」", need) } : { text: tr("{0}區都在用，等一下", need) };
      }
      if (c) return { target: nearTrash(), text: tr("先把手上的東西放好（不要的丟垃圾桶）") };
      return isBeef ? { target: "beef", text: tr("去拿生牛肉") } : { target: "freezer:" + need, text: tr("到冷凍庫拿{0}", need) };
    }
    if (c && c.kind === "cooked") return { target: "table", text: tr("把{0}放到調理台的保溫區", c.item) };
    if (c) return { target: nearTrash(), text: tr("先把手上的東西放好（不要的丟垃圾桶）") };
    return { target: "table", text: tr("材料夠了，到調理台做「{0}」", order.name) };
  }

  let shownHintKey = null;
  function applyPanelHint() {
    const key = S && S.hints && S.panelOpen && S.hint && S.hint.panel ? S.hint.panel : null;
    if (key === shownHintKey) return;
    shownHintKey = key;
    document.querySelectorAll(".hint-on").forEach((n) => n.classList.remove("hint-on"));
    if (key) document.querySelectorAll(`[data-key="${CSS.escape(key)}"]`).forEach((n) => n.classList.add("hint-on"));
  }

  // ---------- 畫圖 ----------
  const canvas = $("kitchen"), ctx = canvas.getContext("2d");
  const bg = document.createElement("canvas");

  function setupCanvas() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bg.width = W * dpr; bg.height = H * dpr;
    const b = bg.getContext("2d");
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBackground(b);
  }

  function rr(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h);
  }

  function label(c, text, x, y, size = 13, color = "#23302f", align = "center") {
    c.font = `600 ${size}px system-ui, "Microsoft JhengHei", sans-serif`;
    c.fillStyle = color; c.textAlign = align; c.textBaseline = "middle";
    c.fillText(text, x, y);
  }

  function steel(c, rc, top = "#d5dcde", edge = "#8c999d") {
    rr(c, rc.x, rc.y, rc.w, rc.h, 6); c.fillStyle = top; c.fill();
    c.lineWidth = 2; c.strokeStyle = edge; c.stroke();
  }

  function drawBackground(c) {
    for (let x = 0; x < W; x += 40) for (let y = 0; y < H; y += 40) {
      c.fillStyle = (x / 40 + y / 40) % 2 ? "#e6dfcc" : "#ede7d6";
      c.fillRect(x, y, 40, 40);
    }
    // 櫃台
    const ct = RECTS.counter;
    c.fillStyle = "#2b6676"; c.fillRect(ct.x, ct.y, ct.w, ct.h);
    c.fillStyle = "#3a7d8f"; c.fillRect(ct.w - 26, 0, 26, H);
    label(c, tr("櫃台"), ct.w - 13, 20, 12, "#f7f1e3");
    // 炸爐
    const fr = RECTS.fryer;
    steel(c, fr, "#a9b4b8", "#6d7a7e");
    FRYER_ZONES.forEach((zone) => {
      const slots = VATS.filter((v) => v.zone === zone);
      const x = slots[0].x, w = slots[slots.length - 1].x + 40 - x;
      const zoneText = tr("{0}區", zone);
      label(c, zoneText, x + w / 2, 11, zoneText.length > 8 || zone.length > 2 ? 10 : 12, available(zone) ? "#23302f" : "#5d6669");
    });
    // 冷凍庫
    steel(c, RECTS.freezer, "#e9f3f7", "#8fb0bd");
    FREEZER.forEach((item, i) => {
      const x = 810 + i * 42;
      c.strokeStyle = "#b9d0d9"; c.lineWidth = 1; c.strokeRect(x + 3, 22, 36, 90);
      const words = nm(item).split(" "), color = available(item) ? "#1f4e5a" : "#9aa9ae";
      if (words.length > 1) words.forEach((w, k) => label(c, w, x + 21, 92 + k * 11, 9, color));
      else label(c, words[0], x + 21, 98, words[0].length > 4 ? 9 : 11, color);
    });
    label(c, tr("冷凍庫"), 936, 11, 12, "#1f4e5a");
    // 物料補貨區（之後的版本）
    const sp = RECTS.supply;
    c.fillStyle = "#d8c7a4"; c.fillRect(sp.x, sp.y, sp.w, sp.h);
    for (const [bx, by] of [[1090, 30], [1146, 30], [1118, 82]]) {
      c.fillStyle = "#c89b62"; c.fillRect(bx, by, 46, 40);
      c.strokeStyle = "#a57a45"; c.strokeRect(bx, by, 46, 40);
    }
    label(c, tr("物料補貨區"), 1140, 14, 11, "#5b4423");
    label(c, tr("（尚未開放）"), 1140, 140, 10, "#7a6240");
    // 調理台與麵包台
    steel(c, RECTS.table);
    label(c, tr("調理台（按空白鍵或點一下打開）"), 500, 305, 12, "#4b5759");
    for (let i = 0; i < HOLD_PRODUCTS.length; i++) { rr(c, 160 + i * 38, 225, 34, 30, 3); c.fillStyle = "#bfc8cb"; c.fill(); }
    label(c, tr("保溫區"), 290, 268, 11, "#4b5759");
    for (const [x, col] of [[430, "#f2c14e"], [470, "#7a9a3b"], [510, "#8bc34a"]]) { rr(c, x, 228, 34, 26, 3); c.fillStyle = col; c.fill(); }
    for (const [x, col] of [[575, "#c8553d"], [595, "#e9c46a"], [650, "#efe3c2"], [670, "#c8553d"]]) { rr(c, x, 226, 14, 30, 4); c.fillStyle = col; c.fill(); }
    for (const x of [560, 690]) { rr(c, x, 262, 110, 34, 5); c.fillStyle = "#efe6c6"; c.fill(); }
    steel(c, RECTS.buns);
    ["麵包", "芝麻", "大麵包"].forEach((name, i) => {   // 左：麵包、中：芝麻麵包、右：大麵包（多一片中層）
      for (let k = 0; k < 2; k++) {
        const x = 910 + i * 60, y = 240 + k * 46;
        if (i === 2) { c.beginPath(); c.ellipse(x, y + 4, 24, 16, 0, 0, Math.PI * 2); c.fillStyle = "#b9803f"; c.fill(); }
        c.beginPath(); c.ellipse(x, y, 22, 15, 0, 0, Math.PI * 2);
        c.fillStyle = "#d9a05b"; c.fill();
        if (i > 0) for (let d = 0; d < 6; d++) { c.fillStyle = "#fbf3df"; c.fillRect(x - 12 + d * 5, y - 6 + (d % 2) * 6, 2.5, 1.6); }
      }
      label(c, tr(name), 910 + i * 60, 316, 10, "#4b5759");
    });
    label(c, tr("麵包台"), 970, 336, 12, "#4b5759");
    // 垃圾桶
    const tb = RECTS.trash;
    c.beginPath(); c.arc(tb.x + tb.w / 2, tb.y + tb.h / 2, 38, 0, Math.PI * 2);
    c.fillStyle = "#7d878a"; c.fill(); c.strokeStyle = "#5c6568"; c.lineWidth = 3; c.stroke();
    label(c, tr("垃圾桶"), tb.x + tb.w / 2, tb.y + tb.h / 2, 12, "#f4f6f6");
    const t2 = RECTS.trash2;
    c.beginPath(); c.arc(t2.x + t2.w / 2, t2.y + t2.h / 2, 27, 0, Math.PI * 2);
    c.fillStyle = "#7d878a"; c.fill(); c.strokeStyle = "#5c6568"; c.lineWidth = 3; c.stroke();
    label(c, tr("垃圾桶"), t2.x + t2.w / 2, t2.y + t2.h / 2, 11, "#f4f6f6");
    // 生牛肉
    steel(c, RECTS.beef, "#dfe5e7");
    for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) {
      c.beginPath(); c.arc(350 + i * 52, 475 + k * 36, 14, 0, Math.PI * 2);
      c.fillStyle = "#f2a0a6"; c.fill();
    }
    label(c, tr("生牛肉"), 377, 575, 12, "#4b5759");
    // 煎台
    steel(c, RECTS.grill, "#9aa4a7", "#5c676a");
    for (let i = 0; i < 2; i++) {
      const x = 468 + i * 182.5;
      rr(c, x, 438, 166, 128, 6); c.fillStyle = "#3a3d3e"; c.fill();
      c.strokeStyle = "#4b4f50"; c.lineWidth = 1;
      for (let gx = x + 12; gx < x + 166; gx += 14) { c.beginPath(); c.moveTo(gx, 442); c.lineTo(gx, 562); c.stroke(); }
      label(c, tr("煎台 {0}", i + 1), x + 83, 431, 11, "#f4f6f6");
    }
  }

  function drawBar(x, y, w, ratio, color) {
    ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(x, y, w, 6);
    ctx.fillStyle = color; ctx.fillRect(x, y, w * clamp(ratio, 0, 1), 6);
  }

  function itemColor(item) {
    return { "牛肉": "#7a4a2e", "雞排": "#c98b3a", "薯條": "#f4c542", "辣雞排": "#b8501f", "魚排": "#e3b25a",
             "雞塊": "#d9a045", "派": "#b5652f" }[item] || "#c98b3a";
  }

  function drawCarry(c, x, y) {
    if (c.kind === "raw") {
      rr(ctx, x - 18, y - 12, 36, 24, 4); ctx.fillStyle = "#dfe5e7"; ctx.fill();
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(x - 10 + i * 10, y, 5, 0, Math.PI * 2); ctx.fillStyle = "#f2a0a6"; ctx.fill(); }
    } else if (c.kind === "frozen") {
      rr(ctx, x - 15, y - 15, 30, 30, 6); ctx.fillStyle = "#cfe7f2"; ctx.fill();
      ctx.strokeStyle = "#7fb0c6"; ctx.lineWidth = 2; ctx.stroke();
      label(ctx, shortName(c.item).slice(0, window.I18N.lang === "en" ? 5 : 2), x, y, 10, "#1f4e5a");
    } else {
      rr(ctx, x - 20, y - 13, 40, 26, 4); ctx.fillStyle = "#c3ccce"; ctx.fill();
      for (let i = 0; i < 3; i++) {
        ctx.beginPath(); ctx.ellipse(x - 11 + i * 11, y, 6, 5, 0, 0, Math.PI * 2);
        ctx.fillStyle = itemColor(c.item); ctx.fill();
      }
    }
  }

  function drawChef() {
    const { x, y, fx, fy } = chef;
    ctx.beginPath(); ctx.ellipse(x, y + 16, 20, 7, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(0,0,0,.15)"; ctx.fill();
    const bob = Math.sin(chef.walk * 12) * 2;
    for (const side of [-1, 1]) {   // 手
      const hx = x + fx * 16 - fy * 14 * side, hy = y + fy * 16 + fx * 14 * side + bob * side;
      ctx.beginPath(); ctx.arc(hx, hy, 6, 0, Math.PI * 2); ctx.fillStyle = "#f2d2b3"; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fillStyle = "#fbfbf8"; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = "#c6c9c6"; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, R - 6, Math.atan2(fy, fx) - 1.1, Math.atan2(fy, fx) + 1.1);
    ctx.lineWidth = 6; ctx.strokeStyle = "#e8862a"; ctx.stroke();   // 圍裙
    ctx.beginPath(); ctx.arc(x - fx * 2, y - fy * 2, 11, 0, Math.PI * 2); ctx.fillStyle = "#ffffff"; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = "#b9bdb9"; ctx.stroke();  // 廚師帽
    if (chef.carry) drawCarry(chef.carry, x + fx * 30, y + fy * 30);
  }

  function drawStations(t) {
    // 炸槽
    S.vats.forEach((b, i) => {
      const r = byId["vat:" + i].rect, zone = VATS[i].zone;
      rr(ctx, r.x, r.y, r.w, r.h, 4);
      ctx.fillStyle = available(zone) ? "#c99a3e" : "#7c7466"; ctx.fill();
      if (!b) return;
      if (b.pending) return label(ctx, "…", r.x + r.w / 2, r.y + 45, 16, "#fff");
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); ctx.ellipse(r.x + 20, r.y + 22 + k * 22, 12, 7, 0, 0, Math.PI * 2);
        ctx.fillStyle = t >= b.burnAt ? "#2a1a12" : itemColor(b.item); ctx.fill();
      }
      if (t < b.readyAt) drawBar(r.x + 2, r.y + r.h - 9, r.w - 4, 1 - (b.readyAt - t) / b.total, "#3c8d5a");
      else if (t < b.burnAt) {
        drawBar(r.x + 2, r.y + r.h - 9, r.w - 4, (b.burnAt - t) / S.burnAfter, "#b6452c");
        ctx.lineWidth = 3; ctx.strokeStyle = Math.sin(t * 10) > 0 ? "#e8862a" : "#fff"; rr(ctx, r.x, r.y, r.w, r.h, 4); ctx.stroke();
      }
    });
    // 煎台
    S.grills.forEach((b, i) => {
      if (!b || b.pending) return;
      const x = 468 + i * 182.5;
      for (let k = 0; k < 6; k++) {
        const px = x + 55 + (k % 2) * 56, py = 470 + Math.floor(k / 2) * 40;
        let color;
        if (t >= b.burnAt) color = "#24150e";
        else if (t >= b.readyAt) color = "#7a4a2e";
        else {
          const p = 1 - (b.readyAt - t) / b.total;
          color = `rgb(${Math.round(242 - 120 * p)},${Math.round(160 - 86 * p)},${Math.round(166 - 120 * p)})`;
        }
        ctx.beginPath(); ctx.arc(px, py, 16, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
        if (b.onion) for (let s = 0; s < 5; s++) {
          ctx.fillStyle = "#f3ead2"; ctx.fillRect(px - 8 + (s * 7) % 16, py - 6 + (s * 5) % 12, 3, 3);
        }
      }
      if (t < b.readyAt) drawBar(x + 8, 556, 150, 1 - (b.readyAt - t) / b.total, "#3c8d5a");
      else if (t < b.burnAt) {
        drawBar(x + 8, 556, 150, (b.burnAt - t) / S.burnAfter, "#b6452c");
        label(ctx, b.onion ? tr("起鍋！") : tr("撒洋蔥！"), x + 83, 452, 13, "#ffd28a");
      } else label(ctx, tr("焦了…"), x + 83, 452, 13, "#ff9b8a");
    });
    // 保溫區（調理台上的小圖）
    HOLD_PRODUCTS.forEach((p, i) => {
      const n = stock(p, t);
      if (n > 0) {
        for (let k = 0; k < Math.min(3, n); k++) {
          ctx.beginPath(); ctx.ellipse(170 + i * 38 + k * 7, 240, 7, 6, 0, 0, Math.PI * 2);
          ctx.fillStyle = itemColor(p); ctx.fill();
        }
        label(ctx, String(n), 177 + i * 38, 262, 10, "#1f4e5a");
      }
    });
  }

  function drawCustomers(t) {
    [...S.orders.values()].slice(0, 8).forEach((o, i) => {
      const y = 50 + i * 68, ratio = Math.max(0, (o.deadline - t) / o.patience);
      ctx.beginPath(); ctx.arc(42, y, 19, 0, Math.PI * 2); ctx.fillStyle = o.color; ctx.fill();
      ctx.beginPath(); ctx.arc(42, y, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.lineWidth = 4; ctx.strokeStyle = ratio < 0.25 ? "#b6452c" : ratio < 0.5 ? "#e8862a" : "#7fd19b"; ctx.stroke();
      ctx.beginPath(); ctx.arc(42, y - 2, 9, 0, Math.PI * 2); ctx.fillStyle = "#f2d2b3"; ctx.fill();
      label(ctx, o.items.length > 1 ? tr("{0} 樣", o.items.length) : shortName(o.name), 87, y, 11, "#f7f1e3");
      if (o.id === S.focus) { ctx.lineWidth = 2; ctx.strokeStyle = "#ffd28a"; rr(ctx, 14, y - 30, 100, 60, 8); ctx.stroke(); }
    });
    if (S.queueOn) {   // 訂單滿了，後面排隊還沒點餐的客人
      const waits = S.queue.map((q) => q - (t - S.queueAt));
      waits.slice(0, 6).forEach((w, k) => {
        const x = 20 + k * 18;
        ctx.beginPath(); ctx.arc(x, 582, 7, 0, Math.PI * 2); ctx.fillStyle = w < 20 ? "#b6452c" : "#9fb7bd"; ctx.fill();
      });
      if (S.queue.length) label(ctx, tr("排隊 {0}", S.queue.length), 65, 562, 11, "#f7f1e3");
    }
    S.leaving = S.leaving.filter((c) => t - c.t0 < 1.2);
    for (const c of S.leaving) {
      const k = (t - c.t0) / 1.2;
      ctx.globalAlpha = 1 - k;
      ctx.beginPath(); ctx.arc(42 - k * 50, c.y, 19, 0, Math.PI * 2); ctx.fillStyle = c.color; ctx.fill();
      label(ctx, c.mood === "happy" ? tr("謝謝！") : c.mood === "angry" ? tr("太慢了！") : tr("嗯…"), 70 - k * 50, c.y - 26, 12,
        c.mood === "happy" ? "#bff0cd" : "#ffc2b5");
      ctx.globalAlpha = 1;
    }
  }

  function drawHint(t) {
    if (!S.hints || !S.hint || !S.hint.target || S.panelOpen) return;
    const tg = byId[S.hint.target];
    if (!tg) return;
    const r = tg.rect, pulse = 3 + Math.sin(t * 6) * 2;
    ctx.lineWidth = pulse; ctx.strokeStyle = "#e8862a";
    rr(ctx, r.x - 3, r.y - 3, r.w + 6, r.h + 6, 8); ctx.stroke();
    const ax = r.x + r.w / 2, ay = (r.y > 300 ? r.y - 18 : r.y + r.h + 18) + Math.sin(t * 6) * 4;
    const dir = r.y > 300 ? 1 : -1;
    ctx.beginPath(); ctx.moveTo(ax, ay + dir * 10); ctx.lineTo(ax - 12, ay - dir * 8); ctx.lineTo(ax + 12, ay - dir * 8);
    ctx.closePath(); ctx.fillStyle = "#e8862a"; ctx.fill();
  }

  function drawFocusRing() {
    const tg = nearestTarget();
    if (!tg || S.panelOpen) return;
    ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeStyle = "#ffffff";
    rr(ctx, tg.rect.x - 2, tg.rect.y - 2, tg.rect.w + 4, tg.rect.h + 4, 7); ctx.stroke();
    ctx.setLineDash([]);
  }

  function draw(t) {
    ctx.drawImage(bg, 0, 0, W, H);
    if (S) {
      drawStations(t);
      drawCustomers(t);
      drawHint(t);
      drawFocusRing();
    }
    drawChef();
  }

  // ---------- 每一格 ----------
  let lastFrame = now(), lastUi = 0;

  function moveChef(dt) {
    let vx = 0, vy = 0;
    if (keys.has("a") || keys.has("arrowleft")) vx -= 1;
    if (keys.has("d") || keys.has("arrowright")) vx += 1;
    if (keys.has("w") || keys.has("arrowup")) vy -= 1;
    if (keys.has("s") || keys.has("arrowdown")) vy += 1;
    if (vx || vy) { chef.path = []; chef.goal = null; }
    else if (chef.path.length) {
      const [tx, ty] = chef.path[0];
      const d = Math.hypot(tx - chef.x, ty - chef.y);
      if (d < 4) {
        chef.path.shift();
        if (!chef.path.length && chef.goal) { const g = chef.goal; chef.goal = null; faceTo(g); interact(g); }
        return;
      }
      vx = (tx - chef.x) / d; vy = (ty - chef.y) / d;
    }
    if (!vx && !vy) return;
    const len = Math.hypot(vx, vy);
    vx /= len; vy /= len;
    chef.fx = vx; chef.fy = vy; chef.walk += dt;
    const nx = chef.x + vx * SPEED * dt, ny = chef.y + vy * SPEED * dt;
    if (!blocked(nx, chef.y)) chef.x = nx;
    if (!blocked(chef.x, ny)) chef.y = ny;
  }

  function faceTo(t) {
    const cx = clamp(chef.x, t.rect.x, t.rect.x + t.rect.w), cy = clamp(chef.y, t.rect.y, t.rect.y + t.rect.h);
    const len = Math.hypot(cx - chef.x, cy - chef.y) || 1;
    chef.fx = (cx - chef.x) / len; chef.fy = (cy - chef.y) / len;
  }

  function tickGame(t) {
    $("time").textContent = clock(S.endAt - t);
    $("score").textContent = String(S.score);
    $("rush").hidden = !S.rush;
    $("streak").hidden = !S.streakOn;
    $("streak").textContent = S.bonus ? tr("連續 {0} 單・獎勵 +{1}", S.chain, S.bonus) : tr("連續 {0} 單", S.chain);
    if (S.over) return;
    for (const o of S.orders.values()) {
      const remain = o.deadline - t, ratio = Math.max(0, remain / o.patience);
      o.fill.style.width = 100 * ratio + "%";
      o.fill.parentElement.className = "bar" + (ratio < 0.2 ? " danger" : ratio < 0.4 ? " warn" : "");
      o.timeText.textContent = remain > 0 ? tr("剩 {0} 秒", Math.ceil(remain)) : tr("客人快走了…");
      if (remain <= 0 && !o.late) { o.late = true; o.card.classList.add("late"); }
    }
    for (const p of HOLD_PRODUCTS) {
      let dropped = false;
      S.holding[p] = S.holding[p].map((s) => {
        if (s && s.count > 0 && s.expiresAt <= t) { toast(tr("保溫太久：{0} ×{1} 丟掉了", p, s.count), "bad"); dropped = true; return null; }
        return s;
      });
      if (dropped && reserved(p) > stock(p, t)) {
        toast(tr("組裝位置上用到的{0}也過期了，那一份要清掉重做", p), "bad");
      }
    }
    const c = chef.carry;
    if (c && c.kind === "cooked" && c.expiresAt <= t) { toast(tr("{0}放太久，丟掉了", c.item), "bad"); chef.carry = null; }
    S.hint = computeHint();
    if (!S.panelOpen) applyPanelHint();
    $("hint-bubble").hidden = !S.hints;
    $("hint-bubble").textContent = S.hint.text;
    $("carry").hidden = !chef.carry;
    $("carry").textContent = tr("手上：") + carryText(chef.carry);
    $("hint-toggle").textContent = S.hints ? tr("提示：開") : tr("提示：關");
    if (S.panelOpen) renderPanel();
    if (t >= S.endAt) endGame();
  }

  function frame() {
    const t = now(), dt = Math.min(0.05, t - lastFrame);
    lastFrame = t;
    if (S && !S.over && !S.panelOpen) moveChef(dt);
    canvas.dataset.walking = chef.path.length ? "1" : "0";   // 給畫面狀態用（例如自動化測試等廚師走到）
    if (S && t - lastUi > 0.1) { lastUi = t; tickGame(t); }
    draw(t);
    requestAnimationFrame(frame);
  }

  // ---------- 開始與結束 ----------
  async function startGame(level) {
    lastLevel = level;
    document.querySelectorAll(".level-buttons button").forEach((b) => { b.disabled = true; });
    try {
      const r = await api("game/start", { level });
      if (S) clearTimeout(S.pollTimer);
      S = newGame(r);
      Object.assign(chef, { x: 1130, y: 390, fx: -1, fy: 0, path: [], goal: null, carry: null });
      $("order-list").replaceChildren();
      $("more").hidden = true;
      $("level").textContent = tr(r.name) + (r.multiplier > 1 ? ` ×${r.multiplier}` : "");
      setupCanvas();   // 這一關用不到的站點畫成灰色
      buildPanel();
      closePanel();
      $("start-screen").hidden = true;
      $("quit").hidden = false;
      $("end-screen").hidden = true;
      if (r.level === 0) toast(tr("跟著上方的橘色提示一步一步做就好"), "rush");
      poll();
    } catch (err) {
      toast(err.status === 429 ? tr("這個網路一小時內開太多局了，休息一下再來") : tr("開店失敗，請重新整理頁面"), "bad");
    } finally {
      document.querySelectorAll(".level-buttons button").forEach((b) => { b.disabled = false; });
    }
  }

  // 時間到就結束：用獨立計時器，不靠畫面更新（分頁在背景時瀏覽器會暫停畫面更新）
  function checkTimeUp() {
    if (S && !S.over && now() >= S.endAt) endGame();
  }

  // 右上角 ✕：中途結束這一局，回到選單（不列入排行榜）
  async function quitGame() {
    const game = S;
    $("quit-screen").hidden = true;
    if (!game || game.over) return;
    game.over = true;
    clearTimeout(game.pollTimer);
    closePanel();
    $("quit").hidden = true;
    try { await api("game/finish", { game_id: game.gameId, score: game.score }); } catch (err) { /* 不影響回選單 */ }
    $("start-screen").hidden = false;
    loadBoard("board-start", Number($("board-level").value));
  }

  async function sendFeedback(event) {
    event.preventDefault();
    const form = event.currentTarget, status = form.querySelector(".feedback-status");
    const message = form.message.value.trim();
    if (!message) { status.textContent = tr("請先寫下留言內容"); return; }
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const r = await api("feedback", {
        message, name: form.name.value.trim(), place: form.dataset.place,
        level: S ? S.level : null, game_id: S ? S.gameId : null,
      });
      status.textContent = r.result === "ok" ? tr("謝謝你的回饋！") : tr("送出失敗，請稍後再試");
      form.message.value = "";
    } catch (err) {
      status.textContent = err.status === 429 ? tr("留言太頻繁了，休息一下再來") : tr("送出失敗，請稍後再試");
    } finally {
      button.disabled = false;
    }
  }

  async function endGame() {
    const game = S;
    if (!game || game.over) return;
    game.over = true;
    clearTimeout(game.pollTimer);
    closePanel();
    $("quit").hidden = true;
    let done = { score: game.score, final: Math.floor(game.score * (game.multiplier || 1)),
                 multiplier: game.multiplier || 1, lost: game.lost, best_chain: 0 };
    try {
      done = await api("game/finish", { game_id: game.gameId, score: game.score });
      game.score = done.score;
    } catch (err) { /* 顯示前端最後的分數 */ }
    $("end-title").textContent = game.ranked ? tr("打烊了！") : tr("教學完成！");
    $("final-score").textContent = done.multiplier > 1 ? `${done.score} × ${done.multiplier} = ${done.final}` : String(done.final);
    $("final-served").textContent = String(game.served);
    $("final-extra").textContent = [game.queueOn ? tr("流失客人 {0} 位", done.lost) : "",
                                    game.streakOn ? tr("最高連續 {0} 單", done.best_chain) : ""].filter(Boolean).join(" · ");
    $("rank-form").hidden = !game.ranked;
    $("shop-name").value = "";
    $("shop-name").disabled = false;
    $("rank-form").querySelector("button").disabled = false;
    $("rank-result").textContent = game.ranked ? "" : tr("教學關不列入排行榜，準備好就挑戰第1關吧！");
    $("board-end-title").textContent = tr("排行榜（{0}）", game.name);
    $("end-screen").hidden = false;
    loadBoard("board-end", game.level);
  }

  async function submitRank(event) {
    event.preventDefault();
    if (!S) return;
    const button = $("rank-form").querySelector("button");
    button.disabled = true;
    try {
      const r = await api("leaderboard", { game_id: S.gameId, shop_name: $("shop-name").value });
      $("rank-result").textContent = tr("上榜了！目前第 {0} 名", r.rank);
      $("shop-name").disabled = true;
      loadBoard("board-end", S.level);
    } catch (err) {
      button.disabled = false;
      $("rank-result").textContent = tr("上榜失敗，請再試一次");
    }
  }

  async function loadBoard(listId, level) {
    const list = $(listId);
    if (!level) { list.replaceChildren(el("li", null, tr("教學關沒有排行榜"))); return; }
    try {
      const { entries } = await api("leaderboard?level=" + level);
      if (!entries.length) { list.replaceChildren(el("li", null, tr("還沒有人上榜"))); return; }
      list.replaceChildren(...entries.map((e) => {
        const li = el("li", e.mine ? "mine" : null);
        li.append(el("span", "name", e.shop_name === "無名小店" ? tr("無名小店") : e.shop_name), el("span", "pts", String(e.score)));
        return li;
      }));
    } catch (err) {
      list.replaceChildren(el("li", null, tr("排行榜暫時讀不到")));
    }
  }

  // ---------- 操作綁定 ----------
  function toWorld(e) {
    const rect = canvas.getBoundingClientRect();
    return [(e.clientX - rect.left) / rect.width * W, (e.clientY - rect.top) / rect.height * H];
  }

  canvas.addEventListener("click", (e) => {
    if (!S || S.over || S.panelOpen) return;
    const [x, y] = toWorld(e);
    const hit = TARGETS.find((t) => x >= t.rect.x && x <= t.rect.x + t.rect.w && y >= t.rect.y && y <= t.rect.y + t.rect.h);
    if (hit) goTo(0, 0, hit);
    else if (!blocked(x, y)) goTo(x, y, null);
  });

  document.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || !S || S.over) return;
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      e.preventDefault();
      if (S.panelOpen) closePanel();
      keys.add(k);
      return;
    }
    if (k === "escape") { closePanel(); return; }
    if (k === "h") { S.hints = !S.hints; applyPanelHint(); return; }
    if (S.panelOpen) {
      if (k === "backspace") {
        e.preventDefault();
        const sp = activeSpot();
        popLayer();
      } else if (k === "enter") { e.preventDefault(); serve(S.activeSpot); }
      else if (k === " " || k === "e") { e.preventDefault(); closePanel(); }
      return;
    }
    if (k === " " || k === "e") { e.preventDefault(); interact(nearestTarget()); }
  });
  document.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener("blur", () => keys.clear());

  document.addEventListener("mouseup", () => {
    const a = document.activeElement;
    if (a && a.tagName === "BUTTON") a.blur();
  });
  $("panel-close").addEventListener("click", closePanel);
  $("hint-toggle").addEventListener("click", () => { if (S) { S.hints = !S.hints; applyPanelHint(); } });
  let lastLevel = 0;
  document.querySelectorAll("[data-level]").forEach((b) => b.addEventListener("click", () => startGame(Number(b.dataset.level))));
  $("again").addEventListener("click", () => startGame(lastLevel));
  $("to-menu").addEventListener("click", () => {
    $("end-screen").hidden = true;
    $("start-screen").hidden = false;
    loadBoard("board-start", Number($("board-level").value));
  });
  $("board-level").addEventListener("change", () => loadBoard("board-start", Number($("board-level").value)));
  $("rank-form").addEventListener("submit", submitRank);
  $("quit").addEventListener("click", () => { if (S && !S.over) $("quit-screen").hidden = false; });
  $("quit-yes").addEventListener("click", quitGame);
  $("quit-no").addEventListener("click", () => { $("quit-screen").hidden = true; });
  document.querySelectorAll(".feedback-form").forEach((f) => f.addEventListener("submit", sendFeedback));

  // 語言切換：重畫畫面上所有文字（遊戲進行中也可以切）
  function switchLanguage() {
    window.I18N.setLang(window.I18N.lang === "en" ? "zh" : "en");
    setupCanvas();
    if (S) {
      $("level").textContent = tr(S.name) + (S.multiplier > 1 ? ` ×${S.multiplier}` : "");
      for (const o of S.orders.values()) {
        o.card.querySelector(".order-head span").textContent = nm(o.name);
        o.card.querySelector(".order-head small").textContent = tr("{0} 金幣", o.coins);
        o.chips.forEach((chip, i) => { chip.textContent = nm(o.items[i].name); });
      }
      $("tray").dataset.sig = "";
      if (!S.over) { buildPanel(); renderPanel(); }
    }
    loadBoard("board-start", Number($("board-level").value));
  }
  document.querySelectorAll(".lang-toggle").forEach((b) => b.addEventListener("click", switchLanguage));

  setInterval(checkTimeUp, 500);
  document.addEventListener("visibilitychange", checkTimeUp);
  window.I18N.applyStatic();
  document.cookie = `lang=${window.I18N.lang}; path=/; SameSite=Lax; max-age=31536000`;
  setupCanvas();
  loadBoard("board-start", Number($("board-level").value));
  requestAnimationFrame(frame);
})();
