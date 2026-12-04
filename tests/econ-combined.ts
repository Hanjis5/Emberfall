// All reward systems together vs none: `npx vite-node tests/econ-combined.ts [seeds]`.
import { avg, PROFILES } from './econ-report';
import { simulate } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 20);
for (const [name, sessions] of Object.entries(PROFILES)) {
  const off = Array.from({ length: seeds }, (_, i) => simulate(100 + i, 7, { sessions: [...sessions], leaderboard: false }));
  const on = Array.from({ length: seeds }, (_, i) => simulate(100 + i, 7, { sessions: [...sessions], leaderboard: 0.5, arena: true, events: true }));
  const sum = (runs: typeof off, k: 'gemsEarned' | 'summons') => avg(runs.map((r) => r.rows.reduce((a, x) => a + x[k], 0)));
  const src = (k: string) => Math.round(avg(on.map((r) => r.bySource[k] ?? 0)));
  const g0 = sum(off, 'gemsEarned'), g1 = sum(on, 'gemsEarned');
  console.log(JSON.stringify({ profile: name, gemsOff: Math.round(g0), gemsOn: Math.round(g1), extraPct: ((g1 / g0 - 1) * 100).toFixed(1), summonsOff: sum(off, 'summons').toFixed(1), summonsOn: sum(on, 'summons').toFixed(1), lb: src('leaderboard'), arena: src('arena'), calendar: src('event:calendar'), wheel: src('event:wheel'), lantern: src('event:lantern') }));
}
