# TinyBox.ai 🎁

**A 1¢ AI gacha machine that turns your pet's photo into a collectible 3D blind-box card.**

Upload a picture of your cat or dog → the app generates a stylized 3D blind-box card → you pull it from a rarity pool (R / SR / SSR / **Hidden**) with a pity system, an append-only draw ledger, and a unique serial number per card.

Built as a single-file Cloudflare Worker: static front-end served from the same origin, JSON API on `/api/*`, D1 (SQLite) for state.

**▶ Live demo: https://xiong666yu-ui.github.io/tinybox-ai/** — a pure front-end build that runs entirely in your browser. Same UI, same odds, same pity system; no backend, no accounts, no payments. Progress is kept in `localStorage`.

> The demo lives in `docs/`. Visiting the repo's Pages root auto-redirects there. The real app (with accounts, payments, and server-side draws) is the Worker in `src/`.

---

## ✨ Features

- **Photo → 3D card.** Pet photo in, rendered blind-box card out.
- **Weighted rarity pool** with a transparent odds table.
- **Pity system** — hard guarantees so a bad streak can't run forever.
- **Provably-fair style ledger** — every roll is server-side and appended to an immutable draw log.
- **Unique serial numbers** per card, globally.
- **Guest draws** — try a pull before signing in.
- **Google Sign-in** for saving a collection.
- **Watch-ad-to-draw-free** flow with a server postback callback (dev shortcut included).
- **Creem checkout** for coin packs, webhook-verified.
- **Admin dashboard** (`/admin.html`) for odds, codes, and cards.
- **Cron sweep** every 5 min to release stuck draw tickets (never charge a coin without delivering a card).

## 🎲 Odds

| Tier | Rate | Guarantee |
|------|------|-----------|
| R · Common | 62% | — |
| SR · Rare | 30% | Guaranteed within 10 draws |
| SSR · Ultra Rare | 7.5% | Guaranteed within 30 draws |
| Hidden · Secret (`UR` in code) | 0.5% | — |

Odds live in the `tier_odds` table and can be tuned from the admin panel. Pity counters reset on the first qualifying pull.

## 🧱 Tech stack

| Layer | Choice |
|-------|--------|
| Runtime | Cloudflare Workers |
| Static assets | Workers Assets binding (`ASSETS`) |
| Database | Cloudflare D1 (SQLite) |
| Front-end | Vanilla HTML / CSS / JS — no framework, no build step |
| Payments | Creem |
| Auth | Google OAuth 2.0 |
| Tooling | `wrangler` |

## 🚀 Run locally

```bash
git clone https://github.com/xiong666yu-ui/tinybox-ai.git
cd tinybox-ai
npm install

# 1. create your local secrets file
cp .env.example .dev.vars     # then fill in real values

# 2. apply DB migrations to the local D1 instance
npm run db:local

# 3. start the dev server
npm run dev
```

`DEV_MODE=1` in `wrangler.toml` enables local shortcuts such as `/api/dev/pay` and `/api/dev-complete`, so you can test the full draw → pay → award loop without real payment or ad traffic.

## ☁️ Deploy

```bash
# create the D1 database and paste its id into wrangler.toml
wrangler d1 create tinybox-db
npm run db:remote

# push secrets (never commit these)
wrangler secret put GOOGLE_CLIENT_ID
wrangler secret put GOOGLE_CLIENT_SECRET
wrangler secret put CREEM_API_KEY
wrangler secret put CREEM_WEBHOOK_SECRET
wrangler secret put AD_POSTBACK_SECRET
wrangler secret put ADMIN_TOKEN

# ship it
npm run deploy
```

Then update `SITE_URL` in `wrangler.toml` to your deployed URL and set the matching redirect URI in the Google Cloud console.

## 🔐 Secrets

**Nothing secret is committed.** `.dev.vars` is git-ignored; `.env.example` lists the keys with blank values. Production secrets go through `wrangler secret put` and are never written to `wrangler.toml`.

## 📁 Layout

```
src/index.js      Worker entry — routing, auth, draws, payments, admin
src/gacha.js      Rarity roll + pity + ledger logic
src/util.js       Shared helpers
index.html        Main app shell
app.js            Front-end logic (calls /api/*)
styles.css        Design system
admin.html        Admin dashboard
migrations/       D1 schema + seed data
assets/           Card art and machine renders (WebP, ~828KB total)
blender/          Scripts used to render the machine / cards
docs/             Static GitHub Pages demo — pure front-end, no backend
```

## ⚠️ Disclaimer

Cards are digital collectibles with **no cash-out value**. Nothing here is financial advice, gambling infrastructure, or affiliated with any pet brand. If you deploy this, you are responsible for complying with your local rules on paid randomized rewards and for the ad / payment providers' policies.

## 📄 License

MIT — see [LICENSE](LICENSE).

---

<sub>Made for people who think their cat deserves a trading card.</sub>
