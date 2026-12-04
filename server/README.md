# Emberfall API (Cloudflare Worker) - skeleton

**LOCAL CODE ONLY.** Nothing in this directory has been deployed and no cloud resources exist. Do **not** run
`wrangler deploy`/`publish`, `wrangler d1 create`, create R2 buckets, or change DNS for hemiller.com until the owner
explicitly approves. All ids in `wrangler.toml` are placeholders and there are no secrets in the repo.

Targets (planned): Worker at `api.hemiller.com`, D1 for player data, R2 public bucket at `files.hemiller.com` (art + content packs).

| File | Purpose |
|---|---|
| `wrangler.toml` | D1 (`DB`) + R2 (`FILES`) bindings, placeholders |
| `schema.sql` | accounts, identities, sessions, login_failures, saves + save_backups, leaderboard_boss, mail, battle_seeds, txns (ledger), purchases (receipt unique), content_versions, admin_roles/audit, events, boss_rush_runs/best/payouts |
| `src/index.ts` | router with each route's contract; `auth.ts` (+ `google.ts` ID-token check), `save.ts`, `leaderboard.ts`, `purchases.ts` (Play verify), `content.ts` (manifest) hold the handlers |
| `tsconfig.json`, `tsconfig.test.json` | separate type-checks (`npm run typecheck` in `server/`); they do not affect the app build |

## Run it locally (never deploys)
```
cd server && NODE_ENV= npm install          # NODE_ENV=production would skip dev dependencies
npm run db:local                            # wrangler d1 execute emberfall --local --file=schema.sql  (local file DB under .wrangler/)
npm run dev -- --var "ALLOWED_ORIGINS:http://127.0.0.1:5184"   # wrangler dev --local on :8787
VITE_ONLINE=1 VITE_API_BASE=http://127.0.0.1:8787 npm run dev   # from the repo root: the app against it
npm test && npm run typecheck               # server tests (43+) use the real schema.sql on node:sqlite
```
After a schema change, delete `server/.wrangler` and re-run `db:local` (the local DB is disposable).

## Endpoints
Implemented: `POST /v1/auth/register|login|logout`, `GET /v1/profile`, `PUT /v1/profile/name`, `GET|PUT|DELETE /v1/save`, `GET /v1/save/backups`,
`POST /v1/save/backups/:slot/restore`, `POST /v1/economy/claim`, `GET /v1/arena/me|opponents|leaderboard`, `PUT /v1/arena/defense`, `POST /v1/arena/refresh|start|finish`, `POST /v1/boss/start`, `POST|GET /v1/leaderboard/boss`, `GET /v1/mail`, `GET /v1/events`, `GET /v1/bossrush`, `POST /v1/bossrush/start|finish`, `GET /v1/content/manifest` (the bundled pack the server replays with: version, sha256, per-section hashes; `?appVersion=` below `minAppVersion` -> 426 `update_required`; `?contentVersion=&sha256=` -> `action` ok|download|update_app).
`POST /v1/auth/google` (Google ID token verified against Google's JWKS: RS256, iss, aud = `GOOGLE_CLIENT_ID`, exp/iat with 2 min skew, email_verified; signs in, links to the Bearer session's account, or creates an account like register; an email that already has a password account gets 409 `link_required`; 503 `not_configured` while `GOOGLE_CLIENT_ID` is empty).
`POST /v1/purchases/verify` (`BILLING_MODE=play` + `PLAY_SERVICE_ACCOUNT_JSON` only, else 503 `not_configured`; Play Developer API purchases.products.get with a service-account token, purchaseState/consumption/acknowledgement checks, orderId and token unique in `purchases`, granted as a server-originated `purchase` txn in the ledger, then consumed or acknowledged). No route answers 501 any more. Transactions of kind `purchase`, `promo_redeem` and `admin` are refused by `/v1/economy/claim`: a `purchase` txn can only be written by the server itself after verifying the receipt.
Client counterparts: `src/services/remote/*` (`cloud.ts` is the online client), `src/ui/screens/cloudPanel.ts`, `bossBoard.ts`.

