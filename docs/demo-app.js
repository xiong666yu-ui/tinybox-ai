/* ============================================================
   TINYBOX.AI — 静态演示版 (Static Demo)
   ------------------------------------------------------------
   这是给 GitHub Pages 用的纯前端版本：没有后端、没有数据库，
   抽卡 / 保底 / 卡册全部在浏览器里跑，进度存在 localStorage。

   与原版的差别（重要）：
     · 概率权重、十抽保底 SR、三十抽保底 SSR —— 完全照搬 src/gacha.js
     · 稀有度与卡池 —— 取自 migrations/0002_seed.sql
     · 账号 / 支付 / 广告 / 唯一编号 —— 本地模拟，不产生真实交易
   ============================================================ */

const $ = (s) => document.querySelector(s);
const TIER_LABEL = { R: 'RARE', SR: 'SUPER RARE', SSR: 'ULTRA RARE', UR: 'SECRET RARE' };
const ASSET = '../assets/';

/* ---------- 卡池（对应 0002_seed.sql）---------- */
const POOL = [
  { id: 'cyber-kitty',      name: 'Cyber Kitty',      tier: 'R',   emoji: '🐱', image: ASSET + 'cards/cyber-kitty.webp' },
  { id: 'cyber-shiba',      name: 'Cyber Shiba',      tier: 'R',   emoji: '🐕', image: ASSET + 'cards/cyber-shiba.webp' },
  { id: 'knight-retriever', name: 'Knight Retriever', tier: 'SR',  emoji: '🐶', image: ASSET + 'cards/knight-retriever.webp' },
  { id: 'mecha-warrior',    name: 'Mecha Warrior',    tier: 'SR',  emoji: '🤖', image: ASSET + 'cards/mecha-warrior.webp' },
  { id: 'nebula-dragon',    name: 'Nebula Dragon',    tier: 'SSR', emoji: '🐉', image: ASSET + 'cards/nebula-dragon.webp' },
  { id: 'aurora-kitten',    name: 'Aurora Kitten',    tier: 'UR',  emoji: '✨', image: ASSET + 'cards/aurora-kitten.webp' }
];

/* ---------- 稀有度权重（万分制，对应 tier_odds）---------- */
const WEIGHT = { R: 6200, SR: 3000, SSR: 750, UR: 50 };
const PCT = { R: 62, SR: 30, SSR: 7.5, UR: 0.5 };
const TIER_ORDER = ['R', 'SR', 'SSR', 'UR'];
const PITY_SR = 10;
const PITY_SSR = 30;
const tierRank = (t) => TIER_ORDER.indexOf(t);

/* ============================================================
   本地"数据库"
   ============================================================ */
const LS_KEY = 'tinybox-demo-v2';

function freshDB() {
  // 每张卡给一个随机起始编号，看起来像"全站已发出过很多张"
  const minted = {};
  POOL.forEach((c) => { minted[c.id] = 100 + Math.floor(Math.random() * 900); });
  return {
    signedIn: false,
    coins: 3,          // 登录赠送 3 币
    pity: 0,
    ssr: 0,
    minted,            // 每张卡已铸造数量
    inventory: [],     // { card_id, name, tier, emoji, image, serial }
    guestCard: null,
    adUsed: 0,
    feed: []
  };
}

let DB;
try {
  DB = JSON.parse(localStorage.getItem(LS_KEY)) || freshDB();
  // 结构变更时的兜底
  if (!DB.minted || !Array.isArray(DB.inventory)) DB = freshDB();
} catch (_) { DB = freshDB(); }

const save = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(DB)); } catch (_) {} };

/* ============================================================
   抽卡引擎 —— 与 src/gacha.js 的 rollTier / pickCard 一一对应
   ============================================================ */
const randInt = (n) => Math.floor(Math.random() * n);

/** 按权重掷稀有度；pity / ssr 为"含本次在内"的已抽次数 */
function rollTier(pity, ssr) {
  if (ssr >= PITY_SSR) return 'SSR';                     // 三十抽硬保底
  if (pity >= PITY_SR) {                                 // 十抽硬保底 SR+
    const pool = ['SR', 'SSR', 'UR'].filter((t) => (WEIGHT[t] || 0) > 0);
    const total = pool.reduce((s, t) => s + WEIGHT[t], 0);
    if (total > 0) {
      let r = randInt(total);
      for (const t of pool) { r -= WEIGHT[t]; if (r < 0) return t; }
    }
    return 'SR';
  }
  const pool = TIER_ORDER.filter((t) => (WEIGHT[t] || 0) > 0);
  const total = pool.reduce((s, t) => s + WEIGHT[t], 0);
  let r = randInt(total);
  for (const t of pool) { r -= WEIGHT[t]; if (r < 0) return t; }
  return pool[0] || 'R';
}

