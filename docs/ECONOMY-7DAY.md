# Economy sim: after rebalance (regular free player, 14 days)

Reproduce: `npx vite-node tests/econ-cli.ts 14 6`. Mock billing only. The sim now includes gear, bonds, Hard/Nightmare, gear dungeons, Elite stages and the daily boss.

| Day | Gems earned | Gems held | Summons | Stages | Ch | Squad power | Heroes | Hard battles | Dungeon battles | Elite battles | Boss tier |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 721 | 721 | 18 | 16 | 2 | 3806 | 21 | 11 | 1 | 10 | 0 |
| 2 | 146 | 667 | 5 | 17 | 2 | 4244 | 24 | 36 | 3 | 22 | 0 |
| 3 | 142 | 709 | 2 | 20 | 2 | 4906 | 25 | 58 | 6 | 32 | 0 |
| 4 | 189 | 698 | 2 | 24 | 3 | 5544 | 27 | 76 | 11 | 41 | 0 |
| 5 | 173 | 771 | 2 | 27 | 3 | 6095 | 28 | 91 | 18 | 48 | 2 |
| 6 | 212 | 683 | 3 | 30 | 3 | 6844 | 30 | 106 | 26 | 56 | 3 |
| 7 | 230 | 663 | 6 | 33 | 4 | 7501 | 33 | 122 | 34 | 64 | 2 |
| 14 | 155 | 666 | 3 | 42 | 5 | 10726 | 43 | 224 | 83 | 115 | 5 |

(Battle counts are cumulative. Stages counts normal stages only.)

## Targets vs result (week 1, 4-6 seeds)

| Profile | Gems earned | Summons | Gems held d7 | Ch2 cleared | Ch4 reached |
|---|---|---|---|---|---|
| Casual | 1,589 | 31 | 688 | day 4.7 | after d14 |
| **Regular** | **1,813** | **38** | **663** | day 3.3 | day 12.8 |
| Dedicated | 2,001 | 43 | 701 | day 2.2 | day 7.5 |

Targets were 1,500-2,000 gems, 25-35 summons, 300-800 held, Ch2 in week 1, about Ch4 by day 14. Gems and gems held are in range; summons run about 3 over target (38). Chapter 4 timing moves 10 to 13 days between runs, so treat it as noisy. Before the rebalance: about 6,000 gems and 150 summons a week.

## Findings

- Gold is the bottleneck (hero levels, gear enhancing, gold summons). Gems are not.
- Day 1 is generous (free Rare plus about 18 summons). After that income is about 150-230 gems a day.
- Dedicated players run slightly past the summon target (44). Acceptable, they play the most.

## Shop decisions

- Ember Pass daily 80 gems, Energy Pass daily 30 gems, so both stay worth buying next to about 150-230 free gems a day.
- Gem packs and Starter Pack prices unchanged; a free player ends the week holding 600-800 gems, so a refill or pack is tempting but not forced.

## Caveats

- Players are modelled on fixed time slots.
- Elite stages added: each pays about 3,000-12,000 gold, a few gems and a gear piece on first clear. Adding them lifted regular summons from 35 to about 38 and pulled Chapter 2 about a day earlier, so I cut Elite repeat gold to 25%, set the Chapter 1-2 Elite drops to 10 gems, no scroll and Uncommon gear, and raised Elite recommended power to 1.3x the boss.
- The sim still auto-resolves the daily boss (the game now has a live fight). Sim damage matches the auto-resolver.

## Ultra Rare rate change (premium 5% -> 2%, soft pity 35 -> 60, hard pity 50 -> 80)

Constants live in `src/engine/summon.ts` (SUMMON_RATES, PITY). The 3% removed from Ultra went to Common (40% -> 43%), so Rare stays 20% and the one-Rare-per-10 guarantee is unchanged. The summon screen and the Drop rates modal read these constants, so the shown rates update automatically (Premium: 43 / 35 / 20 / 2, Rare+ within 10, Ultra guaranteed within 80, rising from pull 60).

