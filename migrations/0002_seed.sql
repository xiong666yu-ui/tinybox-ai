-- 卡池种子数据
INSERT OR IGNORE INTO card_pool (id, name, tier, emoji, image_url, total_supply) VALUES
  ('cyber-kitty',      'Cyber Kitty',      'R',   '🐱', '/assets/cards/cyber-kitty.webp',      NULL),
  ('cyber-shiba',      'Cyber Shiba',      'R',   '🐕', '/assets/cards/cyber-shiba.webp',      NULL),
  ('knight-retriever', 'Knight Retriever', 'SR',  '🐶', '/assets/cards/knight-retriever.webp', 5000),
  ('mecha-warrior',    'Mecha Warrior',    'SR',  '🤖', '/assets/cards/mecha-warrior.webp',    5000),
  ('nebula-dragon',    'Nebula Dragon',    'SSR', '🐉', '/assets/cards/nebula-dragon.webp',    500),
  ('aurora-kitten',    'Aurora Kitten',    'UR',  '✨', '/assets/cards/aurora-kitten.webp',    50);

-- 稀有度权重（万分制，合计 10000）
INSERT OR IGNORE INTO tier_odds (tier, weight, label) VALUES
  ('R',   6200, 'RARE'),
  ('SR',  3000, 'SUPER RARE'),
  ('SSR', 750,  'ULTRA RARE'),
  ('UR',  50,   'SECRET RARE');

-- 社区推广兑换码
INSERT OR IGNORE INTO redeem_codes (code, coins, max_uses) VALUES ('REDDIT10', 10, 1000);
INSERT OR IGNORE INTO redeem_codes (code, coins, max_uses) VALUES ('WELCOME20', 20, 10000);