/** 在指定稀有度里挑一张卡；该稀有度没有卡就降级 */
function pickCard(tier) {
  let idx = TIER_ORDER.indexOf(tier);
  while (idx >= 0) {
    const t = TIER_ORDER[idx];
    const rows = POOL.filter((c) => c.tier === t);
    if (rows.length) return rows[randInt(rows.length)];
    idx -= 1;
  }
  return POOL[0];
}

const mint = (card) => {
  DB.minted[card.id] = (DB.minted[card.id] || 0) + 1;
  return DB.minted[card.id];
};

function cardPayload(card, serial) {
  return { id: card.id, name: card.name, tier: card.tier, emoji: card.emoji, image: card.image, serial };
}

/* ============================================================
   假 api() —— 把原来的 fetch 换成内存实现，签名完全一致
   ============================================================ */
async function api(path, opts = {}) {
  await new Promise((r) => setTimeout(r, 260));   // 留一点点"网络感"
  const body = opts.body ? JSON.parse(opts.body) : {};

  /* ---- 我 ---- */
  if (path === '/api/me') {
    return {
      user: DB.signedIn
        ? { coins: DB.coins, pity: DB.pity, ssr: DB.ssr, pitySr: PITY_SR }
        : null,
      guestCard: DB.guestCard,
      odds: TIER_ORDER.map((t) => ({ tier: t, pct: PCT[t] }))
    };
  }

  /* ---- 卡池 ---- */
  if (path === '/api/pool') return { cards: POOL };

  /* ---- 游客抽卡：本机限 1 次 ---- */
  if (path === '/api/draw/guest') {
    if (DB.guestCard) return { reused: true, card: DB.guestCard };
    const tier = rollTier(0, 0);
    const card = pickCard(tier);
    DB.guestCard = cardPayload(card, mint(card));
    save();
    return { reused: false, card: DB.guestCard };
  }

  /* ---- 正式抽卡：扣 1 币 + 保底推进 ---- */
  if (path === '/api/draw') {
    if (!DB.signedIn) throw err('NO_AUTH', 'Sign in to draw', 401);
    if (DB.coins < 1) throw err('INSUFFICIENT_COINS', 'Not enough coins', 402);

    DB.coins -= 1;
    DB.pity += 1;
    DB.ssr += 1;

    const tier = rollTier(DB.pity, DB.ssr);
    const card = pickCard(tier);
    const serial = mint(card);

    // 保底计数器归零（与原版同一套判定）
    if (tierRank(card.tier) >= tierRank('SR')) DB.pity = 0;
    if (tierRank(card.tier) >= tierRank('SSR')) DB.ssr = 0;

    const item = { card_id: card.id, name: card.name, tier: card.tier, emoji: card.emoji, image: card.image, serial };
    DB.inventory.unshift(item);
    DB.feed.unshift({ who: 'You', card_id: card.id, name: card.name, tier: card.tier, emoji: card.emoji, image: card.image });
    DB.feed = DB.feed.slice(0, 12);
    save();

    return {
      reused: false,
      inventoryId: DB.inventory.length,
      card: cardPayload(card, serial),
      user: { coins: DB.coins, pity: DB.pity, ssr: DB.ssr, pitySr: PITY_SR }
    };
  }

  /* ---- 登录（演示版直接给本地账号）---- */
  if (path === '/api/auth/google/start') {
    DB.signedIn = true;
    if (!DB.claimedWelcome) { DB.coins += 3; DB.claimedWelcome = true; }
    // 认领游客抽到的卡
    if (DB.guestCard) {
      DB.inventory.unshift({
        card_id: DB.guestCard.id, name: DB.guestCard.name, tier: DB.guestCard.tier,
        emoji: DB.guestCard.emoji, image: DB.guestCard.image, serial: DB.guestCard.serial
      });
      DB.guestCard = null;
    }
    save();
    return { ok: true };
  }

  if (path === '/api/auth/logout') {
    DB.signedIn = false;
    save();
    return { ok: true };
  }

  /* ---- 卡册 ---- */
  if (path === '/api/inventory') return { items: DB.inventory };

  /* ---- 出卡公告 ---- */
  if (path === '/api/feed') return { items: DB.feed.length ? DB.feed : seedFeed() };

  /* ---- 看广告免费抽 ---- */
  if (path === '/api/ad/start') {
    if (!DB.signedIn) throw err('NO_AUTH', 'Sign in first', 401);
    return { token: 'demo-' + Date.now(), used: DB.adUsed, limit: 5 };
  }
  if (path === '/api/ad/dev-complete') {
    DB.coins += 1;
    DB.adUsed += 1;
    save();
    return { ok: true, coins: DB.coins };
  }

  /* ---- 充值（演示版直接加币）---- */
  if (path === '/api/orders/checkout') {
    if (!DB.signedIn) throw err('NO_AUTH', 'Sign in first', 401);
    const packs = { p100: 100, p500: 500, p1200: 1200, p3000: 3000 };
    DB.coins += packs[body.pack] || 0;
    save();
    return { dev: true, orderId: 'demo', coins: DB.coins };
  }
  if (path === '/api/dev/pay') return { ok: true };

  /* ---- 兑换码 ---- */
  if (path === '/api/redeem') {
    const codes = { REDDIT10: 10, WELCOME20: 20, DEMO50: 50 };
    const c = String(body.code || '').trim().toUpperCase();
    if (!codes[c]) throw err('BAD_CODE', 'Invalid or used code', 400);
    DB.coins += codes[c];
    save();
    return { coins: codes[c], user: { coins: DB.coins, pity: DB.pity, ssr: DB.ssr, pitySr: PITY_SR } };
  }

  throw err('NOT_FOUND', 'Unknown endpoint: ' + path, 404);
}

