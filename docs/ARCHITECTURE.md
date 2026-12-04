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
| Remote | `services/remote/api.ts` (`ApiClient`, offline queue), `services/remote/cloud.ts` (`CloudService`: online account + cloud save), `server/` Worker (local only). |
| Android | Capacitor wraps `dist/`; `capacitor.config.ts`; billing + Play Games via plugins behind `PurchaseProvider` / `ExternalAuthProvider`; localStorage store can swap to Capacitor Preferences behind `KeyValueStore`. |

## Future API contract (Bearer token; every JSON reply carries `serverTime`)
| Endpoint | Request | Response |
|---|---|---|
| `POST /v1/auth/register` | `{username,password,guestAccountId?}` | `{token,accountId,role}` |
| `POST /v1/auth/login` | `{username,password}` | `{token,accountId,role}` |
| `POST /v1/auth/google` | `{idToken,guestSave?,genesis?,tzOffsetMin?}` (+ Bearer to link) | `{token,accountId,created,linked}`; 503 `not_configured` while `GOOGLE_CLIENT_ID` is empty |
| `GET /v1/save` | - | `{save,revision}` / 404 |
| `PUT /v1/save` | `If-Match: rev\|*`, `{save}` | `{revision}` / 409 `{save,revision}` |
| `POST /v1/economy/claim` | `{txns}` | `{accepted,rejected,save}` (server replays seeds with the shared engine) |
| `POST /v1/purchases/verify` | `{sku,purchaseToken,accountId}` | `VerifiedReceipt` |
| `GET /v1/content/manifest` | `?appVersion&contentVersion&sha256` | `{version,url,sha256,minAppVersion,parts,action}`; 426 `update_required` |

Conflict policy (409): `lastWriteWins` on `lastSeen`, optional `onConflict` hook; loser is kept in the local backup ring.

## Migration checklist: local -> online
1. Owner approves cloud work; follow the go-live runbook in `server/README.md` (D1 + R2, `wrangler.toml`, `PLAY_SERVICE_ACCOUNT_JSON` secret, `schema.sql`).
2. (Done: no route answers 501.) Share `src/engine` + `src/core/rng.ts` with the Worker (workspace/build step); pin ContentPack version per txn.
3. Implement a remote `AuthService` (`/v1/auth/*`) and use it in `bootstrap.ts` when online (auth is still local today); wire `GooglePlayGamesAuthProvider`.
4. Upload art and `npm run content:build` output to R2 (`content/`, manifest last).
5. Play Billing plugin + `/v1/purchases/verify` are written and tested against mocks; switch `BILLING_MODE`/`VITE_BILLING_MODE` to `play` only after the owner approves (runbook in `server/README.md`).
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

## Energy, shop, inbox and promo codes

Everything below changes gold, gems, energy or items only through `EconomyService` (`src/services/economy.ts`), is logged as a ledger txn, and replays on the server (`replayTxn`).

