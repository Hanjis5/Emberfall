# Architecture: local-first, online-ready

Target: Cloudflare Worker `api.hemiller.com` (D1 player data), R2 `files.hemiller.com` (art + content packs), Android via Capacitor.
The Worker/D1/R2 are **local skeleton code only** (`server/`); nothing is deployed.

```
 UI (src/ui, main.ts)  -- only talks to -->  GameServices  (services/bootstrap.ts, createGameServices)
                                               |
   +-------------+--------------+--------------+----------------+----------------+
   | clock       | economy      | saves        | content        | purchases      |  auth
   | core/clock  | LocalEconomy | Local|Remote | Bundled|Remote | provider +     |  LocalAuth
   | Offset/Sys  | (ONLY mutator| (If-Match    | (sha256, cache | ReceiptVerifier|  (+identities)
   |             |  of currency)|  revisions)  |  fallback)     | Placeholder|   |
   +------+------+------+-------+------+-------+--------+-------+ Remote ----+---+
          |             |              |                |             |
          |   pure engine (src/engine, core/rng mulberry32)           |
          v             v              v                v             v
     server time   save.ledger     ApiClient  ---->  api.hemiller.com (Worker + D1)      files.hemiller.com (R2)
                   (last 50 txns)  retry/queue                                            content/manifest.json
```

## Requirement -> files
| Concern | Where |
|---|---|
| Data layer | `src/data/*` (static) -> `services/content.ts` (ContentPack) -> `data/registry.ts` (`setActiveContent`; `getHero/getStage/getEnemy` read it). `allHeroes`/`chapters` stay static exports. |
| Economy | `core/economy.ts` (contract), `services/economy.ts` (`LocalEconomyService`, `createLocalEconomy`, `replayTxn`). Only file allowed to write `currencies`/scroll+shard counters/apply rewards (guarded by `tests/architecture.test.ts`). Shop catalog: `services/catalog.ts`; legacy `store.ts` is a thin wrapper. |
| Determinism | `core/rng.ts`: seed = `txnSeed(accountId, kind, save.rngNonce)`, `mulberry32`. Every txn stores `{seed, input, result, deltas}` in `save.ledger` (ring of 50). `replayTxn(saveBefore, txn, content)` re-executes and compares. `bootstrap.createSeeder` makes battle-claim seeds. |
| Clock | `core/clock.ts` (`systemClock`, `OffsetClock.sync`, `FakeClock`). `ApiClient` syncs it from `Date`/`serverTime`. No `Date.now`/`Math.random` elsewhere (architecture test). |
| Save versioning | `CONFIG.saveVersion` = 2; `services/save.ts` MIGRATIONS (v0->1, v1->2 adds `rngNonce`, `identities`, `ledger`), checksum + backups. Tests: `services-economy.test.ts`. |
| Accounts | `core/identity.ts`, `services/auth.ts` (stable `acc_<uuid>`, `linkIdentity`, `changeUsername`), `services/identity.ts` (`GooglePlayGamesAuthProvider` stub). |
| Purchases + odds | `services/purchases.ts`: `PurchaseProvider` -> `ReceiptVerifier` (Local placeholder / Remote) -> `economy.grantPurchase` (`buyDiamonds`), `SUMMON_ODDS_DISCLOSURE` (derived from `engine/summon.ts`). |
| Admin gating | `src/admin/index.ts` is the only entry, loaded via `if (__ADMIN_BUILD__) await import('../admin')`; `vite.config.ts` defines the flag (false in production); `scripts/verify-release.mjs` (`npm run verify:release`) builds and greps `dist/`. `guard.ts` role check stays in the service layer; cheats go through `economy.adminGrant/adminSetCurrencies/adminPatch` (logged as `admin` txns). |
| Content packs | `services/content.ts` (`validateContentPack`, `RemoteContentProvider`), `data/version.ts` (`CONTENT_VERSION`), `npm run content:build` -> `dist-content/` for R2. |
| Remote | `services/remote/api.ts` (`ApiClient`, offline queue), `services/remote/saveService.ts` (`RemoteSaveService`), `server/` skeleton (501s). |
| Android | Capacitor wraps `dist/`; `capacitor.config.ts`; billing + Play Games via plugins behind `PurchaseProvider` / `ExternalAuthProvider`; localStorage store can swap to Capacitor Preferences behind `KeyValueStore`. |

## Future API contract (Bearer token; every JSON reply carries `serverTime`)
| Endpoint | Request | Response |
|---|---|---|
| `POST /v1/auth/register` | `{username,password,guestAccountId?}` | `{token,accountId,role}` |
| `POST /v1/auth/login` | `{username,password}` | `{token,accountId,role}` |
| `POST /v1/auth/google` | `{playerId,serverAuthCode,accountId?}` | `{token,accountId}` |
| `GET /v1/save` | - | `{save,revision}` / 404 |
| `PUT /v1/save` | `If-Match: rev\|*`, `{save}` | `{revision}` / 409 `{save,revision}` |
| `POST /v1/economy/claim` | `{txns}` | `{accepted,rejected,save}` (server replays seeds with the shared engine) |
| `POST /v1/purchases/verify` | `{sku,purchaseToken,accountId}` | `VerifiedReceipt` |
| `GET /v1/content/manifest` | - | `{version,url,sha256,minAppVersion}` |