function err(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

/* ---- 初始出卡公告（演示用，几个"别人"）---- */
function seedFeed() {
  const names = ['pixel_pup', 'meowmatic', 'kuro.neko', 'sora.dll', 'tofu_cat', 'bytebark'];
  const picks = [
    POOL[1], POOL[0], POOL[3], POOL[2], POOL[0], POOL[4]
  ];
  return names.map((who, i) => {
    const c = picks[i];
    return { who, card_id: c.id, name: c.name, tier: c.tier, emoji: c.emoji, image: c.image };
  }).reverse();
}

/* ============================================================
   以下为界面渲染，与原版 app.js 保持一致
   ============================================================ */
const state = {
  user: null, guestCard: null, odds: [], pool: [],
  offline: false, busy: false, adToken: null, car: [0, 0], lastDraw: null
};

function fitStage() {
  const s = Math.min(innerWidth / 1600, innerHeight / 900);
  $('#stage').style.transform = `scale(${s})`;
}
addEventListener('resize', fitStage);
fitStage();

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

function cardHTML(c, serial) {
  const num = serial != null ? `<span class="sn">#${String(serial).padStart(4, '0')}</span>` : '';
  return `<div class="card ${c.tier}">
    <img src="${c.image || ASSET + 'cards/' + c.id + '.webp'}" alt="${c.name}">
    <span class="rar">${c.tier}</span>
    <div class="plate"><span class="nm">${c.name}</span>${num}</div>
  </div>`;
}

function paintAccount() {
  const u = state.user;
  $('#coinCount').textContent = u ? u.coins : 0;
  $('#usdCount').textContent = '($' + ((u ? u.coins : 0) / 100).toFixed(2) + ')';
  $('#btnSignIn').hidden = !!u;
  $('#acctChip').hidden = !u;
}

function paintPity() {
  const u = state.user;
  const max = u ? u.pitySr : 10;
  const left = max - (u ? u.pity : 0);
  $('#pityText').innerHTML = left <= 0
    ? `Pity System: <b>next draw is a guaranteed SR!</b>`
    : `Pity System: <b>${left}</b> draw${left > 1 ? 's' : ''} until next guaranteed SR!`;
  $('#pityFill').style.width = ((u ? u.pity : 0) / max * 100) + '%';
}

function paintOdds() {
  const map = Object.fromEntries(state.odds.map((o) => [o.tier, o.pct]));
  const set = (id, t) => { const el = $(id); if (el) el.textContent = (map[t] ?? 0) + '%'; };
  set('#odR', 'R'); set('#odSR', 'SR'); set('#odSSR', 'SSR'); set('#odUR', 'UR');
  if (!state.odds.length) return;
  const line = state.odds.map((o) => `${o.tier} ${o.pct}%`).join(' · ');
  $('#btnOdds').innerHTML = `Odds: ${line} — <u>view provably fair</u>`;
}

function dropRow(who, c, fresh) {
  const el = document.createElement('div');
  el.className = 'drop';
  if (!fresh) el.style.animation = 'none';
  el.innerHTML = `<span class="av" style="background-image:url('${c.image || ASSET + 'cards/' + c.id + '.webp'}')"></span>
    <span class="tx"><b>${who}</b> pulled <span class="ic">${c.emoji || ''}</span>
    <span class="tier ${c.tier}">${c.tier}</span> <span class="nm ${c.tier}">${c.name}</span>!</span>`;
  return el;
}

function pushDrop(who, c, fresh = true) {
  const list = $('#dropsList');
  list.insertBefore(dropRow(who, c, fresh), list.firstChild);
  while (list.children.length > 12) list.removeChild(list.lastChild);
}

async function loadFeed() {
  try {
    const { items } = await api('/api/feed');
    if (!items.length) return;
    const list = $('#dropsList');
    list.innerHTML = '';
    items.slice().reverse().forEach((it) =>
      pushDrop(it.who || 'Someone', { id: it.card_id, name: it.name, tier: it.tier, emoji: it.emoji, image: it.image }, false));
  } catch (_) { /* 保留本地列表 */ }
}

function buildCarousel(carId, dotsId, idx, items) {
  const car = $(carId), dots = $(dotsId);
  car.innerHTML = ''; dots.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const s = document.createElement('div');
    s.className = 'slot';
    car.appendChild(s);
  }
  items.forEach((_, i) => {
    const d = document.createElement('i');
    d.onclick = () => { state.car[idx] = i; paintCarousel(idx, items); };
    dots.appendChild(d);
  });
  car.onclick = () => {
    state.car[idx] = (state.car[idx] + 1) % items.length;
    paintCarousel(idx, items);
  };
  paintCarousel(idx, items);
}