- **Energy** (`engine/rewards.ts`): cap = 100 + (account level - 1), max 160. Account level comes from lifetime `energy_spent` (30 energy for level 2, then +30 more per level), so no new save field. Regen is 1 per 3 minutes only below the cap; energy above the cap (refills, mail, quests) is kept and never decays. Level-ups pay +20 energy.
- **Gem refills** (`buyEnergy`, kind `energy_refill`): full +100 costs 50, 75, 100, 150, 200, 300 gems for the 1st, 2nd... full refill of the UTC day (counter `daily:energy_refills`, cleared by the daily reset); small +30 costs 20 flat. Not enough gems: the pop-up shows the shortfall and links to the gem shop.
- **Free refills** (`claimFreeEnergy`, kind `energy_free`): +60 at noon and 18:00 on the player's local clock (the device UTC offset is sent in the txn input and clamped), one claim per window, missed windows do not stack. A rewarded-ad refill can reuse the `energy_free` txn shape later.
- **Shop** (`services/catalog.ts`): gem packs $0.99-$49.99, one-time Starter Pack ($4.99: gems, 120 energy, gold, scrolls and a Rare hero), Energy Pass ($4.99: 100 energy now, then 60 energy + 50 gems a day for 30 days), Ember Pass, daily chest (also +20 energy).
- **Billing**: `VITE_BILLING_MODE` `mock` (default) | `play` (`bootstrap.chooseBilling`). Mock: `CONFIG.testBuild` (dev server, or `VITE_TEST_BUILD=1`) uses the mock provider (no charge, local placeholder receipts that the economy refuses online); other builds use `UnavailablePurchaseProvider` (nothing can be bought). Play (native app + `VITE_ONLINE=1` + a cloud session): `GooglePlayBillingProvider` (@capgo/native-purchases 8.x, nothing acknowledged on the device, obfuscatedAccountId = sha256(cloud account id)) -> `PlayServerVerifier` -> `CloudService.verifyPurchase` (pushes pending txns, then `POST /v1/purchases/verify`); the Worker (`BILLING_MODE=play`) verifies with the Play Developer API, writes a server-originated `purchase` txn into its ledger, consumes/acknowledges, and the client adopts the server state (it never grants locally). The shop re-sends unacknowledged Play purchases on open (`recoverPurchases`).
- **Inbox** (`engine/mail.ts`, `services/mail.ts`, `ui/screens/inbox.ts`): `save.mail = { inbox, done, promoUsed }`. A `MailProvider` only fetches; `mergeMail` delivers (dedupes, skips expired); rewards are applied by `claimMail`/`claimAllMail` (kind `mail_claim`). Claimed/read mail is dropped 30 days after, expired mail 30 days after expiry; the `done` map keeps ids so nothing is re-delivered. Local source: `public/mail/mail.json` (audience `"all"` or a list of account ids) plus a generated daily login gift. Later: `RemoteMailProvider` (GET /v1/mail).
- **Promo codes** (`services/promo.ts`): `public/promo/codes.json` holds only PBKDF2-SHA256 hashes (salt `emberfall.promo.v1`, 100k iterations); `node scripts/promo-hash.mjs CODE` prints an entry. The provider checks hash, start/end dates and the total-use cap; the economy (`redeemPromo`, kind `promo_redeem`) enforces one use per account and delivers the reward as inbox mail, never straight to the account. `AttemptLimiter`: 5 invalid tries then 60 s lock, per account. Local total-use counts are simulated in storage; the server owns them later (`RemotePromoProvider`: POST /v1/promo/redeem, the app then holds no code list). A short hash of low-entropy codes can be brute-forced offline, which is why the server must take over.
- **Admin (debug builds only)**: panel section "Mail and promo codes" sends test mail and creates hashed test codes (`admin:promos` in storage, read only when `__ADMIN_BUILD__`). Release builds contain no admin code (`npm run verify:release`).
- **Test builds** show an FPS meter (fps, worst frame, janky frames); tap it to hide.

## Battle rendering performance
- Sprite rim glow and contact shadow are baked once into a canvas per sprite (src/ui/screens/battle.ts `bakeRim`) instead of a CSS filter on moving sprites. Hit and heal flashes are opacity-animated mask overlays; no `filter`, `blur` or `drop-shadow` is animated in battle.
- Effects, damage numbers and the skill banner are pooled and reused (display:none + replayed CSS animations). Particles scale with Graphics (High 1x, Medium 0.5x, Low 0.25x) and live effects are capped (10/6/4).
- Unit anchors for effects and numbers are computed from formation data and a cached stage size, so no layout reads happen mid-fight. HP bars use transform: scaleX. The turn strip clones cached nodes.
- All sprites for the squad and every wave are loaded, decoded and baked, and effect pools are warmed, before the first turn. Graphics level: src/ui/graphics.ts.

