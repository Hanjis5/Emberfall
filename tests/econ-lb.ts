// Leaderboard rank-reward effect on week-1 gems and summons: `npx vite-node tests/econ-lb.ts [seeds]`.
import { avg, PROFILES } from './econ-report';
import { simulate } from './econ-sim';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 6);
const pct = { 'off': false, 'median (50%)': 0.5, 'top 10%': 0.1, 'top 1%': 0.01, 'bottom (participant)': 0.99 } as const;
for (const [name, sessions] of Object.entries(PROFILES)) {
  console.log(`\n== ${name}`);
  const rows = Object.entries(pct).map(([label, p]) => {
    const runs = Array.from({ length: seeds }, (_, i) => simulate(100 + i, 7, { sessions: [...sessions], leaderboard: p }));
    return { player: label, wk1Gems: Math.round(avg(runs.map(r => r.rows.reduce((a, x) => a + x.gemsEarned, 0)))), lbGems: Math.round(avg(runs.map(r => r.bySource['leaderboard'] ?? 0))), summons: Math.round(avg(runs.map(r => r.rows.reduce((a, x) => a + x.summons, 0))) * 10) / 10 };
  });
  const base = rows[0]!.wk1Gems;
  console.table(rows.map(r => ({ ...r, 'gems vs off': r.wk1Gems === base ? '-' : `+${((r.wk1Gems / base - 1) * 100).toFixed(1)}%` })));
}
