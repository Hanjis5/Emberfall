// Prints the 7/14-day table: `npx vite-node tests/econ-report.ts [days] [seeds]`.
import { simulate, type DayRow } from './econ-sim';

export const PROFILES = { casual: [20], regular: [9, 20], dedicated: [8, 13, 19, 23] } as const;
export const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export function run(days: number, seeds: number) {
  const out: Record<string, { rows: DayRow[]; ch1: (number | null)[]; ch2Day: number | null; ch4Day: number | null }> = {};
  for (const [name, sessions] of Object.entries(PROFILES)) {
    const runs = Array.from({ length: seeds }, (_, i) => simulate(100 + i, days, { sessions: [...sessions] }));
    const rows = Array.from({ length: days }, (_, d) => Object.fromEntries((Object.keys(runs[0]!.rows[0]!) as (keyof DayRow)[]).map(k => [k, Math.round(avg(runs.map(r => r.rows[d]![k])))])) as unknown as DayRow);
    const dayOf = (id: string) => { const v = runs.map(r => r.firstDayWith(id)).filter((x): x is number => x !== null); return v.length >= seeds / 2 ? Math.round(avg(v) * 10) / 10 : null; };
    out[name] = { rows, ch1: runs.map(r => r.ch1Day), ch2Day: dayOf('c2s10'), ch4Day: dayOf('c4s10') };
  }
  return out;
}