## First-time player experience, audio and economy sim
- **FTUE** (`src/engine/ftue.ts`, pure): the step (`fight` -> `summon` -> `squad` -> `quest` -> `done`) is derived from the save (`flags.ftue` plus real progress), so it survives reloads and needs no separate state. Features unlock one at a time (`isUnlocked`, lock icons and route gating in `app.ts`); Skip unlocks everything. The first summon is free and guaranteed Rare or better, and the starter squad is guaranteed.
- **Coach** (`src/ui/coach.ts`): a stateless overlay that polls the DOM every 250 ms, finds the target for the current step and draws a ring, a short bubble and a Skip button. It hides itself over modals, dialogues and the summon reveal.
- **Audio** (`src/ui/audio.ts`): fully procedural WebAudio (oscillators, filtered noise, a 16-step lookahead sequencer). Themes: camp, map, battle, boss. 13 SFX. No audio files, so no licensing issues; see `docs/AUDIO_CREDITS.md`. It starts on the first tap and pauses when the page is hidden. Music and SFX volumes are separate settings (`UiSettings.music` / `sfx`).
- **Economy sim** (`tests/econ-sim.ts`, `tests/econ-7day.test.ts`): drives the real engine functions with real headless battles over 7 simulated days, for 3 player profiles x 12 seeds, and asserts that Chapter 1 is cleared free by day 3. Results are in `docs/ECONOMY-7DAY.md`.
- **Style ids**: `injectStyles(id, css)` dedupes by id, so screens must not share an id or class prefix (quests = `efqu`, squad editor = `efq`).

## Week 2+ modes, gear and the difficulty curve

- Curve (`src/data/story/curve.ts`): `CURVE {from 10, jump 14, slope 1.3, recFrom 2650, recSlope 255}`. Hard uses stage n+14, Nightmare n+28, gear dungeons use equivalent n of [14,20,27,34,41]. Variant and dungeon stage ids contain `:` and skip first-clear metrics.
- Modes: Hard/Nightmare for all 60 stages (tabs in Campaign), gear dungeons and the daily boss trial (Trials screen). Boss damage tiers: Bronze 2k, Silver 5k, Gold 11k, Platinum 20k, Mythic 32k. The boss trial is a live battle (stage id `boss:<id>`, manual or Auto): `bossStart` spends the attempt, `bossSettle(damage)` pays the tier (clamped, needs an open attempt, ledgered and replayable). Because damage is reported by the client, online play must replay the action log server-side. Elite stages (`elite_<chapter>`) are built in `engine/modes.ts` so the economy and the sim can resolve them.
- Gear: sets with bonuses, enhance and salvage (dust). All changes go through `EconomyService.commit` and the ledger, so they stay replayable.
- Summon: standard gold summons (80,000 gold) have no pity and no Ultra Rare; premium is 300 gems per pull with the 10-pull Rare guarantee. The FTUE free Rare is a flag-based premium guarantee (`flags.ftue.rareGiven`), also granted on the Skip Tutorial path.
- Cloudflare Worker, D1 and R2 remain local code only. Nothing deployed.

## Phase 1 backend (local only: accounts, cloud save, daily boss leaderboard)

Worker code in `server/` (Cloudflare Worker + D1), run with `wrangler dev --local` only; nothing is deployed. `VITE_ONLINE=0` builds never touch it.
- **Accounts**: email + password, PBKDF2-SHA256 (100,000 iterations, the Workers maximum), random 16-byte salt per user, hash never returned or logged. Sessions are stored as SHA-256 hashes and expire after 30 days. Login is limited to 5 failures per 15 minutes per email and per IP (`login_failures`). Guest upgrade: `register` takes the device save and stores it as revision 1 under the same accountId.
- **Cloud save**: `GET/PUT /v1/save` with `If-Match`. A stale write never overwrites silently: the save with more progress (`engine/progress.ts`) stays, the other becomes a backup, and the response says which won. The last 3 replaced saves are kept (`save_backups`), restore swaps one in and backs the current save up first. Client: `services/remote/cloud.ts` mirrors the local save on stage clear, summon, boss result and app close, loads on login, and shows Saved or Offline. The local save stays the working copy, so play never waits on the network. The cloud account has its own id; the save accountId is rewritten at the boundary.
- **Daily boss leaderboard**: `POST /v1/boss/start` takes the squad and issues a random single-use seed (30 minutes, at most 3 per day), storing the squad and a snapshot of the save with it in `battle_seeds`. `POST /v1/leaderboard/boss` takes only the seed, replays that stored squad against that stored save with the shared engine (`runBossTrial`), and records the damage it computed. A fight started before UTC midnight is scored on the day it started, inside the 30-minute window. One best score per player per day, UTC reset. Offline or signed-out runs use a local seed and are never ranked. Rank rewards are mail rows generated lazily for each finished day and claimed through the economy module.
- **Shared with the app** (pure, no DOM): `engine/*`, `core/*`, `data/*`, `core/displayName.ts`, `engine/leaderboard.ts`, `engine/progress.ts`.
- **Known gaps (Phase 1, closed in Phase 2 below)**: the server used to trust the uploaded save's stats.

