# Emberfall API (Cloudflare Worker) - skeleton

**LOCAL CODE ONLY.** Nothing in this directory has been deployed and no cloud resources exist. Do **not** run
`wrangler deploy`/`publish`, `wrangler d1 create`, create R2 buckets, or change DNS for hemiller.com until the owner
explicitly approves. All ids in `wrangler.toml` are placeholders and there are no secrets in the repo.

Targets (planned): Worker at `api.hemiller.com`, D1 for player data, R2 public bucket at `files.hemiller.com` (art + content packs).

| File | Purpose |
|---|---|
| `wrangler.toml` | D1 (`DB`) + R2 (`FILES`) bindings, placeholders |
| `schema.sql` | accounts, identities, sessions, saves (revision/version/json), txns (ledger), battle_seeds, purchases (receipt unique), content_versions, admin_roles/audit |
| `src/index.ts` | router skeleton; every endpoint returns **501** with its contract |
| `tsconfig.json`, `src/env.d.ts` | separate type-check: `npx tsc -p server/tsconfig.json` (does not affect the app build) |

## Endpoints
`POST /v1/auth/register|login|google`, `GET|PUT|DELETE /v1/save` (If-Match revisions), `GET /v1/save/backups`,
`POST /v1/save/backups/:slot/restore`, `POST /v1/economy/claim` (replays seeds with the shared pure engine),
`POST /v1/purchases/verify` (Google Play Developer API), `GET /v1/content/manifest`.
Client counterparts: `src/services/remote/*`, `src/services/purchases.ts`, `src/services/content.ts`.

## Content publishing (also local until approved)
`npm run content:build` writes `dist-content/content-v<N>.json` + `manifest.json`. Upload to R2 under `content/`
(pack first, `manifest.json` last).

## Before any deploy (checklist for the owner)
Approve resource creation, create D1/R2, fill `wrangler.toml` ids, `wrangler secret put` the secrets listed there,
apply `schema.sql`, enable the route, then flip `VITE_ONLINE=1` in the app build. See `docs/ARCHITECTURE.md`.
