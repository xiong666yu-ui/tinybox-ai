// ============ TINYBOX.AI Worker 入口 ============
import { json, fail, rid, getCookie, setCookie, clearCookie, hmacHex, timingSafeEqual, clientIp } from './util.js';
import { drawWithCoins, drawAsGuest, claimGuestCard, refundStuckTickets, PITY_SR, PITY_SSR } from './gacha.js';

const SESSION_COOKIE = 'tb_session';
const GUEST_COOKIE = 'tb_guest';
const OAUTH_STATE_COOKIE = 'tb_oauth_state';
const OAUTH_INVITE_COOKIE = 'tb_oauth_invite';
const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';
const SIGNUP_BONUS = 3;
const INVITE_BONUS = 5;
const AD_DAILY_LIMIT = 10;

/** 登录结束后跳回首页，带一个状态参数给前端提示用 */
function redirectHome(url, status, cookies = []) {
  const headers = new Headers({ location: `/?auth=${status}` });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status: 302, headers });
}

const PACKS = [
  { id: 'p100',  coins: 100,  cents: 100,  productEnv: 'CREEM_PRODUCT_P100' },
  { id: 'p500',  coins: 500,  cents: 499,  productEnv: 'CREEM_PRODUCT_P500' },
  { id: 'p1200', coins: 1200, cents: 999,  productEnv: 'CREEM_PRODUCT_P1200' },
  { id: 'p3000', coins: 3000, cents: 1999, productEnv: 'CREEM_PRODUCT_P3000' }
];

