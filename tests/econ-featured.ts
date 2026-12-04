// Featured Ultra banner vs premium-banner-only: `npx vite-node tests/econ-featured.ts [seeds] [days] [profile]`.
// Both runs use the live reward set (boss ranking median + Arena + events + Cinder Shop). "featured" sends every premium pull after the tutorial pull
// to the featured banner (same odds and cost); the banner pays no gems, so gem income differs only by sim noise (different heroes -> different progress).
import { avg, PROFILES } from './econ-report';
import { simulate, type SimOpts } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 20), days = Number(process.argv[3] ?? 7), only = process.argv[4];
const base: SimOpts = { leaderboard: 0.5, arena: true, events: true, shop: true };
for (const [name, sessions] of Object.entries(PROFILES)) {
  if (only && only !== name) continue;
  const run = (o: SimOpts) => Array.from({ length: seeds }, (_, i) => simulate(100 + i, days, { sessions: [...sessions], ...base, ...o }));
  for (const [label, runs] of [['premium', run({})], ['featured', run({ featured: true })]] as const) {
    const d = (k: 'ultraByDayAll' | 'featuredByDay' | 'gemsOnSummonsByDay', day: number) => avg(runs.map((r) => r.pulls[k][day - 1]!));
    const gemsIn = (day: number) => avg(runs.map((r) => r.rows.slice(0, day).reduce((a, x) => a + x.gemsEarned, 0)));
    const out: Record<string, unknown> = { profile: name, banner: label };
    for (const day of [7, days].filter((x, i, a) => x <= days && a.indexOf(x) === i)) {
      Object.assign(out, { [`d${day}ultras`]: d('ultraByDayAll', day).toFixed(2), [`d${day}featured`]: d('featuredByDay', day).toFixed(2), [`d${day}gemsSpent`]: Math.round(d('gemsOnSummonsByDay', day)), [`d${day}gemsEarned`]: Math.round(gemsIn(day)) });
      if (day === days) out.featuredPulls = avg(runs.map((r) => r.pulls.featuredPulls)).toFixed(1);
    }
    console.log(JSON.stringify(out));
  }
}
