import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulate } from './econ-sim';

const PROFILES = { casual: [20], regular: [9, 20], dedicated: [8, 13, 19, 23] } as const;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('free player first 7 days', () => {
  it('clears Chapter 1 without paying, for every play pattern', () => {
    const out: Record<string, unknown> = {};
    for (const [name, sessions] of Object.entries(PROFILES)) {
      const runs = Array.from({ length: 12 }, (_, i) => simulate(100 + i, 7, { sessions: [...sessions] }));
      const ch1 = runs.map(r => r.ch1Day);
      out[name] = { ch1Days: ch1, days: Array.from({ length: 7 }, (_, d) => Object.fromEntries((Object.keys(runs[0]!.rows[0]!) as (keyof (typeof runs)[0]['rows'][0])[]).map(k => [k, Math.round(avg(runs.map(r => r.rows[d]![k])))]))) };
      expect(ch1.every(d => d !== null && d <= 3)).toBe(true);
    }
    writeFileSync('/tmp/econ-runs.json', JSON.stringify(out, null, 1));
  });
}, 120000);
