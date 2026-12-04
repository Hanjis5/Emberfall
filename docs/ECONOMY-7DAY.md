# Economy sim: after rebalance (regular free player, 14 days)

Reproduce: `npx vite-node tests/econ-cli.ts 14 6`. Mock billing only. The sim now includes gear, bonds, Hard/Nightmare, gear dungeons and the daily boss.

| Day | Gems earned | Gems held | Summons | Stages | Ch | Squad power | Heroes | Hard battles | Dungeon battles | Boss tier |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 693 | 693 | 18 | 15 | 2 | 3701 | 20 | 16 | 0 | 0 |
| 2 | 160 | 603 | 5 | 18 | 2 | 4114 | 24 | 55 | 1 | 0 |
| 3 | 143 | 695 | 2 | 19 | 2 | 4990 | 26 | 87 | 7 | 0 |
| 4 | 134 | 729 | 1 | 21 | 2 | 5295 | 26 | 118 | 12 | 1 |
| 5 | 230 | 709 | 4 | 24 | 3 | 6061 | 29 | 144 | 21 | 1 |
| 6 | 172 | 681 | 2 | 27 | 3 | 6694 | 31 | 167 | 30 | 2 |
| 7 | 231 | 713 | 3 | 32 | 4 | 7224 | 33 | 187 | 42 | 2 |
| 14 | 182 | 744 | 2 | 43 | 5 | 11254 | 43 | 284 | 137 | 5 |

## Targets vs result (week 1, 4-6 seeds)

| Profile | Gems earned | Summons | Gems held d7 | Ch2 cleared | Ch4 reached |
|---|---|---|---|---|---|
| Casual | 1,681 | 34 | 781 | day 4.7 | after d14 |
| **Regular** | **1,763** | **35** | **713** | day 4.8 | day 12.2 |
| Dedicated | 2,008 | 44 | 607 | day 3 | day 6.8 |

Targets were 1,500-2,000 gems, 25-35 summons, 300-800 held, Ch2 in week 1, about Ch4 by day 14. All met for the regular player. Before the rebalance: about 6,000 gems and 150 summons a week.

## Findings

- Gold is the bottleneck (hero levels, gear enhancing, gold summons). Gems are not.
- Day 1 is generous (free Rare plus about 18 summons). After that income is about 150-230 gems a day.
- Dedicated players run slightly past the summon target (44). Acceptable, they play the most.

## Shop decisions

- Ember Pass daily 80 gems, Energy Pass daily 30 gems, so both stay worth buying next to about 150-230 free gems a day.
- Gem packs and Starter Pack prices unchanged; a free player ends the week holding 600-800 gems, so a refill or pack is tempting but not forced.

## Caveats

- Elite stages are not in the sim. Players are modelled on fixed time slots.
- The daily boss is auto-resolved in the sim and in the game (no live battle).