/* ---------------- 身份 ---------------- */
async function currentUser(env, request) {
  const tok = getCookie(request, SESSION_COOKIE);
  if (!tok) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.coins, u.pity_counter, u.ssr_counter, u.invite_code
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ?1 AND s.expires_at > ?2`
  ).bind(tok, Date.now()).first();
  return row || null;
}

async function requireUser(env, request) {
  const u = await currentUser(env, request);
  if (!u) throw Object.assign(new Error('Please sign in first'), { code: 'NO_AUTH', status: 401 });
  return u;
}

function ensureGuestToken(request) {
  let g = getCookie(request, GUEST_COOKIE);
  if (!g || g.length < 16) g = rid('g_');
  return g;
}

function userPayload(u) {
  return {
    id: u.id, email: u.email, name: u.display_name, coins: u.coins,
    pity: u.pity_counter, ssr: u.ssr_counter, inviteCode: u.invite_code,
    pitySr: PITY_SR, pitySsr: PITY_SSR
  };
}

/* ---------------- 路由 ---------------- */
async function api(request, env, url) {
  const p = url.pathname;
  const m = request.method;

  if (p === '/api/me' && m === 'GET') {
    const u = await currentUser(env, request);
    const guestToken = getCookie(request, GUEST_COOKIE);
    let guestCard = null;
    if (guestToken) {
      guestCard = await env.DB.prepare(
        `SELECT g.card_id AS id, g.serial, c.name, c.tier, c.emoji, c.image_url AS image
         FROM guest_draws g JOIN card_pool c ON c.id = g.card_id WHERE g.guest_token = ?1`
      ).bind(guestToken).first();
    }
    const odds = (await env.DB.prepare('SELECT tier, weight, label FROM tier_odds').all()).results;
    const total = odds.reduce((s, o) => s + o.weight, 0);
    return json({
      ok: true,
      user: u ? userPayload(u) : null,
      guestCard,
      odds: odds.map((o) => ({ tier: o.tier, label: o.label, pct: +(o.weight / total * 100).toFixed(2) }))
    });
  }

  /* ---------- 登录：Google OAuth 2.0 ---------- */
  // 1) 起跳：生成一次性 state，写进 HttpOnly cookie，用来防 CSRF
  if (p === '/api/auth/google/start' && m === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return fail('NO_GOOGLE', 'Google sign-in is not configured yet', 500);
    }
    const state = rid('st_');
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', `${url.origin}${GOOGLE_CALLBACK_PATH}`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('prompt', 'select_account');

    const secure = url.protocol === 'https:';
    const headers = new Headers({ location: authUrl.toString() });
    headers.append('set-cookie', setCookie(OAUTH_STATE_COOKIE, state, 600, secure));
    const inv = url.searchParams.get('inv');
    if (inv) headers.append('set-cookie', setCookie(OAUTH_INVITE_COOKIE, inv, 600, secure));
    return new Response(null, { status: 302, headers });
  }

  // 2) 回调：路径固定为 /api/auth/google/callback，与 Google 后台配置保持一致
  if (p === GOOGLE_CALLBACK_PATH && m === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return fail('NO_GOOGLE', 'Google sign-in is not configured yet', 500);
    }
    const secure = url.protocol === 'https:';
    const clearState = [clearCookie(OAUTH_STATE_COOKIE), clearCookie(OAUTH_INVITE_COOKIE)];

    // ---- CSRF 校验：回调带回来的 state 必须和起跳时种下的 cookie 一致 ----
    const state = url.searchParams.get('state') || '';
    const saved = getCookie(request, OAUTH_STATE_COOKIE) || '';
    if (!state || !saved || !timingSafeEqual(state, saved)) {
      return redirectHome(url, 'signin_expired', clearState);
    }
    if (url.searchParams.get('error')) {
      return redirectHome(url, 'signin_cancelled', clearState);
    }
    const code = url.searchParams.get('code') || '';
    if (!code) return redirectHome(url, 'signin_failed', clearState);

    // ---- 用 code 换 access_token ----
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}${GOOGLE_CALLBACK_PATH}`,
        grant_type: 'authorization_code'
      })
    });
    const tok = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tok.access_token) {
      return redirectHome(url, 'signin_failed', clearState);
    }

    // ---- 取用户资料（邮箱是唯一身份标识）----
    const profRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${tok.access_token}` }
    });
    const prof = await profRes.json().catch(() => ({}));
    if (!profRes.ok || !prof.email) {
      return redirectHome(url, 'signin_failed', clearState);
    }
    const email = String(prof.email).toLowerCase();
    const invite = getCookie(request, OAUTH_INVITE_COOKIE) || null;

    let u = await env.DB.prepare('SELECT * FROM users WHERE email = ?1').bind(email).first();
    if (!u) {
      const id = rid('u_');
      const inviteCode = rid('TB').toUpperCase().slice(0, 8);
      const displayName = (prof.name || email.split('@')[0]).slice(0, 24);
      await env.DB.prepare(
        `INSERT INTO users (id, email, display_name, invite_code, invited_by)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      ).bind(id, email, displayName, inviteCode, invite).run();
      // 新人金币
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET coins = coins + ?2 WHERE id = ?1 RETURNING coins').bind(id, SIGNUP_BONUS),
        env.DB.prepare(
          `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
           SELECT id, ?2, 'signup', 'welcome', coins FROM users WHERE id = ?1`
        ).bind(id, SIGNUP_BONUS)
      ]);
      // 邀请人奖励
      if (invite) {
        const inv = await env.DB.prepare('SELECT id FROM users WHERE invite_code = ?1').bind(invite).first();
        if (inv) {
          await env.DB.batch([
            env.DB.prepare('UPDATE users SET coins = coins + ?2 WHERE id = ?1').bind(inv.id, INVITE_BONUS),
            env.DB.prepare(
              `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
               SELECT id, ?2, 'invite', ?3, coins FROM users WHERE id = ?1`
            ).bind(inv.id, INVITE_BONUS, id)
          ]);
        }
      }
      u = await env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(id).first();
    }

    // 认领游客试抽的卡：登录后自动合并进背包
    const guestToken = getCookie(request, GUEST_COOKIE);
    if (guestToken) await claimGuestCard(env.DB, u.id, guestToken);

    const sessionToken = rid('s_');
    await env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?1, ?2, ?3)')
      .bind(sessionToken, u.id, Date.now() + 30 * 86400 * 1000).run();

    return redirectHome(url, 'signed_in', [
      ...clearState,
      setCookie(SESSION_COOKIE, sessionToken, 30 * 86400, secure)
    ]);
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    const tok = getCookie(request, SESSION_COOKIE);
    if (tok) await env.DB.prepare('DELETE FROM sessions WHERE token = ?1').bind(tok).run();
    return json({ ok: true }, 200, { 'set-cookie': clearCookie(SESSION_COOKIE) });
  }

  /* ---------- 抽卡 ---------- */
  if (p === '/api/draw' && m === 'POST') {
    const u = await requireUser(env, request);
    const { key } = await request.json().catch(() => ({}));
    if (!key || key.length < 8) return fail('NO_KEY', 'Missing draw key');
    const r = await drawWithCoins(env.DB, u.id, key);
    return json({ ok: true, ...r, user: userPayload(await currentUser(env, request)) });
  }

  if (p === '/api/draw/guest' && m === 'POST') {
    const guestToken = ensureGuestToken(request);
    const r = await drawAsGuest(env.DB, guestToken, clientIp(request));
    const secure = url.protocol === 'https:';
    return json({ ok: true, ...r, guestToken }, 200, {
      'set-cookie': setCookie(GUEST_COOKIE, guestToken, 30 * 86400, secure)
    });
  }

  /* ---------- 卡池 ---------- */
  if (p === '/api/pool' && m === 'GET') {
    const rows = (await env.DB.prepare(
      `SELECT id, name, tier, emoji, image_url AS image, total_supply, minted
       FROM card_pool WHERE active = 1 ORDER BY CASE tier WHEN 'R' THEN 1 WHEN 'SR' THEN 2 WHEN 'SSR' THEN 3 ELSE 4 END, id`
    ).all()).results;
    return json({ ok: true, cards: rows });
  }

  /* ---------- 收藏墙 ---------- */
  if (p === '/api/inventory' && m === 'GET') {
    const u = await requireUser(env, request);
    const rows = (await env.DB.prepare(
      `SELECT i.id, i.serial, i.source, i.drawn_at, c.id AS card_id, c.name, c.tier, c.emoji, c.image_url AS image,
              c.total_supply, c.minted
       FROM user_inventory i JOIN card_pool c ON c.id = i.card_id
       WHERE i.user_id = ?1 ORDER BY i.id DESC LIMIT 200`
    ).bind(u.id).all()).results;
    return json({ ok: true, items: rows });
  }

  /* ---------- 全站出卡公告 ---------- */
  if (p === '/api/feed' && m === 'GET') {
    const rows = (await env.DB.prepare(
      `SELECT u.display_name AS who, c.id AS card_id, c.name, c.tier, c.emoji, c.image_url AS image, i.drawn_at
       FROM user_inventory i
       JOIN card_pool c ON c.id = i.card_id
       JOIN users u ON u.id = i.user_id
       ORDER BY i.id DESC LIMIT 12`
    ).all()).results;
    return json({ ok: true, items: rows });
  }

  /* ---------- 兑换码 ---------- */
  if (p === '/api/redeem' && m === 'POST') {
    const u = await requireUser(env, request);
    const { code } = await request.json().catch(() => ({}));
    const c = await env.DB.prepare(
      `SELECT * FROM redeem_codes WHERE code = ?1
       AND used < max_uses AND (expires_at IS NULL OR expires_at > datetime('now'))`
    ).bind(String(code || '').trim().toUpperCase()).first();
    if (!c) return fail('BAD_CODE', 'That code is invalid or used up');
    const dup = await env.DB.prepare(
      `SELECT 1 FROM coin_ledger WHERE user_id = ?1 AND reason = 'redeem' AND ref = ?2`
    ).bind(u.id, c.code).first();
    if (dup) return fail('ALREADY', 'You already redeemed this code');
    await env.DB.batch([
      env.DB.prepare('UPDATE redeem_codes SET used = used + 1 WHERE code = ?1').bind(c.code),
      env.DB.prepare('UPDATE users SET coins = coins + ?2 WHERE id = ?1 RETURNING coins').bind(u.id, c.coins),
      env.DB.prepare(
        `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
         SELECT id, ?2, 'redeem', ?3, coins FROM users WHERE id = ?1`
      ).bind(u.id, c.coins, c.code)
    ]);
    return json({ ok: true, coins: c.coins, user: userPayload(await currentUser(env, request)) });
  }

  /* ---------- 激励广告 ---------- */
  if (p === '/api/ad/start' && m === 'POST') {
    const u = await requireUser(env, request);
    const today = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ad_sessions WHERE user_id = ?1 AND created_at > datetime('now','-1 day')`
    ).bind(u.id).first();
    if (today.n >= AD_DAILY_LIMIT) {
      return fail('AD_LIMIT', `Daily free draws used up (${AD_DAILY_LIMIT}/day). Come back tomorrow!`, 429);
    }
    const token = rid('ad_');
    await env.DB.prepare('INSERT INTO ad_sessions (token, user_id, ip, status) VALUES (?1, ?2, ?3, ?4)')
      .bind(token, u.id, clientIp(request), 'started').run();
    const sig = env.AD_POSTBACK_SECRET ? await hmacHex(env.AD_POSTBACK_SECRET, token) : '';
    return json({
      ok: true, token, limit: AD_DAILY_LIMIT, used: today.n + 1,
      postback: `/api/ad/postback?token=${token}&sig=${sig}`
    });
  }

  // 广告平台服务端回调（S2S）：核验签名后才加币
  if (p === '/api/ad/postback' && (m === 'GET' || m === 'POST')) {
    const token = url.searchParams.get('token') || '';
    const sig = url.searchParams.get('sig') || '';
    if (!env.AD_POSTBACK_SECRET) return fail('NO_SECRET', 'Ad postback secret not configured', 500);
    const expect = await hmacHex(env.AD_POSTBACK_SECRET, token);
    if (!timingSafeEqual(expect, sig)) return fail('BAD_SIG', 'Bad signature', 403);
    return json(await verifyAdSession(env, token));
  }

  // 开发模式下的本地模拟回调（上线前会关掉 DEV_MODE）
  if (p === '/api/ad/dev-complete' && m === 'POST') {
    if (env.DEV_MODE !== '1') return fail('DEV_OFF', 'Not available', 403);
    const { token } = await request.json().catch(() => ({}));
    return json(await verifyAdSession(env, token));
  }

  if (p === '/api/ad/status' && m === 'GET') {
    const token = url.searchParams.get('token') || '';
    const s = await env.DB.prepare('SELECT status FROM ad_sessions WHERE token = ?1').bind(token).first();
    return json({ ok: true, status: s ? s.status : 'unknown' });
  }

  /* ---------- 支付 ---------- */
  if (p === '/api/orders/checkout' && m === 'POST') {
    const u = await requireUser(env, request);
    const { pack } = await request.json().catch(() => ({}));
    const pk = PACKS.find((x) => x.id === pack);
    if (!pk) return fail('BAD_PACK', 'Unknown pack');
    const orderId = rid('o_');
    await env.DB.prepare(
      'INSERT INTO orders (id, user_id, coins, amount_cents, status) VALUES (?1, ?2, ?3, ?4, ?5)'
    ).bind(orderId, u.id, pk.coins, pk.cents, 'pending').run();

    const productId = env[pk.productEnv];
    if (env.CREEM_API_KEY && productId) {
      const r = await fetch('https://api.creem.io/v1/checkouts', {
        method: 'POST',
        headers: { 'x-api-key': env.CREEM_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({
          product_id: productId,
          success_url: `${env.SITE_URL}/?paid=1`,
          metadata: { userId: u.id, orderId, coins: pk.coins }
        })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.checkout_url) return fail('CREEM_ERROR', 'Checkout could not be created', 502);
      await env.DB.prepare('UPDATE orders SET provider_order_id = ?2 WHERE id = ?1').bind(orderId, data.id).run();
      return json({ ok: true, orderId, url: data.checkout_url });
    }
    // 未配置 Creem：本地演示收银台
    return json({ ok: true, orderId, dev: true, url: `/dev-checkout.html?order=${orderId}` });
  }

  // Creem Webhook：验签 → 幂等 → 加币
  if (p === '/api/webhooks/creem' && m === 'POST') {
    const raw = await request.text();
    if (!env.CREEM_WEBHOOK_SECRET) return fail('NO_SECRET', 'Webhook secret not configured', 500);
    const sig = request.headers.get('creem-signature') || '';
    const expect = await hmacHex(env.CREEM_WEBHOOK_SECRET, raw);
    if (!timingSafeEqual(expect, sig)) return fail('BAD_SIG', 'Bad signature', 403);

    const evt = JSON.parse(raw || '{}');
    if (evt.eventType !== 'checkout.completed' && evt.type !== 'checkout.completed') {
      return json({ ok: true, ignored: true });
    }
    const obj = evt.object || evt.data || {};
    const meta = obj.metadata || {};
    const providerOrderId = obj.id || obj.request_id;
    const order = await env.DB.prepare(
      'SELECT * FROM orders WHERE id = ?1 OR provider_order_id = ?2 LIMIT 1'
    ).bind(meta.orderId || '', providerOrderId || '').first();
    if (!order) return fail('NO_ORDER', 'Order not found', 404);

    // 幂等：已经发过货就直接返回成功，绝不重复加币
    if (order.status === 'paid') return json({ ok: true, duplicate: true });

    const token = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE orders SET status = 'paid', paid_at = datetime('now'), provider_order_id = ?2 WHERE id = ?1 AND status != 'paid'`
      ).bind(order.id, providerOrderId || null),
      env.DB.prepare('UPDATE users SET coins = coins + ?2, last_draw_token = ?3 WHERE id = ?1 RETURNING coins')
        .bind(order.user_id, order.coins, token),
      env.DB.prepare(
        `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
         SELECT id, ?2, 'topup', ?3, coins FROM users WHERE id = ?1 AND last_draw_token = ?4`
      ).bind(order.user_id, order.coins, order.id, token)
    ]);
    return json({ ok: true });
  }

  /* ---------- 炫耀海报 ---------- */
  const og = p.match(/^\/api\/og\/(\d+)\.svg$/);
  if (og && m === 'GET') {
    const row = await env.DB.prepare(
      `SELECT i.serial, u.display_name, u.invite_code, c.name, c.tier, c.image_url
       FROM user_inventory i JOIN card_pool c ON c.id = i.card_id JOIN users u ON u.id = i.user_id
       WHERE i.id = ?1`
    ).bind(+og[1]).first();
    if (!row) return new Response('Not found', { status: 404 });
    const svg = posterSVG(row, env.SITE_URL);
    return new Response(svg, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=300' } });
  }

  /* ---------- 运营后台 ---------- */
  if (p.startsWith('/api/admin/')) {
    const tok = request.headers.get('x-admin-token') || '';
    if (!env.ADMIN_TOKEN || !timingSafeEqual(env.ADMIN_TOKEN, tok)) {
      return fail('NO_ADMIN', 'Wrong admin token', 401);
    }
    if (p === '/api/admin/overview' && m === 'GET') {
      const q = async (sql) => (await env.DB.prepare(sql).all()).results;
      return json({
        ok: true,
        users: (await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n,
        draws: (await env.DB.prepare('SELECT COUNT(*) AS n FROM user_inventory').first()).n,
        paidOrders: (await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS cents FROM orders WHERE status='paid'").first()),
        pool: await q('SELECT id, name, tier, minted, total_supply, active FROM card_pool ORDER BY tier, id'),
        odds: await q('SELECT tier, weight, label FROM tier_odds'),
        codes: await q('SELECT code, coins, max_uses, used FROM redeem_codes'),
        ledger: await q('SELECT l.*, u.email FROM coin_ledger l JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 50')
      });
    }
    if (p === '/api/admin/odds' && m === 'POST') {
      const { tier, weight } = await request.json().catch(() => ({}));
      if (!tier || !(weight >= 0)) return fail('BAD', 'tier and weight required');
      await env.DB.prepare('UPDATE tier_odds SET weight = ?2 WHERE tier = ?1').bind(tier, Math.round(weight)).run();
      return json({ ok: true });
    }
    if (p === '/api/admin/code' && m === 'POST') {
      const { code, coins, maxUses } = await request.json().catch(() => ({}));
      if (!code || !(coins > 0)) return fail('BAD', 'code and coins required');
      await env.DB.prepare(
        'INSERT OR REPLACE INTO redeem_codes (code, coins, max_uses) VALUES (?1, ?2, ?3)'
      ).bind(String(code).toUpperCase(), Math.round(coins), maxUses || 100).run();
      return json({ ok: true });
    }
    if (p === '/api/admin/card' && m === 'POST') {
      const { id, name, tier, emoji, image, totalSupply } = await request.json().catch(() => ({}));
      if (!id || !name || !['R', 'SR', 'SSR', 'UR'].includes(tier)) return fail('BAD', 'id, name, tier required');
      await env.DB.prepare(
        `INSERT INTO card_pool (id, name, tier, emoji, image_url, total_supply) VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, tier=excluded.tier, image_url=excluded.image_url`
      ).bind(id, name, tier, emoji || '', image || `/assets/cards/${id}.png`, totalSupply || null).run();
      return json({ ok: true });
    }
  }

  // 开发用：模拟付款成功（上线前关掉 DEV_MODE）
  if (p === '/api/dev/pay' && m === 'POST') {
    if (env.DEV_MODE !== '1') return fail('DEV_OFF', 'Not available', 403);
    const { orderId } = await request.json().catch(() => ({}));
    const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?1').bind(orderId || '').first();
    if (!order) return fail('NO_ORDER', 'Order not found', 404);
    if (order.status === 'paid') return json({ ok: true, duplicate: true });
    const token = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(`UPDATE orders SET status='paid', paid_at=datetime('now') WHERE id=?1 AND status!='paid'`).bind(order.id),
      env.DB.prepare('UPDATE users SET coins = coins + ?2, last_draw_token = ?3 WHERE id = ?1').bind(order.user_id, order.coins, token),
      env.DB.prepare(
        `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
         SELECT id, ?2, 'topup', ?3, coins FROM users WHERE id = ?1 AND last_draw_token = ?4`
      ).bind(order.user_id, order.coins, order.id, token)
    ]);
    return json({ ok: true, coins: order.coins });
  }

  return fail('NOT_FOUND', 'Unknown endpoint', 404);
}