Conflict policy (409): `lastWriteWins` on `lastSeen`, optional `onConflict` hook; loser is kept in the local backup ring.

## Migration checklist: local -> online
1. Owner approves cloud work; create D1 + R2, fill `server/wrangler.toml`, `wrangler secret put` secrets, apply `server/schema.sql`.
2. Implement the 501 handlers; share `src/engine` + `src/core/rng.ts` with the Worker (workspace/build step); pin ContentPack version per txn.
3. Implement a remote `AuthService` (`/v1/auth/*`) and use it in `bootstrap.ts` when online (auth is still local today); wire `GooglePlayGamesAuthProvider`.
4. Upload art and `npm run content:build` output to R2 (`content/`, manifest last).
5. Implement Play Billing plugin + `/v1/purchases/verify`; online builds already refuse placeholder receipts.
6. Server rejects saves whose ledger fails replay; server-side admin roles replace local flag.
7. Build with `VITE_ONLINE=1`, `mode=production`; run `npm run verify:release`; Capacitor sync.
8. Staged rollout; keep local mirror/offline mode as the fallback.

## Battle rendering and art pipeline
- `src/ui/screens/battle.ts`: Raid-style battle. A full-bleed arena (`art/bg/ch<N>.jpg`, one per chapter) with a container-query stage; units are absolutely placed in cqh units (squad left in two staggered rows, enemies right, bosses x`BOSS_SCALE`). Each unit = shadow + sprite + floating name/HP. No frames; framed portraits stay in collection, detail and summon screens.
- Animation: idle breathing (CSS), lunge/cast (WAAPI on `.mv`, `translate` anchors so `transform` composes), hit flash/shake, floating numbers, death fade, DOM-particle skill FX (slash, fire, water, leaf, wind, dark, holy, heal) plus projectiles. A rim-light `drop-shadow` filter (`--rim`) keeps every sprite readable on any arena. Turn-order chips are round head crops of the same sprites.
- Names use `battleName()` (text before the first comma) and `nameSize()` to fit; debug hook `?efbdebug=1` exposes `window.__efb` (spawnFx/anchor/views) for visual FX checks.
- `src/art/sprites.ts`: URL helpers, per-creature `SPRITE_SCALE`, `mountSprite()` which falls back to a feathered procedural portrait if a sprite 404s, so missing art never breaks a battle.
- Assets: transparent WebP in `public/art/heroes|enemies/<id>.webp` (120 heroes, 53 enemies), 6 arenas. Heroes face right, enemies left. Generated with `.claude/skills/generate-character-art` (flux-2-pro + background removal); ~18 MB total.
- Everything stays local; no Cloudflare resources were created or deployed.

## Landscape shell and battle layout (update)
- App is landscape only (`sensorLandscape` on Android). `.ef-app` is a CSS grid: top bar, 84px left nav rail (Camp/Heroes/Realm/Summon/Shop), content area. Screens use landscape media blocks in `src/ui/app.css`; Heroes is a side column plus roster grid, Settings a two-column grid, Camp a painted hearth scene with a right action column. Hearth and world-map backgrounds are painted art with manifests under `public/art/`.
- Battle stage uses container-query units. Squad slots sit at x 8-43% and enemies mirror them on the right, leaving a wide central gap so sides never touch in wave 1; bosses at x 68%, boss-wave minions at x 87%. Units are about 37cqh tall. The skill banner sits at z-index 1 under the units; the battle log is small and translucent; a ghost marker fades in about 1.1s after a death and the unit leaves the turn strip.
- Sprites are compressed WebP; `SPRITE_SCALE` tunes small creatures.
- Modals (retreat, stage sheet, dialogue, results, summon reveal) have landscape variants; verified at 844x390 and 1280x720.

## Online accounts: password rule (owner requirement)
When the server is built, passwords are hashed server-side with a salted slow hash (Argon2id, scrypt or PBKDF2) and never stored, logged or returned in plain text; the client sends the password only over TLS. Today's local `AuthService` already stores only a salted PBKDF2 hash (`hashNew`), but local hashing is not a substitute for the server rule.

## Squad editor and card performance

- `src/ui/screens/squad.ts` is a full-screen route (`squad`, immersive): arena with four full-body figures on top, filterable horizontal roster below. Tap a roster card to fill the next open slot, tap a figure to remove it, drag a figure onto another slot to swap (onto an empty slot sends it to the back). Auto-fill brute-forces the best 4 of the top 14 heroes by power including bond bonuses. Three presets are stored in localStorage (`emberfall:squad-presets:<accountId>`), not in the save.
- The roster is windowed: only items near the viewport exist in the DOM (about 12-18 of 120), moved by an rAF scroll handler; thumbnails are preloaded ahead of the scroll.
- Grids use `heroCardHTML(def, { lite: true })`: flat CSS border, text stars, no SVG frame/filter/animation, `contain: layout paint style`. The full card (rarity SVG frame, shine) is kept for the detail view and summon reveal.
- Card art is `public/art/thumbs/{sm,lg}/{heroes,enemies}/<id>.webp` (128x180 / 256x358), cropped from the painted sprites by `scripts/make-thumbs.py` (`uv run --with pillow scripts/make-thumbs.py`). Re-run it after adding sprites. The old SVG portraits are still used only in the battle turn strip fallback and the art preview.