Reproduce: `npx vite-node tests/econ-ultras.ts 16` (week-one premium ultras by profile) and `npx vite-node tests/econ-cli.ts 7 8`.

| Measure | Before | After |
|---|---|---|
| Ultras per 120 premium pulls (4,000 runs) | 6.74 | 2.95 |
| Week-one ultras, casual / regular / dedicated (16 seeds) | 0.75 / 0.92 / 0.92 (12 seeds) | 0.19 / 0.50 / 0.44 |
| Average pulls per Ultra | about 17.8 | about 40.7 |
| Gems per Ultra (300 gems per pull) | about 5,300 | about 12,200 |
| Week-1 gems earned / summons (regular) | 1,832 / 38 | 1,833 / 38 |
| Gems held day 7 (regular) | 670 | 670 |

Free income is unchanged (the sim spends the same gems on the same number of pulls), so only the Ultra yield moved. A regular free player makes about 36 premium pulls a week, so hard pity (80) arrives around day 15.

### Shop check (prices unchanged)

| Pack | Gems per $ | Pulls | Ultras (expected) |
|---|---|---|---|
| Handful $0.99 (80, first buy x2 base) | 81 (162 first) | 0.5 | 0.01 |
| Pouch $4.99 (500 + 40) | 108 | 1.8 | 0.04 |
| Satchel $9.99 (1,200 + 150) | 135 | 4.5 | 0.11 |
| Chest $19.99 (2,500 + 400) | 145 | 9.7 | 0.24 |
| Hoard $49.99 (6,500 + 1,300) | 156 | 26 | 0.64 |
| Starter Pack $4.99 (300 gems + 5 premium scrolls + Rare hero + 50k gold + 120 energy + 10 gold scrolls) | n/a | about 6 | about 0.15 |

Findings: per-gem value is unchanged, but an Ultra now costs about 2.3x more, roughly $78 at the best pack rate and about $154 to reach hard pity from zero. The Starter Pack still holds up because its value is mostly the guaranteed Rare, 5 scrolls, gold and energy, not Ultra odds. Gem packs are now clearly a top-up for the free player's pity progress, not a shortcut to an Ultra. No price or content change was made; revisit if pack sales matter and Ultra cost reads as too steep.

## Daily boss leaderboard rank rewards (Phase 1)

Paid the next UTC day, by percent rank among everyone who posted a score that day, as inbox mail claimed through `EconomyService.claimMail` (the client refuses any `lb:` mail whose reward is not one of these six).

| Rank | Gems | Gold | Gear Dust |
|---|---|---|---|
| Top 1% | 60 | 12,000 | 20 |
| Top 5% | 40 | 9,000 | 14 |
| Top 10% | 30 | 7,000 | 10 |
| Top 25% | 20 | 5,000 | 6 |
| Top 50% | 12 | 3,500 | 4 |
| Everyone else who posted | 5 | 2,000 | 2 |

Week-1 effect (`npx vite-node tests/econ-lb.ts 5`; the boss opens about day 4, so 3 to 4 payouts land in week 1):

| Profile | Off | Median (50%) | Top 10% | Top 1% | Bottom |
|---|---|---|---|---|---|
| casual | 1,597 gems | +2.2% (+19) | +5.4% | +8.1% | +0.5% |
| regular | 1,797 | +2.3% (+38) | +8.5% | +14.1% | +2.4% |
| dedicated | 1,986 | +3.7% (+55) | +8.6% | +15.6% | +2.6% |

A median player gains about 0.2 summons in week 1, so the week-1 summon targets do not move. Only a top-1% finisher gains meaningfully (about +1 summon), and the field is ranked, so only a few players can hold that spot each day. The 7-day economy test still passes with the leaderboard on in the sim (default: median).

## Arena rewards (approved by the owner, ON locally)

Unlock: clear stage 3-5. A regular player gets there about day 5 (dedicated about day 3, casual about day 7), once the squad has levels and gear, so Arena opens after the first two chapters and not on day one.

