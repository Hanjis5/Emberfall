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
