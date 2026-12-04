# Emberfall Chronicles — Design Bible

Original mobile hero-collector RPG (turn-based, squad of 4). Genre-familiar, but our own world, characters, art and rules. Never copy names, characters, art or lore from any existing game.

## Tech
TypeScript + Vite, **no UI framework** (DOM + CSS + inline SVG). Wrapped for Android with Capacitor. Runs fully local now; every service sits behind an interface so an online backend can replace the local one later. Strict TS. Shared types: `src/core/types.ts` (do not edit; ask lead).

## Premise
The sun was never a star — it was **the Last Ember**, a living flame that fell and shattered into five **Cinders**. The world sank into permanent Dusk. You are a **Lantern-Bearer**: one of the few who can hear the **echoes** of fallen champions and bind them to your lantern. Each of five factions guards a Cinder, and each believes it alone should relight the sun. The **Hollow Regent** — a king who forgot his own name — wants the Ember to stay dead, because the light shows him what he lost. Over six chapters you unite (or outwit) the factions, retrieve the Cinders, and decide what relighting the sun truly costs. Tone: warm, wry, melancholy-hopeful; funny side characters, real stakes. Meta-twist: **Echo Bonds** — heroes who share lore ties unlock bond dialogue and small squad bonuses.

## Factions (24 heroes each = 120 total)
| id | Name | Theme | Palette (primary/secondary/accent) | Leaning elements |
|---|---|---|---|---|
| cinder_throne | The Cinder Throne | Soot-crowned empire of smiths and pyromancers; pride, order | #b8321f / #2a1210 / #ffb347 | ember, umbra |
| tidebound | The Tidebound | Drowned-city sailors, salt witches, lantern-fish knights | #1e7fa8 / #0d2b3a / #7fe3d4 | tide, gale |
| wildroot | The Wildroot Circle | Living forest, beast-kin, mushroom sages, thornwardens | #3f9a4a / #1b2e1a / #d6e86a | verdant, gale |
| hollow_court | The Hollow Court | Courtiers of the Regent: masks, ghosts, clockwork, thieves | #6b4bb0 / #1a1228 / #e86ad0 | umbra, tide |
| dawn_order | The Dawn Order | Fading monastic knights who keep a false dawn alive | #e0b84a / #3a2f14 / #fff3c4 | radiant, ember |

Rarity per faction (24): 10 common, 7 uncommon, 5 rare, 2 ultra_rare → game total 50 / 35 / 25 / 10.
Roles: warden (tank), striker (melee dps), mystic (magic dps/control), ranger (ranged dps), support (heal/buff). Each faction covers all roles.

## Art direction ("Ember & Ink")
Dusk-teal and charcoal world lit by warm ember-orange. Hand-inked look: thick dark outlines, flat gradients, glow on rare+. Panels are "lantern glass": dark translucent navy, thin gold-ember borders, subtle noise. Fonts: system serif display for titles (Georgia fallback), system sans for body. All art is procedural SVG generated in code (`src/art`), seeded per hero so every portrait is distinct; rarity frames escalate: common=iron, uncommon=bronze-green, rare=sapphire glow, ultra_rare=animated prismatic ember flame. Mobile portrait-first 9:19.5 (design at 390x844), safe-area aware.

## UI layout (familiar, with a twist)
Bottom tab bar (Camp, Heroes, Realm map/Campaign, Summon, Shop) + top currency bar (gold, diamonds, energy). **Twist: "The Hearth"** — home screen is a living campfire scene where your squad sits around the fire (portraits breathing/animated), the fire grows with your progress, tapping a hero plays a bond quip. Summon is the **Lantern Rift** (swinging lantern, echoes rising as light-wisps, rarity revealed by flame colour). Campaign is a **Dusk Map** that visibly relights region by region as chapters are cleared.

## Economy
Currencies: gold (soft), diamonds (premium). Both obtainable free (generously via quests) and purchasable in the Shop (packs; real-money purchase goes through a `PurchaseProvider` interface — local mock now, Google Play Billing later; diamonds can also buy gold). Quests/first-clears give generous rewards (a new player can afford ~10 premium summons from the story's first two chapters). Bosses drop gold, diamonds, shards, gear and sometimes a hero.

## Summon
Standard scroll and premium scroll. Rates (premium): common 43%, uncommon 35%, rare 20%, ultra_rare 2%; pity: rare guaranteed by 10 pulls, ultra_rare by 80 (soft pity from 60). 10-pull guarantees a rare+.

## Admin panel
Admin-only (role flag on the account, checked in the service layer, not just hidden in UI). Cheats: grant gold/diamonds, grant any hero, set energy, unlock chapters, instant-clear stage, set hero level/stars, reset daily quests, wipe/reset save, god-mode battle toggle, speed multiplier, export/import save JSON, view logs. A local-only build cannot be truly tamper-proof; document that the real guarantee arrives with the online backend.

## Ownership (avoid collisions — only edit your own paths)
| Role | Paths |
|---|---|
| Lead / Producer | `docs/`, `src/core/`, integration, `src/main.ts` merges |
| Hero Designers A/B/C | `src/data/heroes/<faction>.ts` (+ `index.ts` owned by lead) |
| Narrative & Quest Designer | `src/data/story/*`, `src/data/enemies.ts`, `src/data/quests.ts` |
| Art Director / Artists | `src/art/*`, `src/ui/theme.css`, `public/` |
| Gameplay Engineer | `src/engine/*`, `tests/engine*` |
| Backend/Services + Admin Engineer | `src/services/*`, `src/admin/*`, `tests/services*` |
| UI Engineer | `src/ui/**` (except theme.css), `src/main.ts` |
| QA / Release Engineer | `tests/*`, `android-notes/`, `capacitor.config.ts`, CI |

## Conventions
Pure functions in engine; RNG injectable (`rng: () => number`) so tests are deterministic. No runtime npm dependencies unless justified. Every data file exports a typed array and passes `npm run typecheck`. Keep functions small; comment only the non-obvious.