## Phase 2: server-authoritative economy (local only)

The server keeps its own copy of every player's economic state (`auth_state`) and the transaction ledger (`txns`). Gems, gold, scrolls, heroes, gear, progress and energy change only by replaying client transactions with the same pure engine the app uses.
- **`POST /v1/economy/claim`** takes the client's transactions in nonce order. Each must follow from the server's state: same nonce, seed from the cloud account id (`economyId`), timestamp not backwards and at most 10 minutes ahead, and it must replay to identical deltas and result (`replayTxnDetailed`). The first rejected transaction stops the batch; it is logged to `security_log`.
- **Battles are replayed.** A stage clear carries the squad, seed and a log of every player decision (`BattleOp`: skill picks, Auto on/off, each keyed by the battle's event count). The server rebuilds the squad from its own heroes and gear, replays the fight, and requires a win with the claimed stars and turns. A stage clear also needs a matching stage start (energy) ticket, and a seed backs one claim only. Boss settles carry the same proof and must reproduce the claimed damage.
- **Saves are checked, not trusted.** `PUT /v1/save` compares the protected fields (currencies, energy, heroes with equipment, gear, progress, summon pity, purchases, scroll counters, nonce) with the ledger. Equal: the player-owned fields (squad, name, tutorial flags) are validated and merged. Different: 409 `ledger_mismatch`, logged, and the response carries the server's save. An upload ahead of the ledger gets `ledger_behind` (claim first); an older one gets `remote_won`. `GET /v1/save` always shows the server's economy.
- **Equipping gear and opening the shop are now ledgered transactions** (`equip`, `shop_visit`), so the replayed quest and power state matches. Backups restore the player-owned fields only; the economy is never rolled back.
- **Mail is delivered by the server** (rank rewards from the `mail` table) and re-delivered before each replayed mail claim, so a forged reward message cannot be claimed.
- **No trusted baseline (Phase 3).** An account always starts from the fixed new-player baseline (`engine/genesis.ts`: starter heroes follow from the account id, nothing else is chosen by the client). The app keeps the complete transaction log of each local account from its first txn (`services/history.ts`, segmented, 20,000 txn cap). At registration the client sends only the genesis time, then uploads that whole history in `claim` batches; the server replays all of it, including every battle. A txn that does not replay stops the replay, and the account stays at the last valid state, which the client adopts. A save with no complete history (an older build, a gap, over the cap) starts fresh, and the server logs it (`security_log` kind `genesis`, `why: fresh_start_no_history`). Edits made to a save before registering change nothing, because the save is never read for its economy. Skipping the tutorial is a ledgered txn (`ftue_skip`), since it changes what the first summon gives.
- **Time zone.** Stored at registration (`accounts.tz_offset_min`); a free-energy claim must use it (`tz_mismatch` otherwise). It can be changed once every 7 days (registration counts), each change logged.
- **Admin replay skip is local only.** `SKIP_REPLAY_FOR_ADMIN=1` lets an owner-granted admin account skip replay for dev tooling. It is `0` by default, and the Worker answers every request with 500 `misconfigured` unless `ENVIRONMENT=local` and the request host is localhost.
- **Not supported online yet (rejected as `unsupported_online`)**: purchases, promo codes, and admin edits (so a history that contains one stops replaying there).
- Remaining softer spots, accepted: the account id is chosen on the device, so a patient cheater could try many ids offline to find a lucky early summon stream before registering; a player can retry a PvE fight locally until it goes well (the seed is theirs; PvE only); the boss trial is auto-resolved; backups restore cosmetics only; content updates need the server pack and app pack in step.
- Rank rewards are on (`LB_REWARDS = "1"`), claimed through the same economy path.

## Arena (async PvP, local only, rewards ON)

Online builds only (`services.cloud` exists only when `VITE_ONLINE=1`): with `VITE_ONLINE=0` there is no Arena button and no screen. The server decides every result; the app animates the same deterministic replay.
- **Unlock:** clear stage 3-5 (about day 5 for a regular player), checked against the server's ledger state. Opening Arena creates a default defense from the current squad.
- **Defense:** `PUT /v1/arena/defense` freezes the chosen heroes and their gear from the server's own state (`arena_defense`). That snapshot is what others fight.
- **Attacks:** `POST /v1/arena/start` (squad + opponent) locks the attacker's snapshot, the defender's frozen snapshot (or a bot), both ratings, and a single-use random seed valid 30 minutes (`arena_attacks`). `POST /v1/arena/finish {seed}` replays the locked fight with the shared engine (`arenaFight`; defenders become enemy units with their exact final stats) and applies rating. Nothing else in the request is read. An attack left unfinished is a loss when the seed expires, so you cannot look at the outcome and walk away. 5 attacks per UTC day, at most 2 against the same opponent, opponents must be on today's list.
- **Rating:** Elo, start 1000, floor 0, K 32 (a win over a bot uses K 16). A defender moves half as far as the attacker; bots never move. Tiers: Bronze, Silver 1100, Gold 1300, Platinum 1500, Ember 1700.
- **Matchmaking:** the 3 real players with a defense nearest your rating (within 400), then bots (`bot:<rating>`, built from the shared engine with level, stars and gear growing with rating, clearly marked BOT) to fill. One free refresh a UTC day.
- **Weeks:** Monday 00:00 UTC. Ratings soft-reset halfway to 1000 when a player is next touched (one reset per elapsed week). A week closes 30 minutes after Monday so late fights count. Weekly board: top 100 plus your rank.
- **Rewards (approved, `ARENA_REWARDS = "1"`):** weekly tier mail and next-day gold for wins (more for players than bots), paid as mail rows and claimed through `EconomyService.claimMail`. The client refuses any `arena:` or `arena_day:` mail whose reward is not a published one. Switching rewards on never pays past weeks or days.

## Live events, batch 1 (local only, rewards OFF)

Online builds only: with `VITE_ONLINE=0` there is no Events button, no screen and no fetch.
- **Schedule:** the D1 `events` table (id, type, start, end, config, enabled), filled lazily with INSERT OR IGNORE so the owner can edit or disable a row. Calendar, wheel and lantern are permanent; the weekend double runs Saturday 00:00 to Monday 00:00 UTC; the merchant visits Tue, Fri and Sun 16:00-20:00 UTC. `GET /v1/events` returns what is active and upcoming by SERVER time plus `now`; the client uses it only for countdowns and never decides from its own clock.
- **Claims are ledgered:** `calendar_claim`, `wheel_collect`, `wheel_spin`, `merchant_buy`, `lantern_claim` and the weekend flag on `stage_clear` are ordinary transactions replayed by the shared engine (`src/engine/events.ts`). Each carries the event instance; `verifyEvent` compares it with the DB row (window, config, enabled) and the server's `EVENT_REWARDS` switch. Claims older than the server clock minus skew are `event_stale`, so a device clock set forward or back gets nothing. Event counters (`event:*`) are in the ledger guard, so a save cannot be edited to have them.
- **Reward switch (approved, `EVENT_REWARDS = "1"`):** while off, every event claim is refused (`rewards_off`) and the screen shows the events with claim buttons disabled.

## Live events, batch 2 part 1: Cinders and the Cinder Shop (local only, approved, `EVENT_SHOP_REWARDS = "1"`)

- **Cinders** are an event-only currency kept in the `event:cinders` counter. They are paid only by event claims: calendar, Lantern Chest, wheel spin, and weekend story clears (daily cap, counters `event:cinder_stage_*`). They cannot be bought or converted from gems. All `event:*` counters are in the ledger guard, so a save cannot be edited to add Cinders or wipe a purchase count.
- **Cinder Shop:** `cinder_shop` rows in the `events` table (`cshop:<week>`, Monday 00:00 to Monday 00:00 UTC, config `{ rotation }`). The stock comes from the rotation id and is the same for everyone (4 regular items plus a featured item that alternates gems / Premium Scroll). `cinder_buy` (input `{ event, item }`) is an ordinary ledgered transaction replayed by `src/engine/events.ts`; per-item limits per rotation live in `event:cshop:<rotation>:<item>`.
- **Switch:** each event instance carries `cinders` (the server's `EVENT_SHOP_REWARDS`, only ever true together with `EVENT_REWARDS`). `verifyEvent` requires the claim's flag to equal the server's: a claim that pretends Cinders are on is `rewards_off`, and one that drops the flag while on is `event_mismatch`. While off, no Cinders are paid, every shop buy is refused (`shop_rewards_off` in the app, `rewards_off` on the server), and the Events screen shows the shop with the buy buttons disabled. `GET /v1/events` also returns `shopLive`.
- Amounts are PROPOSED in `docs/ECONOMY-7DAY.md`.

## Live events, batch 2 part 2: Featured Ultra banner (local only, APPROVED 2026-12-04, `FEATURED_BANNER = "1"`)

- **Schedule:** `featured_banner` rows in the `events` table (`fban:<window>`, 14 days from a Monday 00:00 UTC, config `{ window, hero }`, `hero` indexes `FEATURED_ROTATION` in `src/engine/events.ts`, the 10 Ultras). `GET /v1/events` lists the active window and the next one (for the countdown) and returns `bannerLive`. A `featured_banner` instance's `live` is the banner switch, not `EVENT_REWARDS`.
- **Summon screen (online builds only):** a Featured tab appears only when `services.cloud` exists and the server lists an active window. It shows the hero, the countdown, the odds, the 50/50 + guarantee rule and the featured pity. With `VITE_ONLINE=0` there is no tab and no fetch. While the switch is off the pull buttons are disabled.
- **Rules:** the premium banner's exact odds, pity and cost (`SUMMON_RATES.premium`, `PITY.premium`, `SUMMON_COST.premium`). Only the hero choice for an Ultra differs (`summonMany`'s optional `pick`): 50% the featured hero, else an off-banner Ultra and the guarantee flag is set, so the next Ultra there is the featured hero. Separate pity counters `event:feat_pity_ultra`, `event:feat_pity_rare`, `event:feat_guarantee` (in the ledger guard with every `event:*` counter) that carry over between windows; the premium pity is untouched (`totalSummons` still counts).
- **Ledgered:** `featured_summon` (input exactly `{ event, count, payWith, hero }`) is replayed by the shared engine. The server rejects: switch off or a client claiming it is on (`banner_off`), a window or config that differs from the D1 row, including a different `hero` index (`event_mismatch`), a `hero` id that is not the window's (`wrong_featured_hero`), a pull outside the window (`event_closed`), a claim sent after the server clock moved past it (`event_stale`), a device clock set forward (`clock_ahead`), and any result or delta that does not replay (`result_mismatch`).
- Amounts and schedule are PROPOSED in `docs/ECONOMY-7DAY.md`.

## Live events, batch 2 part 3: Boss Rush (local only, APPROVED 2026-12-04, `BOSS_RUSH_REWARDS = "1"`)

- **Schedule:** `boss_rush` rows in the `events` table (`bossrush:<week>`, Friday 00:00 to Monday 00:00 UTC of every even Arena week, config `{ week, attempts }`). `GET /v1/events` lists the active window and the next one and returns `bossRushLive`. A `boss_rush` instance's `live` is the Boss Rush switch (`BOSS_RUSH_REWARDS`, only ever on together with `EVENT_REWARDS`).
- **Runs (server-decided, like the daily boss ranking and Arena):** `POST /v1/bossrush/start {squad}` needs an open window (not its last 30 minutes), the Trials unlocked and an attempt left (3 per UTC day, counted in `boss_rush_runs`; an abandoned run still uses one; no refills or purchases). It freezes the squad from the server's own ledger state (`takeSnapshot`, as Arena does) and a random single-use seed valid 30 minutes. `POST /v1/bossrush/finish {seed}` reads only the seed, replays the run with the shared engine (`src/engine/bossRush.ts` `runBossRush`) and keeps the best score per player per window (`boss_rush_best`). Edited saves, edited teams and client-reported results change nothing.
- **Rules:** 7 stages (the chapter bosses in order, scaled), fought as ONE battle with each boss a wave, so HP, deaths and cooldowns carry over. Score = stages x 1,000 + a speed bonus under 1,000.
- **Milestones are ledgered:** `bossrush_claim` (input exactly `{ event, stages }`) is replayed by the shared engine (`claimBossRushMilestone`, one-time per window via `event:brush:<eventId>:<stages>`, in the ledger guard with every `event:*` counter). Before replaying, the server requires its own replayed best for that window to reach `stages` (`milestone_not_reached`), plus the usual event checks: switch off or a client claiming it is on (`rewards_off`), a window or config that differs from the D1 row (`event_mismatch`), outside the window (`event_closed`), sent after the server clock moved past it (`event_stale`), clock set forward (`clock_ahead`), any result or delta that does not replay (`result_mismatch`).
- **Placement:** when a window closes, `finalizeBossRush` (lazy, on Boss Rush and mail reads) writes one `brush:<week>:<account>` mail per player by percent rank of score, only while the switch is on and only for windows that ended after it was first seen on (never retroactive). Claimed through `mail_claim`; the client refuses a `brush:` mail that is not a published tier.
- **UI (online builds only):** an Events-screen card (countdown, link) and the `bossrush` route (window countdown, attempts left, the ladder, milestone claims, best score and rank, the window board). With `VITE_ONLINE=0` there is no Events button, so no card, screen or fetch.
- Amounts and schedule are PROPOSED in `docs/ECONOMY-7DAY.md`.

- **Calendar:** 28 days, one claim per UTC day, advances only on claim; days 7/14/21/28 are the big ones.
- **Weekend double:** Saturday and Sunday UTC, story stages only (`cNsM`); doubles gold and Gear Dust; gems, scrolls, shards and gear are never doubled.
- **Ember Wheel:** one free token per claimed daily quest (up to 3 a day) and from calendar days. A spin costs a token and nothing else (a gem payment field is rejected as invalid input). Odds are in `WHEEL_SLICES` and shown on screen. The slice is picked from the ledger's seeded rng, which the server replays.
- **Wandering Merchant:** 4 slots seeded by (economy id, visit), 60% price, gold or Gear Dust only; each slot can be bought once per visit, so reopening or re-syncing cannot reroll.
- **Lantern Chest:** every 4 hours, up to 2 stored; first visit finds it full.

## Unfinished items

- Boss trial: leaving the app mid-fight uses the attempt and pays nothing; online needs server-side damage verification.
- Gold is the economy choke point and may need tuning with real data.
- Existing saves lose "different stages" quest progress (new metric).
- Google Play Billing and the server receipt verifier are written and tested against mocks only; mock billing stays the default until the owner switches `BILLING_MODE`/`VITE_BILLING_MODE` to `play`. Refunds/voided purchases (Real-time developer notifications or the Voided Purchases API) are not handled yet.
- Online play (accounts, server-side Argon2id/scrypt hashing) not built.
- The next-fight pointer shows for anyone who has not cleared 1-2 unless they used Skip Tutorial.
- Events batch 1 rewards approved and on (`EVENT_REWARDS = "1"`), amounts in `docs/ECONOMY-7DAY.md`. Batch 2 part 1 approved and on: Cinders and the Cinder Shop (`EVENT_SHOP_REWARDS = "1"`). Batch 2 part 2 approved and on: the Featured Ultra banner (`FEATURED_BANNER = "1"`, 2026-12-04). Batch 2 part 3 approved and on: Boss Rush (`BOSS_RUSH_REWARDS = "1"`, 2026-12-04).