## Content publishing (also local until approved)
`npm run content:build` writes `dist-content/content-v<N>.json` + `manifest.json`. Upload to R2 under `content/`
(pack first, `manifest.json` last).

## Go-live runbook (NOTHING here has been run; every step waits for the owner's approval)

Copy-paste steps, in order. Steps marked **OWNER** need the owner's own accounts, payment details or identity and cannot be done by anyone else.
Everything else can be run by whoever has the owner's go-ahead and the resulting credentials.

### Does the Cloudflare free tier suffice? (general knowledge, NOT from docs in this repo; check https://developers.cloudflare.com/workers/platform/limits/ and https://developers.cloudflare.com/d1/platform/pricing/ before deciding)
- **Workers Free: no, not for this Worker.** Free gives 100,000 requests/day but only **10 ms CPU per request**. Password login/register runs PBKDF2 with 100,000 iterations, and `/v1/economy/claim` replays whole battles (up to 200 txns per batch at registration), Arena and Boss Rush replay fights server-side. Those requests will exceed 10 ms CPU and fail. **Workers Paid ($5/month)** raises CPU to 30 s per request by default and includes 10 million requests/month; it is the minimum for launch.
- **D1: free-tier limits are enough for a small launch**, and the Paid plan's included D1 usage is larger. Free (general knowledge): 5 GB storage, 5 million rows read/day, 100,000 rows written/day. Every accepted txn writes about 2 rows (ledger + state), plus sessions and logs, so 100,000 writes/day is roughly 300-500 daily active players at today's txn rate. On Workers Paid the included D1 allowance is 25 billion rows read and 50 million rows written per month.
- **R2 (art + content packs):** free tier is 10 GB storage, 1 million writes and 10 million reads a month, no egress fees; about 18 MB of art fits easily. Optional: the app ships its art and content in the APK.

### Every setting
Worker `[vars]` in `wrangler.toml` (not secret; commit the real values):

| Name | Launch value | Meaning |
|---|---|---|
| `ENVIRONMENT` | `"production"` | `"local"` only for `wrangler dev`. |
| `SKIP_REPLAY_FOR_ADMIN` | `"0"` | Must be `"0"` or absent: with `"1"` outside local the Worker refuses every request (500 `misconfigured`). |
| `ALLOWED_ORIGINS` | `"https://localhost,capacitor://localhost"` | CORS origins. Capacitor Android serves the app from `https://localhost`. Drop `http://localhost:5173` (dev). |
| `CONTENT_PREFIX` | `"content/"` | R2 key prefix for content packs. |
| `GOOGLE_CLIENT_ID` | the **Web** OAuth client id | Google sign-in `aud`. Empty = `POST /v1/auth/google` answers 503 `not_configured` (button hidden in the app anyway). Comma-separated list allowed. |
| `BILLING_MODE` | `"mock"` | `"mock"` = no real purchases (503 `not_configured`). `"play"` only after the owner approves real billing. |
| `PLAY_PACKAGE_NAME` | `"com.hemiller.emberfall"` | Purchases must belong to this app. |
| `LB_REWARDS`, `ARENA_REWARDS`, `EVENT_REWARDS`, `EVENT_SHOP_REWARDS`, `FEATURED_BANNER`, `BOSS_RUSH_REWARDS` | as approved (all `"1"` today) | Reward switches; see the notes below. Nothing is ever paid retroactively for time a switch was `"0"`. |

Worker **secret** (never in the repo): `PLAY_SERVICE_ACCOUNT_JSON` (the service-account key file, only needed when `BILLING_MODE = "play"`).

App build variables (`npm run build`): `VITE_ONLINE=1`, `VITE_API_BASE=https://api.hemiller.com`, `VITE_FILES_BASE=https://files.hemiller.com` (only if R2 is used), `VITE_GOOGLE_CLIENT_ID=<Web client id>` (empty hides Google sign-in), `VITE_BILLING_MODE=mock` (`play` only with the server in `play`). Leave `VITE_TEST_BUILD` and `VITE_ENABLE_ADMIN` unset for release.

