// ============ 服务端抽卡引擎 ============
// 铁律：概率、扣币、保底全部在这里算，前端只发请求、只收结果。
// 浏览器里的任何代码都改不动这里的任何一个数字。

import { randInt } from './util.js';

export const PITY_SR = 10;   // 连续 10 抽必出 SR 及以上
export const PITY_SSR = 30;  // 连续 30 抽必出 SSR 及以上
export const TIER_ORDER = ['R', 'SR', 'SSR', 'UR'];

export class GachaError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

/** 按权重掷稀有度。pity / ssr 是"含本次在内"的已抽次数。 */
async function rollTier(db, pity, ssr) {
  const odds = (await db.prepare('SELECT tier, weight FROM tier_odds').all()).results;
  const byTier = Object.fromEntries(odds.map((o) => [o.tier, o.weight]));

  if (ssr >= PITY_SSR) return 'SSR';                       // 硬保底 SSR
  if (pity >= PITY_SR) {                                   // 硬保底 SR+，在 SR/SSR/UR 里按权重
    const pool = ['SR', 'SSR', 'UR'].filter((t) => (byTier[t] || 0) > 0);
    const total = pool.reduce((s, t) => s + byTier[t], 0);
    if (total > 0) {
      let r = randInt(total);
      for (const t of pool) { r -= byTier[t]; if (r < 0) return t; }
    }
    return 'SR';
  }
  const pool = TIER_ORDER.filter((t) => (byTier[t] || 0) > 0);
  const total = pool.reduce((s, t) => s + byTier[t], 0);
  let r = randInt(total);
  for (const t of pool) { r -= byTier[t]; if (r < 0) return t; }
  return pool[0] || 'R';
}

/** 在指定稀有度里挑一张还有库存的卡；该稀有度售罄就降级。 */
async function pickCard(db, tier) {
  let idx = TIER_ORDER.indexOf(tier);
  while (idx >= 0) {
    const t = TIER_ORDER[idx];
    const rows = (await db.prepare(
      `SELECT id, name, tier, emoji, image_url FROM card_pool
       WHERE tier = ?1 AND active = 1 AND (total_supply IS NULL OR minted < total_supply)`
    ).bind(t).all()).results;
    if (rows.length) return rows[randInt(rows.length)];
    idx -= 1;
  }
  throw new GachaError('POOL_EMPTY', 'All cards are sold out', 503);
}

const tierRank = (t) => TIER_ORDER.indexOf(t);

export function cardPayload(card, serial) {
  return { id: card.id, name: card.name, tier: card.tier, emoji: card.emoji, image: card.image_url, serial };
}

/**
 * 付费抽卡。
 * 关键点：
 *  1. 扣币和计数器递增是同一条 SQL，条件是 coins >= 1 —— 并发 100 个请求只有有币的能过。
 *  2. 流水和票据用同一个事务标记 last_draw_token 做门闩，扣币没成功就一条都不会写。
 *  3. 客户端带幂等键，重复提交返回同一张卡，不会重复扣币。
 */
export async function drawWithCoins(db, userId, key) {
  // 幂等：同一张票据已经出过卡，直接返回
  const done = await db.prepare(
    `SELECT t.card_id, t.serial, c.id AS id, c.name, c.tier, c.emoji, c.image_url
     FROM draw_tickets t JOIN card_pool c ON c.id = t.card_id
     WHERE t.id = ?1 AND t.user_id = ?2 AND t.status = 'done'`
  ).bind(key, userId).first();
  if (done) {
    const u = await db.prepare('SELECT coins, pity_counter, ssr_counter FROM users WHERE id = ?1').bind(userId).first();
    const row = await db.prepare(
      'SELECT id FROM user_inventory WHERE user_id = ?1 AND card_id = ?2 AND serial = ?3'
    ).bind(userId, done.card_id, done.serial).first();
    return {
      reused: true, inventoryId: row ? row.id : null,
      card: cardPayload(done, done.serial), coins: u.coins, pity: u.pity_counter, ssr: u.ssr_counter
    };
  }

  const token = crypto.randomUUID();

  // ---- 第一阶段：原子扣币 + 计数 + 记账 + 立票据 ----
  const reserve = await db.batch([
    db.prepare(
      `UPDATE users
       SET coins = coins - 1, pity_counter = pity_counter + 1, ssr_counter = ssr_counter + 1,
           last_draw_token = ?2
       WHERE id = ?1 AND coins >= 1
       RETURNING coins, pity_counter, ssr_counter`
    ).bind(userId, token),
    db.prepare(
      `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
       SELECT id, -1, 'draw', ?2, coins FROM users WHERE id = ?1 AND last_draw_token = ?3`
    ).bind(userId, key, token),
    db.prepare(
      `INSERT INTO draw_tickets (id, user_id, source, status)
       SELECT ?2, id, 'coin', 'reserved' FROM users WHERE id = ?1 AND last_draw_token = ?3`
    ).bind(userId, key, token)
  ]);

  const upd = reserve[0];
  if (!upd.meta.changes) {
    const u = await db.prepare('SELECT coins FROM users WHERE id = ?1').bind(userId).first();
    if (!u) throw new GachaError('NO_USER', 'Please sign in first', 401);
    throw new GachaError('INSUFFICIENT_COINS', 'Not enough coins', 402);
  }
  const after = upd.results[0];

  // ---- 第二阶段：定稀有度、选卡、铸造编号 ----
  const tier = await rollTier(db, after.pity_counter, after.ssr_counter);
  const card = await pickCard(db, tier);

  await db.batch([
    db.prepare(
      `INSERT INTO user_inventory (user_id, card_id, serial, source)
       SELECT ?1, id, minted + 1, 'coin' FROM card_pool WHERE id = ?2`
    ).bind(userId, card.id),
    db.prepare('UPDATE card_pool SET minted = minted + 1 WHERE id = ?1').bind(card.id),
    db.prepare(
      `UPDATE users SET
         pity_counter = CASE WHEN ?2 >= ?3 THEN 0 ELSE pity_counter END,
         ssr_counter  = CASE WHEN ?2 >= ?4 THEN 0 ELSE ssr_counter END,
         last_draw_token = NULL
       WHERE id = ?1`
    ).bind(userId, tierRank(card.tier), tierRank('SR'), tierRank('SSR')),
    db.prepare(
      `UPDATE draw_tickets SET status = 'done', card_id = ?2,
         serial = (SELECT minted FROM card_pool WHERE id = ?2),
         completed_at = datetime('now')
       WHERE id = ?1`
    ).bind(key, card.id)
  ]);

  const u = await db.prepare('SELECT coins, pity_counter, ssr_counter FROM users WHERE id = ?1').bind(userId).first();
  const inv = await db.prepare(
    'SELECT id, serial FROM user_inventory WHERE user_id = ?1 AND card_id = ?2 ORDER BY id DESC LIMIT 1'
  ).bind(userId, card.id).first();

  return {
    reused: false, inventoryId: inv.id,
    card: cardPayload(card, inv.serial), coins: u.coins, pity: u.pity_counter, ssr: u.ssr_counter
  };
}

