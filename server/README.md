# Emberfall API (Cloudflare Worker) - skeleton

**LOCAL CODE ONLY.** Nothing in this directory has been deployed and no cloud resources exist. Do **not** run
`wrangler deploy`/`publish`, `wrangler d1 create`, create R2 buckets, or change DNS for hemiller.com until the owner
explicitly approves. All ids in `wrangler.toml` are placeholders and there are no secrets in the repo.

Targets (planned): Worker at `api.hemiller.com`, D1 for player data, R2 public bucket at `files.hemiller.com` (art + content packs).

| File | Purpose |
|---|---|
| `wrangler.toml` | D1 (`DB`) + R2 (`FILES`) bindings, placeholders |
| `schema.sql` | accounts, identities, sessions, login_failures, saves + save_backups, leaderboard_boss, mail, battle_seeds, txns (ledger), purchases (receipt unique), content_versions, admin_roles/audit, events, boss_rush_runs/best/payouts |
| `src/index.ts` | router; `auth.ts`, `save.ts`, `leaderboard.ts` hold the handlers; unfinished endpoints return **501** with their contract |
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

## Before any deploy (checklist for the owner; none of this has been done)
1. Approve resource creation: the D1 database and, if wanted, the R2 bucket; put the real ids in `wrangler.toml`.
2. Apply `schema.sql` (a fresh database needs no migration). Later schema changes need real migrations.
3. **Set `ENVIRONMENT = "production"` (or remove it) in the deployed vars.** It is `"local"` in the repo for wrangler dev only.
4. **Confirm `SKIP_REPLAY_FOR_ADMIN` is `"0"` or absent.** If it is `"1"` outside a local environment the Worker refuses every request (500 `misconfigured`); do not rely on that, check it. Admin accounts must never skip replay in production.
5. `EVENT_REWARDS` is `"1"` (amounts in `docs/ECONOMY-7DAY.md` approved 2026-12-04): set it to `"0"` on the deployment if events should launch without payouts. Keep `LB_REWARDS = "1"` only if boss rank rewards should be live. `ARENA_REWARDS` is `"1"` (approved amounts in `docs/ECONOMY-7DAY.md`): it is the Arena rewards switch, so set it to `"0"` on the deployment if Arena should launch without payouts. Turning it on never pays weeks or days that closed while it was off, so decide before launch: whatever closes while it is `"0"` is permanently unpaid. `EVENT_SHOP_REWARDS` is `"1"` (Cinders and Cinder Shop amounts in `docs/ECONOMY-7DAY.md` approved 2026-12-04; set it to `"0"` on the deployment to launch without them; it has no effect unless `EVENT_REWARDS` is also `"1"`). Cinders are never paid retroactively for claims made while it was `"0"`. `FEATURED_BANNER` is `"1"` (approved 2026-12-04; set it to `"0"` to refuse pulls with `banner_off`; it has no effect unless `EVENT_REWARDS` is also `"1"`). It never pays gems; it only changes which Ultra a premium-odds pull gives.
5b. **`BOSS_RUSH_REWARDS` is `"1"`:** approved by the owner 2026-12-04 (amounts and schedule in `docs/ECONOMY-7DAY.md`). It has no effect unless `EVENT_REWARDS` is also `"1"`. Set it to `"0"` to refuse milestone claims (`rewards_off`) and stop placement mail; windows that close while `"0"` are never paid later.
6. Set `ALLOWED_ORIGINS` to the real app origins; add edge rate limits for login and register.
7. Add the route and DNS for `api.hemiller.com` (only after you confirm the zone).
8. Check the Workers CPU limit against a long registration replay (each `claim` batch is at most 200 txns).
9. Build the app with `VITE_ONLINE=1` and `VITE_API_BASE` set to the API; flip it only after a preview deployment passes.
10. `wrangler secret put` any secrets added later (Google sign-in, purchase verification). None exist yet.
