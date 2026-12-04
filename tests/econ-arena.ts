// Arena week-one effect: `npx vite-node tests/econ-arena.ts [seeds] [days]`.
// Compares gems and summons with the Arena off and on, for each profile, and prints how the simulated player fares against the bots.
import { avg, PROFILES } from './econ-report';
import { simulate } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 4), days = Number(process.argv[3] ?? 14);
for (const [name, sessions] of Object.entries(PROFILES)) {
  const off = Array.from({ length: seeds }, (_, i) => simulate(100 + i, days, { sessions: [...sessions] }));
  const on = Array.from({ length: seeds }, (_, i) => simulate(100 + i, days, { sessions: [...sessions], arena: true }));
  const gems = (runs: typeof off, n: number) => avg(runs.map((r) => r.rows.slice(0, n).reduce((a, x) => a + x.gemsEarned, 0)));
  const summons = (runs: typeof off, n: number) => avg(runs.map((r) => r.rows.slice(0, n).reduce((a, x) => a + x.summons, 0)));
  const arena = (k: 'wins' | 'played' | 'rating') => avg(on.map((r) => r.arena[k]));
  const firstDay = avg(on.map((r) => r.arena.log[0]?.day ?? 0).filter((d) => d > 0));
  console.log(`\n== ${name}: arena unlocks about day ${firstDay.toFixed(1)}, ${arena('played').toFixed(0)} attacks in ${days} days, win rate ${(arena('wins') / Math.max(1, arena('played')) * 100).toFixed(0)}%, rating ${arena('rating').toFixed(0)}`);
  console.table([7, 14].filter((n) => n <= days).map((n) => ({ days: n, gemsOff: Math.round(gems(off, n)), gemsOn: Math.round(gems(on, n)), 'extra gems': Math.round(gems(on, n) - gems(off, n)), 'extra %': `${((gems(on, n) / gems(off, n) - 1) * 100).toFixed(1)}%`, summonsOff: summons(off, n).toFixed(1), summonsOn: summons(on, n).toFixed(1), arenaGems: Math.round(avg(on.map((r) => r.bySource['arena'] ?? 0))) })));
}