Weekly tier by final rating (rating starts at 1000; Monday 00:00 UTC resets halfway to 1000; only players with at least one attack that week are paid). Paid as mail through the ledger, on top of the existing boss ranking mail:

| Tier | Rating | Gems | Gold | Gear Dust |
|---|---|---|---|---|
| Bronze | 0-1099 | 20 | 8,000 | 6 |
| Silver | 1100-1299 | 35 | 12,000 | 10 |
| Gold | 1300-1499 | 60 | 18,000 | 16 |
| Platinum | 1500-1699 | 100 | 26,000 | 24 |
| Ember | 1700+ | 150 | 36,000 | 36 |

Daily win gold (gold only, no gems): 1,500 per win against a player, 500 per win against a bot, paid the next day. Rating gain from a bot win is half of a normal win; a bot loss costs the full amount; bots never change rating.

Week-one effect (`npx vite-node tests/econ-arena.ts 4 14`; the simulated player attacks 5 times a day, always the weakest bot offered, which is the optimistic case):

| Profile | Unlocks | Arena gems in 14 days | Extra gems, days 1-7 | Extra gems, days 1-14 |
|---|---|---|---|---|
| casual | day 7 | 10 | 0.0% | +0.2% |
| regular | day 5 | 20 | 0.0% | -0.1% (noise) |
| dedicated | day 3 | 35 | -0.2% (noise) | +2.0% |

A player gets at most one weekly payout inside week one, and only if a Monday falls inside it. The worst case is therefore the tier reward as a share of week-one gems (about 1,850 for a regular player): Bronze 20 = 1.1%, Silver 35 = 1.9%, Gold 60 = 3.2%, Platinum 100 = 5.4%, Ember 150 = 8.1%. The median player finishes Bronze or Silver, so the median effect stays under about 2%, inside the 3% target. Reaching Gold or better in week one takes a squad well above the median, and Ember only a long-lived strong one. Summon counts do not move beyond simulation noise.

## Live events, batch 1 (proposed amounts, rewards OFF)

| Event | Proposed amounts |
|---|---|
| Login calendar (28 days) | Normal days 1,000-2,000 gold (800 + 200 x day-in-week); days 3 and 5 of each week add 3-4 Gear Dust and a wheel token; day 6 adds 30 energy. Day 7: 6,000 gold, 15 gems, 10 dust, 1 token. Day 14: 10,000 gold, 40 gems, 15 dust, 2 tokens. Day 21: 14,000 gold, 55 gems, 20 dust, 2 tokens. Day 28: 20,000 gold, 100 gems, 30 dust, 1 Premium Scroll, 3 tokens |
| Weekend double | Gold and Gear Dust from story stages x2 on Saturday and Sunday UTC. No gem or summon change |
| Ember Wheel (tokens only) | 4,000 gold 31.2%, 8,000 gold 15%, 10 dust 18%, 25 dust 9%, 10 shards 12%, Standard Scroll 8%, 30 energy 4%, 10 gems 2.2%, 30 gems 0.6%. Expected 0.4 gems per spin |
| Wandering Merchant | 4 of 8 items at 60% of base price, gold or dust only (scroll, shards, dust pack, energy, rare/uncommon gear, hero XP). Tue/Fri/Sun 16:00-20:00 UTC |
| Lantern Chest | 1,000-3,000 gold, 3-6 Gear Dust, 3% chance of 3 gems; every 4 hours, 2 stored |

Week-one gem effect (`npx vite-node tests/econ-events.ts 20 7`, 20 seeds, all events combined; weekend double and merchant add no gems):

| Profile | Base gems days 1-7 | Extra | Of which calendar / wheel / lantern |
|---|---|---|---|
| casual | 1,637 | +5.8% | 15 / 11 / 1 gems |
| regular (median) | 1,822 | +4.1% | 15 / 15 / 3 gems |
| dedicated | 2,036 | +2.6% | 15 / 5 / 4 gems |

