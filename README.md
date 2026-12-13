# Imposter & Mafia: Party Games

Two social-deduction party games in the browser, no app install:

- **🕵️ Imposter**: everyone gets the secret word except the imposter. Play **pass-and-play on one phone (free)** or **online, each on their own phone**.
- **🎭 Mafia**: a video game night with an automatic moderator (the server runs every phase, timer and vote). Video runs on LiveKit.

**How it makes money:** the host buys a **24-hour Party Pass (₹49 by default, via Razorpay)** to create online Imposter rooms and Mafia video rooms. Friends join free with the room code or invite link. Pass-and-play stays free so new people can try it.

---

## Run it on your laptop

Needs Node.js 20.19+ (22 recommended).

```bash
npm run install:all        # installs the site and the server
cp server/.env.example server/.env
npm run dev:server         # terminal 1: game server on http://localhost:3001
npm run dev                # terminal 2: site on http://localhost:5173
```

Open http://localhost:5173. Phones on the same Wi-Fi can open `http://<your-laptop-ip>:5173`. Vite forwards `/api` and sockets to the game server, so it behaves exactly like production.

With an empty `.env` everything still works: passes are off (all modes free) and Mafia uses Mock Video Mode (avatars instead of cameras). To try the paywall locally without Razorpay, set `FREE_PASS_CODES=TEST24` and use that code in the pass window.

## Deploy (Render, about 10 minutes)

The server serves the built site, the API and the game sockets from **one** web service.

1. Push this branch to GitHub.
2. Render → **New → Blueprint** → pick the repo. It reads `render.yaml` and creates the service (Starter plan, $7/mo; the free plan sleeps after 15 minutes and drops games in progress).
3. Fill in the environment variables it asks for (see the table below). `PASS_TOKEN_SECRET` is generated for you; **never change it after launch**, or active passes stop working.
4. Open `https://<your-service>.onrender.com/health`: you should see `"status":"ok"`.
5. Add your own domain under Settings → Custom Domains, then set `PUBLIC_URL` to it.

Elsewhere: the `Dockerfile` runs on Railway, Fly.io or any VPS (`docker build -t party-games . && docker run -p 3001:3001 --env-file server/.env party-games`). Any Node host also works with build `npm ci --include=dev && npm ci --prefix server --omit=dev && npm run build` and start `npm start`.

### Environment variables (`server/.env` or your host's settings)

| Variable | What it is |
| --- | --- |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | From Razorpay Dashboard → Account & Settings → API Keys. Start with `rzp_test_…` keys. |
| `PASS_TOKEN_SECRET` | Long random string that signs passes (required in production when passes are on). |
| `PASS_PRICE_INR`, `PASS_HOURS` | Price and validity. Default ₹49 for 24 hours. |
| `FREE_PASS_CODES` | Optional free codes for friends/influencers, e.g. `FRIENDS24,INSTA@2027-01-31`. |
| `REQUIRE_PASS` | Set `false` to make everything free. |
| `PUBLIC_URL` | Your site address, shown on the policy pages. |
| `SUPPORT_EMAIL`, `SUPPORT_PHONE`, `BUSINESS_ADDRESS`, `BUSINESS_LEGAL_NAME`, `BRAND_NAME` | Shown on /contact, /terms, /refunds. Razorpay checks these. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit Cloud project for Mafia video. Without them Mafia runs in Mock Video Mode. |
| `SHEET_CSV_URL` | Published-to-web CSV of your Google Sheet word list (defaults to the current sheet). |

## Going live with Razorpay: checklist

1. Sign up at razorpay.com and finish KYC (PAN + bank account).
2. Deploy with **test keys** first. Buy a pass with a test UPI ID / test card from Razorpay's docs, then try **Restore purchase** with the `pay_…` ID.
3. Fill `SUPPORT_EMAIL`, `SUPPORT_PHONE`, `BUSINESS_ADDRESS` and **read** the policy pages: `/terms`, `/privacy`, `/refunds`, `/delivery`, `/contact`. They are a starting point you should adjust to your situation, not legal advice. Razorpay reviews them during website verification.
4. In Razorpay → Settings → Payment Capture, keep **automatic capture** on (the server also captures as a fallback).
5. Swap to `rzp_live_…` keys and redeploy.

How passes work: no database is needed. After payment the server checks the payment with Razorpay and gives the browser a signed pass. If the tab closes mid-payment, the pass is recovered automatically on the next visit. On a new phone the buyer can restore with the payment ID from the receipt plus the email or phone used to pay. A pass always expires 24 hours after the payment, however often it is restored.

## Costs to watch

- **LiveKit** (Mafia video) is free up to 5,000 participant-minutes a month, about 20 eight-player games. After that you need a paid LiveKit plan, so check usage before marketing Mafia heavily.
- **Render** Starter: $7/month. **Razorpay**: around 2% per payment.

## Tests

```bash
npm test            # 30 server tests: game rules, anti-cheat, reconnects, payments against a fake Razorpay, full socket games
npm run lint
# Browser tests (play Imposter and Mafia across 3 browsers):
npm i -D playwright && npx playwright install chromium
npm run build && FREE_PASS_CODES=TEST24 npm start    # terminal 1
npm run test:e2e                                     # terminal 2
```

## How it's built

```
src/                      React + Vite + Tailwind site
  App.jsx                 Imposter (pass-and-play state + online screens driven by the server)
  imposter/               online Imposter connection hook
  mafia/                  Mafia client (video grid, phases, LiveKit hook)
  components/PassProvider Party Pass sheet (Razorpay checkout, restore, codes)
server/src/
  index.js / server.js    Express + Socket.io bootstrap (namespaces /mafia and /imposter)
  app.js                  static site, /api, /health, policy pages, security headers
  mafia/                  9-phase state machine, rooms, anti-cheat state filter, LiveKit permissions
  imposter/               online Imposter rooms + the original rules (rules.js)
  payments/               Razorpay client, pass service, signed pass tokens
  words/                  Google Sheet word bank with a built-in fallback list
  legal/                  Terms / Privacy / Refunds / Delivery / Contact pages
```

Game state lives in the server's memory. Two consequences:
- **Run one instance only** (don't scale horizontally).
- **A redeploy ends games in progress.** Deploy when nobody is playing.

### Mafia phases

| Phase | Length | Mics |
| --- | --- | --- |
| LOBBY | until host starts | on |
| ROLE_REVEAL | 6s | off |
| NIGHT | host setting (20s default; last 10s are the final warning) | off |
| DAWN_COOLDOWN | 3s | off |
| MORNING_REVEAL | 5s | off |
| DAY_DISCUSSION | host setting (120s default), or earlier if most players tap "ready to vote" | living players on |
| DAY_VOTING | 25s, or 2.5s after everyone has voted | living players on |
| EXECUTION_REVEAL | 5s | living players on |
| GAME_OVER | until host taps Play Again | on |

Mics are turned off on the phone itself and blocked on the server with LiveKit publish permissions, so nobody can talk at night even with a modified app. Eliminated players watch silently. If the Mafia don't pick a target in time, a random non-Mafia player is struck; a doctor who doesn't pick protects a random allowed player.

Created by **Amey Barbade**.
