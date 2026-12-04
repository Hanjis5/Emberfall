# Store pack check (2026-12-04)

**Update 2026-12-04, approved by owner:** gold packs raised (prices unchanged, SKU ids unchanged for Play Console): Purse 20,000 -> 50,000; Strongbox 120,000 -> 350,000; Vault 700,000 -> 2,000,000. Strongbox and Vault now give about 8% and 7% more gold per dollar than converting from the same-priced gem pack; the Purse beats converting from the $0.99 gem pack by about 29% (and is about 3% under the $4.99 gem pack). No change to gem packs, passes or free income.

Reproduce: `node scripts/run-ts.mjs scripts/store-check.ts` (reads `src/services/catalog.ts` and `src/engine/summon.ts` live).

Economy it is checked against: premium pull 300 gems; Ultra 2%, soft pity from pull 60, hard pity 80 (the Ultra change); Featured Ultra banner uses the same odds and cost with a 50/50 + guarantee; Boss Rush, events and Cinders pay no buyable currency (Cinders cannot be bought). Free income for a regular player is about 5,800 gems per 28 days (about 207 a day, `docs/ECONOMY-7DAY.md`). Gold is valued at the best gem-to-gold conversion (240 gold per gem, `convert_1000`); energy at the small refill (20 gems per 30 energy).

- Expected premium pulls per Ultra from zero pity: **36.4** (exact, from `ultraRate`), so about 10,900 gems. Featured hero on average: 54.6 pulls (16,400 gems).
- At the best regular pack rate (Hoard, 156 gems/$): **$70 per expected Ultra**, $105 per featured hero on average, **$154 to hard pity from zero**, $308 for the featured worst case (160 pulls).

| SKU | Price | Gems | Gems first buy | Gems/$ | Gems/$ first buy | Gem-equivalent/$ (all contents) | Premium pulls (equiv.) | Note |
|---|---|---|---|---|---|---|---|---|
| diamonds_80 | $0.99 | 80 | 160 | 81 | 162 | 81 | 0.3 |  |
| diamonds_500 | $4.99 | 540 | 1040 | 108 | 208 | 108 | 1.8 |  |
| diamonds_1200 | $9.99 | 1350 | 2550 | 135 | 255 | 135 | 4.5 |  |
| diamonds_2500 | $19.99 | 2900 | 5400 | 145 | 270 | 145 | 9.7 |  |
| diamonds_6500 | $49.99 | 7800 | 14300 | 156 | 286 | 156 | 26.0 |  |
| gold_20k | $1.99 | 0 |  | 0 |  | 105 | 0.7 | 25,126 gold/$ (50,000 gold) |
| gold_120k | $9.99 | 0 |  | 0 |  | 146 | 4.9 | 35,035 gold/$ (350,000 gold) |
| gold_700k | $49.99 | 0 |  | 0 |  | 167 | 27.8 | 40,008 gold/$ (2,000,000 gold) |
| ember_pass | $4.99 | 500 |  | 100 |  | 832 | 13.8 | 2,900 gems (581/$) + 300k gold if claimed all 30 days |
| energy_pass | $4.99 | 0 |  | 0 |  | 434 | 7.2 | 900 gems + 1,900 energy if claimed all 30 days |
| starter_bundle | $4.99 | 300 |  | 60 |  | 419 | 7.0 | + Rare hero, 10 standard scrolls (not counted) |

## Out of line

1. **Gold packs (all three).** They are worth 42-58 gem-equivalents per dollar, while gem packs are 81-156. Buying gems and converting them gives far more gold: the $0.99 gem pack converts to about 19,400 gold/$ and the Hoard to about 37,400 gold/$, versus 10,050-14,003 gold/$ from the gold packs (2-3.7x worse). Since gold is the economy's choke point this is the one pack line a player who does the math will skip, and it reads as a trap. Options for the owner: raise the gold amounts about 2.5-3x, or drop the gold packs and let gems -> gold conversion carry it.

## Worth a look, not out of line

- **Ultra cost.** After the 5% -> 2% change an expected Ultra costs about $70 and a guaranteed one about $154 from zero pity at the best rate. Gem packs are a top-up to a free player's pity, not a shortcut. Fine if intended; it is the number to watch if pack sales are weak.
- **Ember Pass** is 581 gems/$ in gems alone (3.7x the Hoard), the strongest offer, as monthly passes usually are. It adds about 50% to a regular player's gem income. Already covered by the existing test that passes stay under 5x their price.
- **First-purchase double** makes each pack's first buy 162-286 gems/$, so the $0.99 first buy beats the Hoard's regular rate. Intended as an entry hook.
- The ladder from $0.99 (81/$) to $49.99 (156/$) is a 1.9x spread, on the steep side but conventional.
- The Starter Pack (419 gem-equivalent/$ before the Rare hero) remains good value and is one-time.