function paintCarousel(idx, items) {
  const car = $('#car' + (idx + 1)), dots = $('#dots' + (idx + 1));
  const n = items.length, cur = state.car[idx] % n;
  const order = [(cur - 1 + n) % n, cur, (cur + 1) % n];
  [...car.children].forEach((slot, i) => {
    const it = items[order[i]];
    slot.className = 'slot s' + i;
    slot.innerHTML = it.badge
      ? `<div class="badge-card"><div class="medal">${it.badge}</div><div class="plate">${it.name}</div></div>`
      : cardHTML(it);
  });
  [...dots.children].forEach((d, i) => d.classList.toggle('on', i === cur));
}

function paintShowcase() {
  const p = state.pool;
  const pick = (t) => p.filter((c) => c.tier === t);
  const fallback = { id: 'cyber-kitty', name: 'Cyber Kitty', tier: 'R' };
  const set1 = [...pick('R').slice(0, 1), ...pick('SR').slice(0, 1), ...pick('SSR').slice(0, 1), ...pick('SR').slice(1, 2), ...pick('R').slice(1, 2)];
  const set2 = [{ badge: '★', name: 'Paw Badge' }, ...pick('R').slice(0, 1), { badge: '✦', name: 'Star Badge' }, ...pick('UR').slice(0, 1), ...pick('SR').slice(0, 1)];
  buildCarousel('#car1', '#dots1', 0, set1.length ? set1 : [fallback]);
  buildCarousel('#car2', '#dots2', 1, set2.length ? set2 : [fallback]);
  document.querySelectorAll('.fcard').forEach((el) => {
    const c = p.find((x) => x.id === el.dataset.card) || { id: el.dataset.card, name: '', tier: 'R' };
    el.innerHTML = cardHTML(c);
  });
}

let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 2600);
}

function openModal(sel) { $(sel).classList.add('on'); }
function closeModal(sel) { $(sel).classList.remove('on'); }

function setBusy(b) {
  state.busy = b;
  $('#btnDraw').disabled = b;
  $('#btnAd').disabled = b;
  $('#machine').classList.toggle('is-busy', b);
}

