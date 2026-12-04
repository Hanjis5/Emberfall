# Emberfall API (Cloudflare Worker) - skeleton

**LOCAL CODE ONLY.** Nothing in this directory has been deployed and no cloud resources exist. Do **not** run
`wrangler deploy`/`publish`, `wrangler d1 create`, create R2 buckets, or change DNS for hemiller.com until the owner
explicitly approves. All ids in `wrangler.toml` are placeholders and there are no secrets in the repo.

Targets (planned): Worker at `api.hemiller.com`, D1 for player data, R2 public bucket at `files.hemiller.com` (art + content packs).

| File | Purpose |
|---|---|
| `wrangler.toml` | D1 (`DB`) + R2 (`FILES`) bindings, placeholders |
| `schema.sql` | accounts, identities, sessions, login_failures, saves + save_backups, leaderboard_boss, mail, battle_seeds, txns (ledger), purchases (receipt unique), content_versions, admin_roles/audit |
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
`POST /v1/save/backups/:slot/restore`, `POST /v1/economy/claim`, `POST /v1/boss/start`, `POST|GET /v1/leaderboard/boss`, `GET /v1/mail`.
Still 501: `POST /v1/auth/google`, `POST /v1/purchases/verify`, `GET /v1/content/manifest`. Transactions of kind `purchase`, `promo_redeem` and `admin` are refused by `/v1/economy/claim` until their server-side tables exist.
Client counterparts: `src/services/remote/*` (`cloud.ts` is the online client), `src/ui/screens/cloudPanel.ts`, `bossBoard.ts`.

## Content publishing (also local until approved)
`npm run content:build` writes `dist-content/content-v<N>.json` + `manifest.json`. Upload to R2 under `content/`
(pack first, `manifest.json` last).

## Before any deploy (checklist for the owner)
Approve resource creation, create D1/R2, fill `wrangler.toml` ids, `wrangler secret put` the secrets listed there,
apply `schema.sql`, enable the route, then flip `VITE_ONLINE=1` in the app build. See `docs/ARCHITECTURE.md`.