The median player is under the 5% target. The casual profile lands slightly above it because the wheel tokens come from daily quests and the 15-gem day 7 is a bigger share of a smaller base. The sim noise is about +/-1.5 points.

## Events batch 2, part 1: Cinders and the Cinder Shop (APPROVED 2026-12-04 with Standard Scroll limit 1/week; `EVENT_SHOP_REWARDS = "1"`)

Cinders are an event-only currency. They are earned only from event claims, cannot be bought, and cannot be converted from gems. They are spent only in the Cinder Shop. Nothing below is paid until the owner approves it and sets `EVENT_SHOP_REWARDS = "1"` (it also needs `EVENT_REWARDS = "1"`).

### Cinder sources (PROPOSED)

| Source | Cinders |
|---|---|
| Login calendar claim | 10 per claim (1 a day) |
| Lantern Chest | 3 per chest opened |
| Ember Wheel | 2 per spin (spins still need a token) |
| Weekend double: story stage clear | 2 per clear, at most 20 per UTC day (Sat and Sun) |

Week-one Cinders earned (sim, 20 seeds): casual about 154, regular about 213, dedicated about 230.

### Cinder Shop (PROPOSED)

Rotation: one server-scheduled row per week in the `events` table (`cshop:<week>`, Monday 00:00 to Monday 00:00 UTC, config `{ rotation: <week> }`). Each rotation shows 4 of the 6 regular items (picked by the rotation id, the same for everyone) plus one featured item that alternates: gems on even rotations, a Premium Scroll on odd ones. Limits are per rotation and reset with the next one.

| Item | Price (Cinders) | Limit per rotation |
|---|---|---|
| 8,000 gold | 10 | 5 |
| 25,000 gold | 30 | 2 |
| 20 Gear Dust | 20 | 3 |
| 10 Echo Shards | 25 | 3 |
| 40 Energy | 20 | 2 |
| Standard Scroll | 40 | 1 |
| Featured, even rotations: 20 Gems | 90 | 1 |
| Featured, odd rotations: Premium Scroll | 200 | 1 |

At most 20 gems or 1 Premium Scroll per week can come from the shop.

### Week-one effect (`npx vite-node tests/econ-combined.ts 20`)

"Off" = no boss ranking, Arena or events. "All on" = boss ranking (median) + Arena + events batch 1. "+ shop" adds Cinders and the shop; the simulated player saves for the featured item first, then buys scroll, shards, gold, dust, energy.

| Profile | Gems off | All on | All on + shop (gems week) | All on + shop (Premium week) | Shop-only gems | Summons off / all on / + shop (gems wk) / + shop (Premium wk) |
|---|---|---|---|---|---|---|
| casual | 1,624 | +6.6% | +7.4% | +6.6% | +20 gems (+0.7 pts) | 30.1 / 33.4 / 33.9 / 33.4 |
| **regular** | **1,786** | **+6.2%** | **+7.5%** | **+6.6%** | **+20 gems (+1.3 pts)** | **35.0 / 38.5 / 40.2 / 39.1** |
| dedicated | 1,976 | +6.1% | +6.7% | +6.2% | +20 gems (+0.5 pts) | 42.0 / 46.3 / 46.0 / 47.3 |

The regular (median) player stays under the +8% week-one target in the worst case (a gems rotation). The shop adds about 1-2 summons a week for a regular player (Standard Scrolls, plus gold that turns into gold summons, or the Premium Scroll). In a Premium week the casual player in the sim is still saving for the 200-Cinder scroll at day 7 and buys nothing. Points vs "all on" differ slightly from 20/1,786 because extra gems shift later pulls; sim noise is about +/-1.5 points.

## Events batch 2, part 2: Featured Ultra banner (APPROVED 2026-12-04, `FEATURED_BANNER = "1"`, pulls ON)