/* ---------- 抽卡 ---------- */
async function onDraw() {
  if (state.busy) return;

  if (!state.user) {
    if (state.guestCard) return openAuth('Sign in to keep drawing');
    setBusy(true);
    try {
      const r = await api('/api/draw/guest', { method: 'POST' });
      state.guestCard = r.card;
      setTimeout(() => { setBusy(false); showReveal(r.card, { guest: true }); }, 1400);
    } catch (e) {
      setBusy(false);
      if (e.code === 'GUEST_LIMIT') return openAuth('Sign in to keep drawing');
      toast(e.message);
    }
    return;
  }

  setBusy(true);
  try {
    const r = await api('/api/draw', { method: 'POST', body: JSON.stringify({ key: newKey() }) });
    state.user = r.user;
    state.lastInventoryId = r.inventoryId;
    paintAccount();
    paintPity();
    setTimeout(() => { setBusy(false); showReveal(r.card, { guest: false }); }, 1400);
  } catch (e) {
    setBusy(false);
    if (e.code === 'INSUFFICIENT_COINS') { toast('Not enough coins — top up or watch an ad'); return openCoins(); }
    if (e.code === 'NO_AUTH') return openAuth('Sign in to draw');
    toast(e.message);
  }
}

function showReveal(card, { guest }) {
  state.lastDraw = card;
  const o = state.odds.find((x) => x.tier === card.tier);
  $('#rvKicker').textContent = card.tier === 'UR' ? 'SECRET RARE · 0.5%' : card.tier === 'SSR' ? 'ULTRA RARE!' : 'NEW DROP';
  $('#rvCard').innerHTML = cardHTML(card, card.serial);
  $('#rvName').textContent = card.name;
  $('#rvRar').textContent = `${TIER_LABEL[card.tier] || card.tier} · ${o ? o.pct : ''}% chance`;
  $('#rvSerial').textContent = 'No. ' + String(card.serial).padStart(4, '0');
  $('#rvGuest').hidden = !guest;
  $('#rvClose').textContent = guest ? 'Sign in to keep it' : 'Collect';
  openModal('#modalReveal');
  if (!guest) pushDrop('You', card);
}

/* ---------- 看广告 ---------- */
let adTimer;
async function onWatchAd() {
  if (state.busy) return;
  if (!state.user) return openAuth('Sign in to watch ads for free draws');
  try {
    const r = await api('/api/ad/start', { method: 'POST' });
    state.adToken = r.token;
    openModal('#modalAd');
    runAdCountdown(r.used, r.limit);
  } catch (e) { toast(e.message); }
}

function runAdCountdown(used, limit) {
  const TOTAL = 15, CIRC = 106.8;
  let left = TOTAL;
  const ring = $('#adRing'), sec = $('#adSec'), claim = $('#adClaim');
  claim.disabled = true;
  claim.textContent = `Wait ${left}s to claim free draw`;
  ring.style.strokeDashoffset = CIRC;
  sec.textContent = left;
  clearInterval(adTimer);
  adTimer = setInterval(() => {
    left -= 1;
    sec.textContent = Math.max(left, 0);
    ring.style.strokeDashoffset = CIRC * (1 - (TOTAL - left) / TOTAL);
    if (left <= 0) {
      clearInterval(adTimer);
      claim.disabled = false;
      claim.textContent = `Claim FREE draw (${used}/${limit} today)`;
    } else {
      claim.textContent = `Wait ${left}s to claim free draw`;
    }
  }, 1000);
}

$('#adClaim').onclick = async () => {
  const btn = $('#adClaim');
  btn.disabled = true;
  btn.textContent = 'Verifying…';
  try {
    await api('/api/ad/dev-complete', { method: 'POST', body: JSON.stringify({ token: state.adToken }) });
    closeModal('#modalAd');
    await refreshMe();
    toast('+1 free coin added');
    onDraw();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Try again';
    toast(e.message);
  }
};

/* ---------- 登录（演示版：本地账号，不跳 Google）---------- */
function openAuth(sub) {
  $('#authSub').textContent = sub || 'Keep your cards forever and get 3 free coins';
  openModal('#modalAuth');
}

$('#authGoogle').onclick = async () => {
  try {
    await api('/api/auth/google/start', { method: 'POST' });
    closeModal('#modalAuth');
    await refreshMe();
    toast('Signed in (demo account) +3 coins');
  } catch (e) { toast(e.message); }
};
$('#authClose').onclick = () => closeModal('#modalAuth');
$('#btnSignIn').onclick = () => openAuth();

