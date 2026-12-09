-- ============ 用户表 ============
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT UNIQUE,
  display_name  TEXT,
  coins         INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
  pity_counter  INTEGER NOT NULL DEFAULT 0,   -- 距上次出 SR 及以上已抽次数
  ssr_counter   INTEGER NOT NULL DEFAULT 0,   -- 距上次出 SSR 及以上已抽次数
  invite_code   TEXT UNIQUE,
  invited_by    TEXT,
  last_draw_token TEXT,                       -- 抽卡原子操作的事务标记
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============ 卡池资产表 ============
CREATE TABLE IF NOT EXISTS card_pool (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  tier         TEXT NOT NULL CHECK (tier IN ('R','SR','SSR','UR')),
  emoji        TEXT,
  image_url    TEXT,
  total_supply INTEGER,                        -- NULL = 不限量
  minted       INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1
);

-- ============ 稀有度权重（后台可热改） ============
CREATE TABLE IF NOT EXISTS tier_odds (
  tier   TEXT PRIMARY KEY,
  weight INTEGER NOT NULL,
  label  TEXT
);

-- ============ 用户背包：全站唯一铸造编号 ============
CREATE TABLE IF NOT EXISTS user_inventory (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   TEXT NOT NULL REFERENCES users(id),
  card_id   TEXT NOT NULL REFERENCES card_pool(id),
  serial    INTEGER NOT NULL,
  source    TEXT NOT NULL,
  drawn_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (card_id, serial)
);

-- ============ 金币流水账本：只追加，不删不改 ============
CREATE TABLE IF NOT EXISTS coin_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       TEXT NOT NULL REFERENCES users(id),
  delta         INTEGER NOT NULL,
  reason        TEXT NOT NULL,
  ref           TEXT,
  balance_after INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============ 支付订单：防重复发货 ============
CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id),
  provider          TEXT NOT NULL DEFAULT 'creem',
  provider_order_id TEXT UNIQUE,
  coins             INTEGER NOT NULL,
  amount_cents      INTEGER NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'USD',
  status            TEXT NOT NULL DEFAULT 'pending',
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at           TEXT
);

-- ============ 激励广告会话：服务端核验 ============
CREATE TABLE IF NOT EXISTS ad_sessions (
  token       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  ip          TEXT,
  status      TEXT NOT NULL DEFAULT 'started',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  verified_at TEXT
);

-- ============ 兑换码 ============
CREATE TABLE IF NOT EXISTS redeem_codes (
  code       TEXT PRIMARY KEY,
  coins      INTEGER NOT NULL,
  max_uses   INTEGER NOT NULL DEFAULT 1,
  used       INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT
);

-- ============ 登录验证码 / 会话 ============
CREATE TABLE IF NOT EXISTS auth_codes (
  email      TEXT NOT NULL,
  code       TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);

-- ============ 抽卡票据：幂等 + 崩溃可回收 ============
CREATE TABLE IF NOT EXISTS draw_tickets (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  source       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'reserved',
  card_id      TEXT,
  serial       INTEGER,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

-- ============ 游客试抽 ============
CREATE TABLE IF NOT EXISTS guest_draws (
  guest_token TEXT PRIMARY KEY,
  ip          TEXT,
  card_id     TEXT NOT NULL,
  serial      INTEGER NOT NULL,
  drawn_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_inv_user ON user_inventory(user_id);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON coin_ledger(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_ad_user_day ON ad_sessions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ticket_status ON draw_tickets(status, created_at);