A limited-time rate-up banner. It is a **gem sink, never a gem source**: it pays no gems, scrolls or Cinders, and it costs exactly what the premium banner costs. Nothing below is live until the owner approves it and sets `FEATURED_BANNER = "1"` (it also needs `EVENT_REWARDS = "1"`). While `"0"` the banner is shown on the Summon screen (online builds) with its hero and countdown, but every pull is refused (`banner_off`).

### Rules (approved rates unchanged)

| | Premium banner | Featured banner |
|---|---|---|
| Rarity split | Common 43%, Uncommon 35%, Rare 20%, Ultra Rare 2% | identical |
| Ultra pity | soft from pull 60, hard at 80 | identical |
| Rare+ | every 10-pull guarantees Rare or better; Rare+ pity 10 | identical |
| Cost | 300 gems or 1 Premium Scroll a pull | identical |
| Which Ultra | uniform over the 10 Ultras | 50% the featured hero; if not (lost 50/50), the next Ultra on the featured banner is guaranteed to be the featured hero |

**Pity decision (recommended, built):** the featured banner has its own pity counters (Ultra pity, Rare+ pity, and the guarantee flag), separate from the premium banner's. Premium pulls never move them and featured pulls never move the premium ones. They **carry over** from one featured window to the next (industry standard: a player who lost a 50/50 or built pity late in a window keeps it). Sharing pity between the two banners was rejected because it would let a player build pity on the premium banner and spend it on the featured one, which changes the effective featured rate; resetting at each window was rejected as player-hostile.

### Schedule (PROPOSED)

One featured Ultra per 14-day window, Monday 00:00 UTC to Monday 00:00 UTC two weeks later (server rows `fban:<window>`, config `{ window, hero }`). The hero walks through all 10 Ultras in turn (a 140-day cycle), strikers and mystics first; the owner can change any window's `hero` index or disable it in D1.

| Window | Dates (UTC) | Featured |
|---|---|---|
| fban:1486 | Mon 2026-12-14 to Mon 2026-12-28 | Ignatia Ashcrown (ember striker) |
| fban:1487 | 2026-12-28 to 2027-01-11 | Nerith, Drowned Moon-Singer (tide mystic) |
| fban:1488 | 2027-01-11 to 2027-01-25 | Veyra Moonhowl (gale striker) |
| fban:1489 | 2027-01-25 to 2027-02-08 | Seneschal Ormund Nil (umbra mystic) |
| fban:1490 | 2027-02-08 to 2027-02-22 | Aurelian, the Unsetting Sun-Knight (radiant striker) |
| then | every 14 days | Perpetua Cindermother, Captain Aldous Lanternkeel, Grandmother Yggra, Duchess Mirelle Vesperine, Abbot Percival Whiskerby, then repeat |

The window running now (fban:1485, 2026-11-30 to 2026-12-14) is generated too and features Abbot Percival Whiskerby (the last slot of the cycle); it only matters if the switch goes on before 2026-12-14.

### Cost of the featured hero

- Expected pulls per Ultra with soft pity: **36.4** (exact, from `ultraRate`). Expected Ultras per featured hero from zero: 1.5, so about **55 pulls = about 16,400 gems** on average.
- **Worst case from zero pity: 160 pulls** (Ultra at hard pity 80, lost 50/50, next Ultra at hard pity 80 is guaranteed) = **48,000 gems** (or 160 Premium Scrolls). For a regular free player (about 5,800 gems in 28 days) that is roughly 7-8 months of gem income.

### Effect (`npx vite-node tests/econ-featured.ts 20 28 <profile>`, 20 seeds)

Both runs use the live reward set (boss ranking median + Arena + events + Cinder Shop). "Featured" sends every premium pull after the tutorial pull to the featured banner. Ultras = all Ultra Rares from premium-rarity pulls; featured = the featured hero from the featured banner; gems spent = gems paid for summons; gems earned = all gem income.

