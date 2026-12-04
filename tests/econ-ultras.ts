// `npx vite-node tests/econ-ultras.ts [seeds]`: premium ultras for the free-player profiles in week one, plus ultras per 120 premium pulls (pure engine).
import { simulate } from './econ-sim';
import { PROFILES, avg } from './econ-report';
import { summonMany } from '../src/engine/summon';
import { allHeroes } from '../src/data/heroes';
import { mulberry32 } from '../src/core/rng';
declare const process: { argv: string[] };
const seeds = Number(process.argv[2] ?? 12);
for (const [name, sessions] of Object.entries(PROFILES)) {
  const runs = Array.from({ length: seeds }, (_, i) => simulate(100 + i, 7, { sessions: [...sessions] }));
  console.log(`${name}: ultras in week 1 = ${avg(runs.map(r => r.ultraByDay[6]!)).toFixed(2)}, premium pulls = ${avg(runs.map(r => r.rows.reduce((a, x) => a + x.summons, 0))).toFixed(1)} (all tiers)`);
}
let tot = 0, n = 4000;
for (let i = 0; i < n; i++) tot += summonMany({ pityRare: 0, pityUltra: 0, totalSummons: 0 }, 'premium', 120, allHeroes, mulberry32(i + 1)).results.filter(r => r.rarity === 'ultra_rare').length;
console.log(`ultras per 120 premium pulls: ${(tot / n).toFixed(2)}`);
