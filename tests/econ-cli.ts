// `npx vite-node tests/econ-cli.ts [days] [seeds]`
import { run } from './econ-report';
import type { DayRow } from './econ-sim';
declare const process: { argv: string[] };
{
  const days = Number(process.argv[2] ?? 7), seeds = Number(process.argv[3] ?? 8);
  const res = run(days, seeds);
  for (const [name, r] of Object.entries(res)) {
    const sum = (k: keyof DayRow, n = 7) => r.rows.slice(0, n).reduce((a, x) => a + x[k], 0);
    console.log(`\n== ${name}: wk1 gems earned ${sum('gemsEarned')} summons ${sum('summons')} heroes d7 ${r.rows[6]!.heroes} gemsHeld d7 ${r.rows[6]!.gemsHeld} | ch2 cleared day ${r.ch2Day} ch4 day ${r.ch4Day} | d${days} ch ${r.rows[days - 1]!.chapter} stages ${r.rows[days - 1]!.stagesCleared}`);
    if (name === 'regular') console.table(r.rows);
  }
}