Reward switch notes (unchanged decisions):
- `EVENT_REWARDS` is `"1"` (amounts in `docs/ECONOMY-7DAY.md` approved 2026-12-04): set it to `"0"` on the deployment if events should launch without payouts. Keep `LB_REWARDS = "1"` only if boss rank rewards should be live. `ARENA_REWARDS` is `"1"` (approved amounts in `docs/ECONOMY-7DAY.md`): it is the Arena rewards switch, so set it to `"0"` on the deployment if Arena should launch without payouts. Turning it on never pays weeks or days that closed while it was off, so decide before launch: whatever closes while it is `"0"` is permanently unpaid. `EVENT_SHOP_REWARDS` is `"1"` (Cinders and Cinder Shop amounts in `docs/ECONOMY-7DAY.md` approved 2026-12-04; set it to `"0"` on the deployment to launch without them; it has no effect unless `EVENT_REWARDS` is also `"1"`). Cinders are never paid retroactively for claims made while it was `"0"`. `FEATURED_BANNER` is `"1"` (approved 2026-12-04; set it to `"0"` to refuse pulls with `banner_off`; it has no effect unless `EVENT_REWARDS` is also `"1"`). It never pays gems; it only changes which Ultra a premium-odds pull gives.
- **`BOSS_RUSH_REWARDS` is `"1"`:** approved by the owner 2026-12-04 (amounts and schedule in `docs/ECONOMY-7DAY.md`). It has no effect unless `EVENT_REWARDS` is also `"1"`. Set it to `"0"` to refuse milestone claims (`rewards_off`) and stop placement mail; windows that close while `"0"` are never paid later.

### A. Accounts (OWNER)
1. **OWNER - Cloudflare:** sign in to the Cloudflare account that holds the `hemiller.com` zone; subscribe to **Workers Paid**; approve creating the D1 database (and R2 bucket if wanted).
2. **OWNER - Google Play Console:** developer account; create the app with package `com.hemiller.emberfall`; complete the store listing, content rating, data safety and target audience forms; upload a signed release AAB to the **internal testing** track (Play only allows in-app products after an AAB with the billing permission is uploaded; `@capgo/native-purchases` adds it at `npx cap sync`). Add license-tester Gmail accounts (Settings > License testing).
3. **OWNER - in-app products** (Monetize > Products > In-app products), all **one-time (managed) products**, ids exactly the catalog SKUs, prices as in `src/services/catalog.ts`: `diamonds_80` $0.99, `diamonds_500` $4.99, `diamonds_1200` $9.99, `diamonds_2500` $19.99, `diamonds_6500` $49.99, `gold_20k` $1.99, `gold_120k` $9.99, `gold_700k` $49.99, `ember_pass` $4.99, `energy_pass` $4.99, `starter_bundle` $4.99. The server consumes every product except `starter_bundle` (acknowledged, stays owned), so passes are re-bought each month as one-time products, not Play subscriptions.
4. **OWNER - Google Cloud OAuth** (console.cloud.google.com, same project for both): configure the OAuth consent screen (app name, support email, privacy policy URL); create an OAuth client of type **Web application** (its id is `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID`); create OAuth clients of type **Android** for `com.hemiller.emberfall` with the SHA-1 of the upload key AND of the Play App Signing key (Play Console > Test and release > App integrity).
5. **OWNER - service account for purchase checks:** in the same Cloud project enable **Google Play Android Developer API**; IAM > Service accounts > create one (no roles needed); Keys > Add key > JSON and download it. In Play Console > Users and permissions > Invite new users, invite the service account's email with app access to Emberfall and the permissions **View financial data** and **Manage orders and subscriptions**. New permissions can take up to a day to work.

