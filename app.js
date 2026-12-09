/* ============ TINYBOX.AI 前端 ============
   这里只负责"发请求 + 画界面"。概率、扣币、保底全部由服务端决定，
   前端任何一行代码都改不了抽卡结果。 */

const API = '';                       // 同源；本地跑 wrangler dev 时是 http://127.0.0.1:8787
const $ = (s) => document.querySelector(s);
const TIER_LABEL = { R: 'RARE', SR: 'SUPER RARE', SSR: 'ULTRA RARE', UR: 'SECRET RARE' };

const state = {
  user: null,
  guestCard: null,
  odds: [],
  pool: [],
  offline: false,
  busy: false,
  adToken: null,
  car: [0, 0],
  lastDraw: null
};

/* ---------- 舞台缩放：设计稿 1600x900 ---------- */
function fitStage() {
  const s = Math.min(innerWidth / 1600, innerHeight / 900);
  $('#stage').style.transform = `scale(${s})`;
}
addEventListener('resize', fitStage);
fitStage();

/* ---------- 接口封装 ---------- */
async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      ...opts,
      credentials: 'include',
      headers: { 'content-type': 'application/json', ...(opts.headers || {}) }
    });
  } catch (_) {
    throw Object.assign(new Error('Backend not reachable'), { code: 'OFFLINE' });
  }
  const text = await r.text();
  let data = {};
  try { data = JSON.parse(text); } catch (_) { data = {}; }
  if (!r.ok) {
    throw Object.assign(
      new Error(data.message || `Server error (${r.status})`),
      { code: data.code || 'HTTP_' + r.status, status: r.status }
    );
  }
  return data;
}

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

/* ---------- 卡牌渲染 ---------- */
function cardHTML(c, serial) {
  const num = serial != null ? `<span class="sn">#${String(serial).padStart(4, '0')}</span>` : '';
  return `<div class="card ${c.tier}">
    <img src="${c.image || 'assets/cards/' + c.id + '.webp'}" alt="${c.name}">
    <span class="rar">${c.tier}</span>
    <div class="plate"><span class="nm">${c.name}</span>${num}</div>
  </div>`;
}

/* ---------- 顶部账户 ---------- */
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

/* ---------- 出卡公告 ---------- */
function dropRow(who, c, fresh) {
  const el = document.createElement('div');
  el.className = 'drop';
  if (!fresh) el.style.animation = 'none';
  el.innerHTML = `<span class="av" style="background-image:url('${c.image || 'assets/cards/' + c.id + '.webp'}')"></span>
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
  } catch (_) { /* 离线时保留本地列表 */ }
}

/* ---------- 卡册轮播 ---------- */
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

/* ---------- 提示条 ---------- */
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

/* ---------- 抽卡 ---------- */
function setBusy(b) {
  state.busy = b;
  $('#btnDraw').disabled = b;
  $('#btnAd').disabled = b;
  $('#machine').classList.toggle('is-busy', b);
}

async function onDraw() {
  if (state.busy) return;
  if (state.offline) return toast('Backend is not running — start it with npm run dev');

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

/* ---------- 看广告免费抽 ---------- */
let adTimer;
async function onWatchAd() {
  if (state.busy) return;
  if (state.offline) return toast('Backend is not running');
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
    // 正式环境：等广告平台的服务器回调 /api/ad/postback 加币，这里只负责轮询状态。
    // 开发环境：用 DEV_MODE 下的模拟回调代替。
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

/* ---------- 登录：Google OAuth ---------- */
function openAuth(sub) {
  $('#authSub').textContent = sub || 'Keep your cards forever and get 3 free coins';
  openModal('#modalAuth');
}

$('#authGoogle').onclick = () => {
  // 交给服务端做 OAuth 跳转；state 由服务端生成并校验
  const inv = new URLSearchParams(location.search).get('inv');
  location.href = '/api/auth/google/start' + (inv ? `?inv=${encodeURIComponent(inv)}` : '');
};
$('#authClose').onclick = () => closeModal('#modalAuth');
$('#btnSignIn').onclick = () => openAuth();

// 登录跳转回来后，根据 ?auth= 参数给个提示
(function handleAuthReturn() {
  const a = new URLSearchParams(location.search).get('auth');
  if (!a) return;
  const msg = {
    signed_in: 'Signed in',
    signin_cancelled: 'Sign-in was cancelled',
    signin_expired: 'Sign-in expired — please try again',
    signin_failed: 'Google sign-in failed — please try again'
  }[a];
  history.replaceState({}, '', location.pathname);
  if (msg) setTimeout(() => toast(msg), 400);
})();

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
      toast('Dev checkout: coins added');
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
$('#rvShare').onclick = () => {
  if (state.lastInventoryId) {
    window.open(`/api/og/${state.lastInventoryId}.svg`, '_blank', 'noopener');
  } else {
    toast('Sign in and draw to get your shareable poster');
  }
};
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
    $('#offlineBanner').classList.add('on');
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
    state.pool = [];
  }
  paintShowcase();
  await loadFeed();
  setInterval(loadFeed, 12000);
})();
