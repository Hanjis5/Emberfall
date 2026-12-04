// Boss Rush vs the current live setup: `npx vite-node tests/econ-bossrush.ts [seeds] [days] [profile] [firstSeed]` (seeds firstSeed.., default 100).
// "off"     = no boss ranking, Arena or events (the pre-events baseline used for the ~8% target).
// "current" = the live set: boss ranking (median) + Arena + events batch 1 + Cinders/Cinder Shop (gems rotation in week one, the worst case).
// "+ rush"  = current + Boss Rush (a window in week one: Fri-Sun of days 5-7, then every other week), median placement, every reached milestone claimed.
import { avg, PROFILES } from './econ-report';
import { simulate, type SimOpts } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 20), days = Number(process.argv[3] ?? 28), only = process.argv[4], from = Number(process.argv[5] ?? 100);
const live: SimOpts = { leaderboard: 0.5, arena: true, events: true, shop: 'gems' };
for (const [name, sessions] of Object.entries(PROFILES)) {
  if (only && only !== name) continue;
  const run = (o: SimOpts) => Array.from({ length: seeds }, (_, i) => simulate(from + i, days, { sessions: [...sessions], ...o }));
  const off = run({ leaderboard: false }), cur = run(live), rush = run({ ...live, bossRush: true });
  const gems = (rs: typeof off, d: number) => avg(rs.map((r) => r.rows.slice(0, d).reduce((a, x) => a + x.gemsEarned, 0)));
  const sums = (rs: typeof off, d: number) => avg(rs.map((r) => r.rows.slice(0, d).reduce((a, x) => a + x.summons, 0)));
  const pct = (a: number, b: number) => ((a / b - 1) * 100).toFixed(1);
  const out: Record<string, unknown> = { profile: name };
  for (const d of [7, days].filter((x, i, a) => x <= days && a.indexOf(x) === i)) {
    const g0 = gems(off, d), g1 = gems(cur, d), g2 = gems(rush, d);
    Object.assign(out, { [`d${d}gemsOff`]: Math.round(g0), [`d${d}gemsCur`]: Math.round(g1), [`d${d}gemsRush`]: Math.round(g2), [`d${d}curVsOff`]: pct(g1, g0), [`d${d}rushVsOff`]: pct(g2, g0), [`d${d}rushVsCur`]: pct(g2, g1),
      [`d${d}summons`]: `${sums(off, d).toFixed(1)} / ${sums(cur, d).toFixed(1)} / ${sums(rush, d).toFixed(1)}` });
  }
  out.rushGems = Math.round(avg(rush.map((r) => r.bySource['event:bossrush'] ?? 0)));
  out.bestStages = rush.map((r) => r.bossRush.best.join('/') || '-').slice(0, 8).join(' ');
  console.log(JSON.stringify(out));
}