| Profile | Banner | Ultras d7 | Featured d7 | Gems spent d7 | Gems earned d7 | Ultras d28 | Featured d28 | Gems spent d28 | Gems earned d28 |
|---|---|---|---|---|---|---|---|---|---|
| casual | premium only | 0.30 | - | 1,500 | 1,745 | 0.80 | - | 5,265 | 5,546 |
| casual | featured | 0.30 | 0.20 | 1,500 | 1,741 | 1.05 | 0.75 | 5,250 | 5,535 |
| **regular** | **premium only** | **0.60** | **-** | **1,815** | **1,921** | **1.05** | **-** | **5,715** | **5,785** |
| **regular** | **featured** | **0.75** | **0.55** | **1,860** | **1,941** | **1.15** | **0.80** | **5,730** | **5,792** |
| dedicated | premium only | 0.65 | - | 2,100 | 2,107 | 0.90 | - | 6,105 | 6,094 |
| dedicated | featured | 0.65 | 0.45 | 2,100 | 2,107 | 0.90 | 0.65 | 6,105 | 6,112 |

- **Gem income does not change**: the banner pays nothing, and the code has no gem grant on this path. The sim's gems-earned differences (-0.2% to +1.0%) are noise from different heroes changing progress, not a source.
- **Total Ultras do not change** beyond noise (20 seeds give only about 15-25 Ultras per cell; the per-pull rate is the same function, tested to match 43/35/20/2 and pity 60/80). What changes is *which* Ultra: in the long run about 2/3 of featured-banner Ultras are the featured hero.
- Gems spent are the same: players spend what they earn; the banner only redirects it.

## Events batch 2, part 3: Boss Rush (APPROVED 2026-12-04, `BOSS_RUSH_REWARDS = "1"`, rewards ON)

A limited weekend event. Nothing below is paid until the owner approves it and sets `BOSS_RUSH_REWARDS = "1"` (it also needs `EVENT_REWARDS = "1"`). While `"0"` the event is shown, playable and ranked (online builds), but milestone claims are refused (`rewards_off`) and closed windows send no placement mail. A window that closes while the switch is off is never paid later.

### Rules (PROPOSED)