### B. Cloudflare resources and deploy (after A.1; run from `server/`)
```
cd server && NODE_ENV= npm install
npx wrangler login                                             # OWNER: browser sign-in to the Cloudflare account
npx wrangler d1 create emberfall                               # prints database_id: put it in wrangler.toml [[d1_databases]]
npx wrangler d1 execute emberfall --remote --file=schema.sql   # fresh database: the schema is the migration
npx wrangler r2 bucket create emberfall-files                  # optional (art/content on files.hemiller.com)
```
Edit `wrangler.toml`: real `database_id`; `[vars]` as in the table above (`ENVIRONMENT = "production"`, `ALLOWED_ORIGINS`, `GOOGLE_CLIENT_ID`, `BILLING_MODE = "mock"`); uncomment `routes = [{ pattern = "api.hemiller.com/*", zone_name = "hemiller.com" }]` (or add `api.hemiller.com` as a Custom Domain in the dashboard, which also creates the DNS record). Then:
```
npx wrangler deploy --dry-run --outdir /tmp/emberfall-dry      # bundles locally, uploads nothing
npm test && npm run typecheck
npx wrangler deploy                                            # FIRST REAL DEPLOY - owner go-ahead
curl -s https://api.hemiller.com/v1/content/manifest           # expect {"version":1,...}
curl -s -X POST https://api.hemiller.com/v1/purchases/verify   # expect 503 not_configured (mock billing)
```
Content (optional, only with R2): `cd .. && npm run content:build`, then upload the pack first and the manifest last:
```
npx wrangler r2 object put emberfall-files/content/content-v1.json --file=dist-content/content-v1.json --remote
npx wrangler r2 object put emberfall-files/content/manifest.json --file=dist-content/manifest.json --remote
```
Add edge rate limiting (Cloudflare WAF > Rate limiting rules) on `/v1/auth/*` as a second layer over the Worker's own limits. Before inviting players, register a test account with a long offline history and check the claim replay stays well inside the CPU limit (`wrangler tail` shows CPU time per request).

### C. App build (repo root)
```
VITE_ONLINE=1 VITE_API_BASE=https://api.hemiller.com VITE_GOOGLE_CLIENT_ID=<web-client-id> VITE_BILLING_MODE=mock npm run build
npm run verify:release                                         # no admin code in dist/
npx cap sync android                                           # adds the native side of @capgo/capacitor-social-login and @capgo/native-purchases
cd android && ./gradlew bundleRelease                          # OWNER: signed with the upload key (keystore is the owner's)
```
Upload the AAB to internal testing (OWNER), test with a license tester: Google sign-in, register/login, cloud save, events.

### D. Turning real billing on (only when the owner approves; mock stays the default until then)
```
cd server
npx wrangler secret put PLAY_SERVICE_ACCOUNT_JSON < /path/to/service-account.json   # the JSON key from A.5; never commit it
# wrangler.toml: BILLING_MODE = "play"
npx wrangler deploy
```
Rebuild the app with `VITE_BILLING_MODE=play`, upload to internal testing, buy each product with a license tester (test cards, no charge), and check: gems arrive once, the product shows consumed in Play Console > Order management, a retry of the same purchase does not pay twice, `security_log` has no `purchase_ack_failed`. Then promote to production.

### Owner-only steps (summary)
Cloudflare sign-in, Workers Paid plan and resource approval (A.1, `wrangler login`); Play Console account, app, listing/forms, AAB upload and signing keys (A.2, C); in-app product setup and prices (A.3); OAuth consent screen and client ids (A.4); service account key + Play Console invite (A.5); approving the first deploy, the DNS/route for `api.hemiller.com`, and switching `BILLING_MODE` to `"play"` (B, D).

### Not covered yet (known)
- Refunds and chargebacks: purchases refunded in Play are not clawed back (needs Real-time developer notifications or the Voided Purchases API).
- A paid purchase the ledger refuses (a second `starter_bundle`) is left unacknowledged so Google refunds it automatically after 3 days; the app checks ownership before buying, so this needs two devices racing.