/** 游客免费试抽 1 次：每个游客令牌限 1 次，同一 IP 每天限 3 次。 */
export async function drawAsGuest(db, guestToken, ip) {
  // 已经抽过：直接把那张卡再给他看一遍，不重新掷骰子
  const existing = await db.prepare(
    `SELECT g.card_id, g.serial, c.id AS id, c.name, c.tier, c.emoji, c.image_url
     FROM guest_draws g JOIN card_pool c ON c.id = g.card_id WHERE g.guest_token = ?1`
  ).bind(guestToken).first();
  if (existing) return { reused: true, card: cardPayload(existing, existing.serial) };

  const ipCount = await db.prepare(
    `SELECT COUNT(*) AS n FROM guest_draws WHERE ip = ?1 AND drawn_at > datetime('now','-1 day')`
  ).bind(ip).first();
  if (ipCount.n >= 3) {
    throw new GachaError('GUEST_LIMIT', 'Sign in to keep drawing', 429);
  }

  const tier = await rollTier(db, 0, 0);
  const card = await pickCard(db, tier);

  const res = await db.batch([
    db.prepare(
      `INSERT INTO guest_draws (guest_token, ip, card_id, serial)
       SELECT ?1, ?2, id, minted + 1 FROM card_pool
       WHERE id = ?3 AND NOT EXISTS (SELECT 1 FROM guest_draws WHERE guest_token = ?1)`
    ).bind(guestToken, ip, card.id),
    db.prepare(
      `UPDATE card_pool SET minted = minted + 1
       WHERE id = ?1 AND EXISTS (SELECT 1 FROM guest_draws WHERE guest_token = ?2 AND card_id = ?1)`
    ).bind(card.id, guestToken)
  ]);

  if (!res[0].meta.changes) {
    const old = await db.prepare(
      `SELECT g.card_id, g.serial, c.id AS id, c.name, c.tier, c.emoji, c.image_url
       FROM guest_draws g JOIN card_pool c ON c.id = g.card_id WHERE g.guest_token = ?1`
    ).bind(guestToken).first();
    if (!old) throw new GachaError('GUEST_ERROR', 'Try again', 500);
    return { reused: true, card: cardPayload(old, old.serial) };
  }

  const g = await db.prepare('SELECT serial FROM guest_draws WHERE guest_token = ?1').bind(guestToken).first();
  return { reused: false, card: cardPayload(card, g.serial) };
}

/** 登录后把游客抽到的卡认领进背包。 */
export async function claimGuestCard(db, userId, guestToken) {
  const g = await db.prepare(
    'SELECT card_id, serial FROM guest_draws WHERE guest_token = ?1'
  ).bind(guestToken).first();
  if (!g) return null;
  await db.prepare(
    `INSERT OR IGNORE INTO user_inventory (user_id, card_id, serial, source)
     VALUES (?1, ?2, ?3, 'guest')`
  ).bind(userId, g.card_id, g.serial).run();
  return g;
}

/** 回收卡死的票据：扣了币但没出卡（Worker 中途崩了），退币。 */
export async function refundStuckTickets(db) {
  const stuck = (await db.prepare(
    `SELECT id, user_id FROM draw_tickets
     WHERE status = 'reserved' AND created_at < datetime('now','-2 minutes')`
  ).all()).results;
  let refunded = 0;
  for (const t of stuck) {
    const token = crypto.randomUUID();
    const r = await db.batch([
      db.prepare(
        `UPDATE users SET coins = coins + 1, pity_counter = MAX(pity_counter - 1, 0),
           ssr_counter = MAX(ssr_counter - 1, 0), last_draw_token = ?2 WHERE id = ?1 RETURNING coins`
      ).bind(t.user_id, token),
      db.prepare(
        `INSERT INTO coin_ledger (user_id, delta, reason, ref, balance_after)
         SELECT id, 1, 'refund', ?2, coins FROM users WHERE id = ?1 AND last_draw_token = ?3`
      ).bind(t.user_id, t.id, token),
      db.prepare(`UPDATE draw_tickets SET status = 'refunded', completed_at = datetime('now') WHERE id = ?1`).bind(t.id)
    ]);
    if (r[0].meta.changes) refunded++;
  }
  return refunded;
}
