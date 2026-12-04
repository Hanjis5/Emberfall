// Live events week-one effect: `npx vite-node tests/econ-events.ts [seeds] [days]`.
import { avg, PROFILES } from './econ-report';
import { simulate } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 4), days = Number(process.argv[3] ?? 14);
for (const [name, sessions] of Object.entries(PROFILES)) {
  const off = Array.from({ length: seeds }, (_, i) => simulate(100 + i, days, { sessions: [...sessions] }));
  const on = Array.from({ length: seeds }, (_, i) => simulate(100 + i, days, { sessions: [...sessions], events: true }));
  const gems = (runs: typeof off, n: number) => avg(runs.map((r) => r.rows.slice(0, n).reduce((a, x) => a + x.gemsEarned, 0)));
  const src = (k: string) => Math.round(avg(on.map((r) => r.bySource[k] ?? 0)));
  console.log(`\n== ${name}`);
  console.table([7, 14].filter((n) => n <= days).map((n) => ({ days: n, gemsOff: Math.round(gems(off, n)), gemsOn: Math.round(gems(on, n)), 'extra gems': Math.round(gems(on, n) - gems(off, n)), 'extra %': `${((gems(on, n) / gems(off, n) - 1) * 100).toFixed(1)}%` })));
  console.log(`   gems by source over ${days} days: calendar ${src('event:calendar')}, wheel ${src('event:wheel')}, lantern chest ${src('event:lantern')}`);
}