- **Schedule:** Friday 00:00 UTC to Monday 00:00 UTC, every other weekend (even Arena weeks; server rows `bossrush:<week>`, config `{ week, attempts }`). First window: **Fri 2026-12-18 00:00 UTC to Mon 2026-12-21 00:00 UTC** (`bossrush:2972`), then 2027-01-01, 2027-01-15, ... The owner can disable any row in D1. No new run can start in a window's last 30 minutes, so every run finishes inside its window.
- **Unlock:** with the Trials (Chapter 2's boss down), checked against the server's own record.
- **Ladder:** 7 stages, the 7 chapter bosses in order, each alone with a stage level and an HP multiplier: Old Marrow (Lv 12, HP x3.0, ATK x0.8), Admiral Brackish Veil (16, x3.2, x0.85), Grandmother Bramblethorn (20, x3.4, x0.9), the Duchess of Absent Faces (25, x3.6, x0.95), High Luminant Aurelian Vael (30, x3.8, x1.0), the Hollow Regent (36, x4.0, x1.05), Pip Hollowbell (43, x4.2, x1.1).
- **One squad, no resets:** the run is ONE auto-resolved battle in which each boss is a wave, so HP, fallen heroes, cooldowns and buffs/debuffs carry from stage to stage; nothing heals between stages. 400 unit turns for the whole ladder.
- **Score:** stages cleared x 1,000 + speed bonus (0-999) = (15 x stages cleared - unit turns used to clear them) x 10. A stage always outweighs speed.
- **Attempts:** 3 free attempts per UTC day; an abandoned run still uses its attempt. No paid refills, no gem purchase of attempts, no energy cost.
- **Verification:** `POST /v1/bossrush/start` locks the squad from the server's ledger state and a random single-use seed (30 minutes); `POST /v1/bossrush/finish {seed}` replays it with the shared engine. Nothing the client reports is scored.

### Milestone rewards (once per window, ledgered `bossrush_claim`)

| Stages cleared (best run of the window) | Reward | Cinders (only with `EVENT_SHOP_REWARDS = "1"`) |
|---|---|---|
| 1 | 4,000 gold, 6 Gear Dust | 5 |
| 2 | 6,000 gold, 6 Echo Shards | 5 |
| 3 | 10 Gear Dust, 8 Echo Shards | 10 |
| 4 | 10,000 gold, **5 gems** | 10 |
| 5 | 15 Gear Dust, **10 gems** | 15 |
| 6 | 15,000 gold, 15 Echo Shards | 15 |
| 7 | 25 Gear Dust, **15 gems** | 20 |
| **All 7** | 35,000 gold, 56 Gear Dust, 29 Echo Shards, **30 gems** | 80 |

The first gems sit at stage 4 on purpose: the median player clears 3 stages in week one, so Boss Rush adds almost no week-one gems for casual and regular players.

### Window placement rewards (mail when the window closes, claimed through `mail_claim`; no gems)

| Rank (percent of everyone with a run) | Gold | Gear Dust | Echo Shards |
|---|---|---|---|
| Top 1% | 20,000 | 25 | 20 |
| Top 10% | 14,000 | 18 | 14 |
| Top 25% | 10,000 | 12 | 10 |
| Top 50% | 7,000 | 8 | 6 |
| Everyone else with a run | 4,000 | 4 | 0 |

The client refuses any `brush:` mail whose reward is not one of these five.

### Effect (`npx vite-node tests/econ-bossrush.ts 20 28 <profile>`, 20 seeds; dedicated as two runs of 10 seeds, averaged)

"Off" = no boss ranking, Arena or events (the pre-events baseline of the ~8% target). "Current" = the live set: boss ranking (median) + Arena + events batch 1 + Cinders/Cinder Shop with a gems rotation in week one (the gem worst case). "+ Rush" adds Boss Rush with a window in week one (days 5-7) and every other week after, 3 runs a day where the profile has sessions, every reached milestone claimed, median placement.

| Profile | Gems d7 off / current / + Rush | Current vs off d7 | + Rush vs off d7 | Rush vs current d7 | Gems d28 off / current / + Rush | + Rush vs current d28 | Summons d7 off / current / + Rush | Summons d28 off / current / + Rush | Rush gems in 28 days | Best stages (window 1 / window 2) |
|---|---|---|---|---|---|---|---|---|---|---|
| casual | 1,624 / 1,745 / 1,753 | +7.4% | +7.9% | +0.4% | 4,785 / 5,546 / 5,540 | -0.1% (noise) | 30.1 / 33.9 / 34.3 | 71.9 / 84.4 / 84.9 | 7 | 2-3 / 4-5 |
| **regular** | **1,786 / 1,921 / 1,929** | **+7.5%** | **+8.0%** | **+0.4%** | **5,031 / 5,785 / 5,809** | **+0.4%** | **35.0 / 40.2 / 39.6** | **80.3 / 95.0 / 97.0** | **10** | **3 / 4-6** |
| dedicated | 1,976 / 2,107 / 2,128 | +6.6% | +7.7% | +1.0% | 5,331 / 6,094 / 6,163 | +1.1% | 42.0 / 46.0 / 46.7 | 89.6 / 106.6 / 108.8 | 22 | 4 / 5-7 |

- Boss Rush adds well under the 2-3% week-one ceiling for every profile (+0.4% casual and regular, +1.0% dedicated), and total week-one gem income stays at or under the ~8% target (regular +8.0%, casual +7.9%, dedicated +7.7%).
- Most of what it pays is gold, Gear Dust, Echo Shards and Cinders. Over 28 days it adds 7-22 gems (about 0.1-1.1%) and about 0.5-2 summons, mostly from gold and shards turning into upgrades; summons in week one move within sim noise (about +/-1).
- Sim noise is about +/-1.5 points; the d7 differences of a few gems come partly from different progress, not only from milestone gems.