/* ---------- 收藏墙 ---------- */
async function openVault() {
  if (!state.user) return openAuth();
  try {
    const { items } = await api('/api/inventory');
    $('#vaultSub').textContent = `${items.length} card${items.length === 1 ? '' : 's'} collected`;
    $('#vaultGrid').innerHTML = items.length
      ? items.map((it) => `<div class="vitem">${cardHTML({ id: it.card_id, name: it.name, tier: it.tier, image: it.image }, it.serial)}</div>`).join('')
      : '<p class="vault-empty">No cards yet — hit DRAW to start your collection.</p>';
    openModal('#modalVault');
  } catch (e) { toast(e.message); }
}
$('#acctChip').onclick = openVault;
$('#vaultClose').onclick = () => closeModal('#modalVault');
$('#vaultOut').onclick = async () => {
  await api('/api/auth/logout', { method: 'POST' });
  state.user = null;
  closeModal('#modalVault');
  paintAccount(); paintPity();
  toast('Signed out');
};

/* ---------- 兑换码 ---------- */
$('#vaultRedeem').onclick = () => { closeModal('#modalVault'); openModal('#modalRedeem'); };
$('#redeemClose').onclick = () => closeModal('#modalRedeem');
$('#redeemGo').onclick = async () => {
  const code = $('#redeemCode').value.trim();
  if (!code) return toast('Enter a code');
  try {
    const r = await api('/api/redeem', { method: 'POST', body: JSON.stringify({ code }) });
    state.user = r.user;
    paintAccount();
    closeModal('#modalRedeem');
    toast(`+${r.coins} coins added`);
  } catch (e) { toast(e.message); }
};

/* ---------- 充值 ---------- */
const PACKS = [
  { id: 'p100', n: 100, usd: '$1.00', note: '100 draws' },
  { id: 'p500', n: 500, usd: '$4.99', note: '500 draws', hot: true },
  { id: 'p1200', n: 1200, usd: '$9.99', note: '1,200 draws' },
  { id: 'p3000', n: 3000, usd: '$19.99', note: '3,000 draws' }
];
$('#packs').innerHTML = PACKS.map((p) =>
  `<button class="pack ${p.hot ? 'hot' : ''}" data-id="${p.id}"><b>${p.n}</b><span>coins</span><em>${p.usd} · ${p.note}</em></button>`
).join('');
$('#packs').onclick = async (e) => {
  const b = e.target.closest('.pack');
  if (!b) return;
  if (!state.user) { closeModal('#modalCoins'); return openAuth('Sign in to buy coins'); }
  try {
    const r = await api('/api/orders/checkout', { method: 'POST', body: JSON.stringify({ pack: b.dataset.id }) });
    closeModal('#modalCoins');
    if (r.dev) {
      await api('/api/dev/pay', { method: 'POST', body: JSON.stringify({ orderId: r.orderId }) });
      await refreshMe();
      toast('Demo checkout: coins added (no real payment)');
    } else {
      location.href = r.url;
    }
  } catch (e) { toast(e.message); }
};
function openCoins() { openModal('#modalCoins'); }
$('#btnGetCoins').onclick = openCoins;
$('#coinsClose').onclick = () => closeModal('#modalCoins');

/* ---------- 其它按钮 ---------- */
$('#btnDraw').onclick = onDraw;
$('#btnAd').onclick = onWatchAd;
$('#rvClose').onclick = () => {
  closeModal('#modalReveal');
  if (!state.user && state.guestCard) openAuth('Sign in to keep this card forever');
};
$('#rvShare').onclick = () => toast('Demo mode — poster export is only available on the live backend');
$('#btnOdds').onclick = () => openModal('#modalOdds');
$('#oddsClose').onclick = () => closeModal('#modalOdds');

document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m && m.id !== 'modalAd' && m.id !== 'modalAuth') m.classList.remove('on');
  });
});

/* ---------- 启动 ---------- */
async function refreshMe() {
  try {
    const r = await api('/api/me');
    state.user = r.user;
    state.guestCard = r.guestCard;
    state.odds = r.odds || [];
    state.offline = false;
  } catch (e) {
    state.offline = true;
  }
  paintAccount();
  paintPity();
  paintOdds();
}

(async function init() {
  await refreshMe();
  try {
    const { cards } = await api('/api/pool');
    state.pool = cards;
  } catch (_) {
    state.pool = POOL;
  }
  paintShowcase();
  await loadFeed();
  // 演示版不轮询后端，静默换几条"别人"的出卡，保持面板有生气
  setInterval(() => {
    if (DB.feed.length >= 12) return;
    const c = POOL[Math.floor(Math.random() * 3)];
    const who = ['pixel_pup', 'meowmatic', 'kuro.neko', 'sora.dll', 'tofu_cat'][Math.floor(Math.random() * 5)];
    pushDrop(who, c, true);
  }, 9000);
})();
