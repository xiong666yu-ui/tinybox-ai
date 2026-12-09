// 自测：登录改成 Google OAuth 之后，不需要密钥就能验证的部分。
// 需要登录的用例（抽卡 / 并发防刷 / 广告 / 兑换码 / 账本）等你填好 Google 密钥后再跑，
// 跑之前先在浏览器里用 Google 登录一次，然后把这个文件顶部的 COOKIE 填上。

const BASE = 'http://127.0.0.1:8787';
const COOKIE = '';          // 登录后从浏览器开发者工具里复制 tb_session 的值，填这里
let cookie = COOKIE;
const log = (...a) => console.log(...a);

async function req(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    redirect: 'manual',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(opts.headers || {}) }
  });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 200) }; }
  return { status: r.status, data, location: r.headers.get('location') };
}

const ok = (name, cond, extra = '') => log(cond ? '  PASS' : '  FAIL', name, extra);

log('\n== 1. 游客免费试抽 ==');
const g1 = await req('/api/draw/guest', { method: 'POST' });
ok('游客第一次抽到卡', g1.data.ok && g1.data.card, JSON.stringify(g1.data.card));
const g2 = await req('/api/draw/guest', { method: 'POST' });
ok('游客第二次不重复出卡', g2.data.reused === true && g2.data.card.id === g1.data.card.id);

log('\n== 2. Google OAuth 端点 ==');
const start = await req('/api/auth/google/start');
if (start.status === 500 && start.data.code === 'NO_GOOGLE') {
  ok('未填密钥时明确报错（而不是假装成功）', true, start.data.message);
} else if (start.status === 302) {
  const u = new URL(start.location);
  ok('起跳跳到 Google 授权页', u.hostname === 'accounts.google.com');
  ok('回调地址固定为 /api/auth/google/callback',
    u.searchParams.get('redirect_uri').endsWith('/api/auth/google/callback'),
    u.searchParams.get('redirect_uri'));
  ok('带上了 state 参数（CSRF 防护）', !!u.searchParams.get('state'));
  ok('只申请 openid email profile 权限', u.searchParams.get('scope') === 'openid email profile');
} else {
  ok('起跳返回预期状态', false, start.status + ' ' + JSON.stringify(start.data));
}

log('\n== 3. CSRF 校验：伪造的回调必须被拒 ==');
const fake = await req('/api/auth/google/callback?code=fake&state=attacker-state');
ok('没有正确 state cookie 时不发放会话',
  fake.status === 302 && fake.location === '/?auth=signin_expired',
  `${fake.status} ${fake.location}`);

log('\n== 4. 旧的邮箱验证码接口已彻底移除 ==');
const old1 = await req('/api/auth/request', { method: 'POST', body: JSON.stringify({ email: 'a@b.com' }) });
const old2 = await req('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email: 'a@b.com', code: '123456' }) });
ok('/api/auth/request 已不存在', old1.status === 404, old1.data.code);
ok('/api/auth/verify 已不存在', old2.status === 404, old2.data.code);

if (!COOKIE) {
  log('\n（未填 COOKIE，跳过需要登录的用例：抽卡 / 并发防刷 / 广告 / 兑换码 / 账本）');
  process.exit(0);
}

log('\n== 5. 登录后状态 ==');
const me = await req('/api/me');
ok('已登录', !!me.data.user, JSON.stringify(me.data.user));

log('\n== 6. 抽卡扣币 ==');
const d1 = await req('/api/draw', { method: 'POST', body: JSON.stringify({ key: 'k1-' + Date.now() }) });
ok('扣 1 币出卡', d1.data.ok && d1.data.card, 'coins=' + d1.data.user?.coins);

log('\n== 7. 幂等 ==');
const key = 'idem-' + Date.now();
const i1 = await req('/api/draw', { method: 'POST', body: JSON.stringify({ key }) });
const i2 = await req('/api/draw', { method: 'POST', body: JSON.stringify({ key }) });
ok('同一 key 不重复扣币', i2.data.reused === true && i2.data.user.coins === i1.data.user.coins);

log('\n== 8. 并发防刷 ==');
let coins = (await req('/api/me')).data.user.coins;
while (coins > 1) {
  const r = await req('/api/draw', { method: 'POST', body: JSON.stringify({ key: 'burn-' + coins + '-' + Math.random() }) });
  if (!r.data.ok) break;
  coins = r.data.user.coins;
}
const burst = await Promise.all(Array.from({ length: 100 }, (_, i) =>
  req('/api/draw', { method: 'POST', body: JSON.stringify({ key: 'burst-' + i + '-' + Date.now() }) })
));
const won = burst.filter((b) => b.data.ok && !b.data.reused).length;
ok('只剩 1 币时并发 100 次只成功 1 次', won === 1, `成功=${won}`);

log('\n== 9. 激励广告 ==');
const ad = await req('/api/ad/start', { method: 'POST' });
ok('拿到广告凭证', ad.data.ok && ad.data.token);
const dc = await req('/api/ad/dev-complete', { method: 'POST', body: JSON.stringify({ token: ad.data.token }) });
ok('服务端核验后 +1 币', dc.data.ok);
const dc2 = await req('/api/ad/dev-complete', { method: 'POST', body: JSON.stringify({ token: ad.data.token }) });
ok('重复回调不重复加币', dc2.data.duplicate === true);

log('\n== 10. 兑换码 ==');
const rd = await req('/api/redeem', { method: 'POST', body: JSON.stringify({ code: 'reddit10' }) });
ok('兑换码加币', rd.data.ok, 'coins=' + rd.data.user?.coins);
