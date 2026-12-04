// All reward systems together vs none: `npx vite-node tests/econ-combined.ts [seeds] [shop: off|gems|premium|both]`.
// "on" = leaderboard (median) + arena + events; "shop" adds Cinders and the Cinder Shop on top (PROPOSED amounts, EVENT_SHOP_REWARDS).
import { avg, PROFILES } from './econ-report';
import { simulate, type SimOpts } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 20), shopArg = process.argv[3] ?? 'both';
const shops: SimOpts['shop'][] = shopArg === 'off' ? [] : shopArg === 'both' ? ['gems', 'premium'] : [shopArg as 'gems' | 'premium'];
for (const [name, sessions] of Object.entries(PROFILES)) {
  const run = (o: SimOpts) => Array.from({ length: seeds }, (_, i) => simulate(100 + i, 7, { sessions: [...sessions], ...o }));
  const off = run({ leaderboard: false });
  const on = run({ leaderboard: 0.5, arena: true, events: true });
  const sum = (runs: typeof off, k: 'gemsEarned' | 'summons') => avg(runs.map((r) => r.rows.reduce((a, x) => a + x[k], 0)));
  const src = (runs: typeof off, k: string) => Math.round(avg(runs.map((r) => r.bySource[k] ?? 0)));
  const g0 = sum(off, 'gemsEarned'), g1 = sum(on, 'gemsEarned');
  console.log(JSON.stringify({ profile: name, gemsOff: Math.round(g0), gemsOn: Math.round(g1), extraPct: ((g1 / g0 - 1) * 100).toFixed(1), summonsOff: sum(off, 'summons').toFixed(1), summonsOn: sum(on, 'summons').toFixed(1), lb: src(on, 'leaderboard'), arena: src(on, 'arena'), calendar: src(on, 'event:calendar'), wheel: src(on, 'event:wheel'), lantern: src(on, 'event:lantern') }));
  for (const shop of shops) {
    const sh = run({ leaderboard: 0.5, arena: true, events: true, shop });
    const g2 = sum(sh, 'gemsEarned');
    console.log(JSON.stringify({ profile: name, shop, gemsOnShop: Math.round(g2), extraPct: ((g2 / g0 - 1) * 100).toFixed(1), shopOnlyPct: ((g2 / g1 - 1) * 100).toFixed(1), summonsOnShop: sum(sh, 'summons').toFixed(1), shopGems: src(sh, 'event:shop'),
      cindersEarned: Math.round(avg(sh.map((r) => r.cinders.earned))), cindersSpent: Math.round(avg(sh.map((r) => r.cinders.spent))) }));
  }
}
