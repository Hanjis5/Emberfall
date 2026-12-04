// Headless balance harness shared by tests/balance.test.ts. Mirrors the login starter-squad flow and the UI battle setup.
import { mulberry32 } from '../src/core/rng';
import type { HeroDef, Role, Stage } from '../src/core/types';
import { allHeroes } from '../src/data/heroes';
import { enemies } from '../src/data/enemies';
import { chapters } from '../src/data/story/chapters';
import { createBattle, runToEnd } from '../src/engine/battle';
import { stageWaves } from '../src/engine/stage';
import { computeStats, heroPower, statsPower } from '../src/engine/stats';
import { GEAR_SLOTS, rollGear } from '../src/engine/rewards';
import type { BattleResult, SquadMember } from '../src/engine/types';

export const stages: Stage[] = chapters.flatMap(c => c.stages);
const enemyById = new Map(enemies.map(e => [e.id, e]));

/** Same algorithm as src/ui/util.ts pickStarterSquad (copied: tests must not import UI code). */
export function starterIds(pool: HeroDef[], rng: () => number): string[] {
  const eligible = pool.filter(d => d.rarity === 'common' || d.rarity === 'uncommon');
  const slots: Role[][] = [['warden'], ['striker'], ['mystic', 'ranger'], ['support']];
  const out: HeroDef[] = [];
  for (const roles of slots) {
    let cands = eligible.filter(d => roles.includes(d.role) && !out.includes(d));
    const fresh = cands.filter(d => !out.some(o => o.faction === d.faction));
    if (fresh.length) cands = fresh;
    if (!cands.length) continue;
    out.push(cands[Math.floor(rng() * cands.length) % cands.length]);
  }
  return out.map(d => d.id);
}

export const squadOf = (defs: HeroDef[], level: number, stars: number): SquadMember[] =>
  defs.map((def, i) => ({ def, inst: { uid: `u${i}_${def.id}`, defId: def.id, level, stars, xp: 0, ascension: 0, equipment: {}, acquiredAt: 0 } }));
export const starterSquad = (seed: number, level = 1, stars = 1): SquadMember[] => {
  const byId = new Map(allHeroes.map(h => [h.id, h]));
  return squadOf(starterIds(allHeroes, mulberry32(seed)).map(id => byId.get(id)!), level, stars);
};

/** Stage index 0..59 */
export const stageN = (s: Stage) => (s.chapter - 1) * 10 + s.index - 1;
/** Player level implied by progress: ~4 levels per 5 stages. */
export const impliedLevel = (s: Stage) => 1 + Math.round(stageN(s) * 0.8);
/** Stars implied by chapter (summon dupes/shards). */
export const impliedStars = (s: Stage) => Math.min(6, 1 + Math.floor((s.chapter - 1) / 2));
export const squadPower = (sq: SquadMember[]) => sq.reduce((t, m) => t + heroPower(m.def, m.inst), 0);

export function fight(squad: SquadMember[], stage: Pick<Stage, 'waves' | 'enemyLevel'>, seed: number): BattleResult {
  const waves = stageWaves(stage, id => enemyById.get(id));
  return runToEnd(createBattle(squad, waves, { rng: mulberry32(seed), auto: true }));
}

export interface Stat { avgWinTurns: number; win: number; avgTurns: number; maxTurns: number; stalemates: number; winTurnsMin: number; winTurnsMax: number; n: number }
export function measure(stage: Pick<Stage, 'waves' | 'enemyLevel'>, mk: (i: number) => SquadMember[], n: number, seed0 = 0): Stat {
  let w = 0, wt = 0, t = 0, mx = 0, st = 0, wmin = Infinity, wmax = 0;
  for (let i = 0; i < n; i++) {
    const r = fight(mk(seed0 + i), stage, 1000 + (seed0 + i) * 7919);
    t += r.turns; mx = Math.max(mx, r.turns); if (r.reason === 'stalemate') st++;
    if (r.victory) { w++; wt += r.turns; wmin = Math.min(wmin, r.turns); wmax = Math.max(wmax, r.turns); }
  }
  return { avgWinTurns: w ? wt / w : 0, win: w / n, avgTurns: t / n, maxTurns: mx, stalemates: st, winTurnsMin: wmin, winTurnsMax: wmax, n };
}

/** Starter-style squad whose total power is closest to `target`: stars from chapter, level searched 1..60 (stars raised if level 60 is not enough). */
export function squadAtPower(seed: number, target: number, stars0 = 1): SquadMember[] {
  let best: SquadMember[] = starterSquad(seed, 1, stars0), bestD = Infinity;
  for (let stars = stars0; stars <= 6; stars++) {
    for (let level = 1; level <= 60; level++) {
      const sq = starterSquad(seed, level, stars), d = Math.abs(squadPower(sq) - target);
      if (d < bestD) { best = sq; bestD = d; }
      if (squadPower(sq) > target) break;
    }
    if (bestD / target < 0.04) break;
  }
  return best;
}

/** Late-game style squad: best Rare/Ultra hero per role, ascended, with six pieces of gear each. Proves the endgame stays winnable. */
export function strongSquad(rarity: 'rare' | 'ultra_rare', level: number, stars: number, gearLevel = 1): SquadMember[] {
  const rng = mulberry32(5);
  const pool = allHeroes.filter(h => h.rarity === rarity || h.rarity === 'ultra_rare')
    .sort((a, b) => statsPower(computeStats(b, { level: 60, stars: 6 })) - statsPower(computeStats(a, { level: 60, stars: 6 })));
  const used = new Set<string>(), out: SquadMember[] = [];
  for (const roles of [['warden'], ['striker'], ['support'], ['mystic', 'ranger']]) {
    const def = pool.find(h => roles.includes(h.role) && !used.has(h.id)) ?? pool.find(h => !used.has(h.id))!;
    used.add(def.id);
    const gear = GEAR_SLOTS.map(slot => ({ ...rollGear(slot, rarity, rng), level: gearLevel }));
    out.push({ def, inst: { uid: def.id, defId: def.id, level, stars, xp: 0, ascension: level > 50 ? 1 : 0, equipment: {}, acquiredAt: 0 }, gear });
  }
  return out;
}