/* ---------------- 广告核验加币 ---------------- */
async function verifyAdSession(env, token) {
  const s = await env.DB.prepare('SELECT * FROM ad_sessions WHERE token = ?1').bind(token || '').first();
  if (!s) return { ok: false, code: 'NO_AD', message: 'Unknown ad session' };
  if (s.status === 'verified') return { ok: true, duplicate: true };
  if (s.status === 'consumed') return { ok: false, code: 'AD_USED', message: 'Already used' };

  const mark = crypto.randomUUID();
  const r = await env.DB.batch([
    env.DB.prepare(
      `UPDATE ad_sessions SET status='verified', verified_at=datetime('now') WHERE token=?1 AND status='started'`
    ).bind(token),
    env.DB.prepare('UPDATE users SET coins = coins + 1, last_draw_token = ?2 WHERE id = ?1 RETURNING coins')
      .bind(s.user_id, mark),
    env.DB.prepare(
      `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
       SELECT id, 1, 'ad', ?2, coins FROM users WHERE id = ?1 AND last_draw_token = ?3`
    ).bind(s.user_id, token, mark)
  ]);
  if (!r[0].meta.changes) return { ok: true, duplicate: true };
  return { ok: true, coins: 1 };
}

/* ---------------- 海报 SVG ---------------- */
function posterSVG(row, site) {
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const color = { R: '#4fd6f5', SR: '#ff9d3c', SSR: '#ffd24a', UR: '#ff6bd6' }[row.tier] || '#fff';
  const serial = '#' + String(row.serial).padStart(4, '0');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#141634"/><stop offset="1" stop-color="#0a0b18"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#bg)"/>
<circle cx="900" cy="300" r="330" fill="${color}" opacity="0.12"/>
<image href="${esc(row.image_url)}" x="90" y="65" width="330" height="495" preserveAspectRatio="xMidYMid slice"/>
<rect x="90" y="65" width="330" height="495" fill="none" stroke="${color}" stroke-width="6"/>
<text x="480" y="180" font-family="Segoe UI,Arial" font-size="30" fill="#98a0c4" letter-spacing="6">${esc(row.tier)} DROP</text>
<text x="480" y="280" font-family="Segoe UI,Arial" font-size="76" font-weight="800" fill="#fff">${esc(row.name)}</text>
<text x="480" y="360" font-family="Segoe UI,Arial" font-size="44" font-weight="700" fill="${color}">${esc(serial)}</text>
<text x="480" y="450" font-family="Segoe UI,Arial" font-size="34" fill="#cfd5f0">pulled by ${esc(row.display_name || 'a collector')}</text>
<text x="480" y="540" font-family="Segoe UI,Arial" font-size="26" fill="#7c85ad">${esc(site)}/?inv=${esc(row.invite_code || '')}</text>
<text x="480" y="590" font-family="Segoe UI,Arial" font-size="22" fill="#5d6588">TINYBOX.AI · 100% Digital Ownership · No Cash-out Value</text>
</svg>`;
}

/* ---------------- Worker 入口 ---------------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(request, env, url);
      } catch (e) {
        if (e && e.code) return fail(e.code, e.message, e.status || 400);
        console.error('API error', e && e.stack ? e.stack : e);
        return fail('SERVER_ERROR', 'Something went wrong on our side', 500);
      }
    }
    if (url.pathname === '/') {
      return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refundStuckTickets(env.DB).then((n) => console.log('refunded', n)));
  }
};
