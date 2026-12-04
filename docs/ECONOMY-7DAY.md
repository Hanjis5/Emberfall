# Free-player economy check: first 7 days

Method: `tests/econ-sim.ts` drives the real engine (energy regen and caps, free energy slots, stage rewards, quests, summon and pity, hero levels and stars) with real headless battles. 12 seeded players per pattern. The simulated player never pays, never buys energy with gems, uses Auto-fill for the squad, claims every quest, spends scrolls first, then gems on 10-pulls and gold on standard summons. Gear and bonds are not used, so power is slightly understated. Numbers are averages.

## 7-day totals

| Pattern | Energy spent | Gems earned | Summons | Stages cleared (of 60) | Chapter 1 cleared | Squad power d1 / d7 |
|---|---|---|---|---|---|---|
| Casual (1 session/day) | 2156 | 5845 | 127 | 58 | day 1 in 12/12 runs | 3139 / 5121 |
| Regular (2 sessions/day) | 2929 | 5981 | 149 | 60 | day 1 in 12/12 runs | 3575 / 5717 |
| Dedicated (4 sessions/day) | 4726 | 6029 | 159 | 60 | day 1 in 12/12 runs | 4166 / 6381 |

## Regular player, day by day

| Day | Energy spent | Gems earned | Gems held | Summons | Stages cleared | Chapter reached | Account level |
|---|---|---|---|---|---|---|---|
| 1 | 701 | 2508 | 2275 | 46 | 37 | 4 | 7 |
| 2 | 378 | 1139 | 2606 | 38 | 47 | 5 | 8 |
| 3 | 380 | 502 | 1648 | 20 | 54 | 6 | 10 |
| 4 | 365 | 685 | 2580 | 12 | 57 | 6 | 11 |
| 5 | 368 | 602 | 2344 | 14 | 59 | 7 | 12 |
| 6 | 368 | 210 | 878 | 12 | 59 | 7 | 13 |
| 7 | 369 | 335 | 1002 | 7 | 60 | 7 | 14 |

## Findings

- **Chapter 1 is free.** Every simulated player clears it in the first session (about 66 energy of the 100 they start with). No purchase is needed.
- **Energy is the real limit.** A regular player spends about 370 energy a day against a 100 cap, so they run dry at the end of every session. That is the first natural spending point: a 50-gem refill (the gems come from the campaign), or the energy packs in the shop. Nothing forces it: a free player ends the week still holding 1,000 to 2,700 gems.
- **Content runs out before the economy squeezes.** A regular player has cleared 59 of 60 stages by day 5 and the whole map by day 7; a dedicated player by day 6; even a casual one-session-a-day player reaches stage 58 by day 7. Week 2 needs more content (chapter 7+, a Hard mode, or events).

## Tuning applied after the first run

The first run showed the campaign finished in 2 to 4 days and a free player pulling 100 summons on day 1, mostly from gold. Two changes:

- Standard summon price with gold: 8,000 to 30,000, so gold is a real sink next to hero levels.
- Stage energy rises with chapter: +1 energy in chapters 3 and 4, +2 in chapters 5 and 6.

Result: the dedicated pattern finishes on day 6 instead of day 4, the regular pattern on day 7, and day-1 summons for a regular player fall from about 53 to 46. Gem income is unchanged. Combat balance is unchanged and all balance tests pass.

## Caveats

- The model plays four fixed time slots; real players are messier. It ignores gear, bonds, events and the daily login mail, so real progress is a bit faster, not slower.
- Mock billing only. Shop prices were not changed.
