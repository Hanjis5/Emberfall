// Headless balance harness shared by tests/balance.test.ts. Mirrors the login starter-squad flow and the UI battle setup.
import { mulberry32 } from '../src/core/rng';
import type { HeroDef, Role, Stage } from '../src/core/types';
import { allHeroes } from '../src/data/heroes';
import { enemies } from '../src/data/enemies';
import { chapters } from '../src/data/story/chapters';
import { createBattle, runToEnd } from '../src/engine/battle';
import { heroPower } from '../src/engine/stats';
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

export function fight(squad: SquadMember[], stage: Pick<Stage, 'waves'>, seed: number): BattleResult {
  const waves = stage.waves.map(w => w.map(id => enemyById.get(id)!));
  return runToEnd(createBattle(squad, waves, { rng: mulberry32(seed), auto: true }));
}

export interface Stat { avgWinTurns: number; win: number; avgTurns: number; maxTurns: number; stalemates: number; winTurnsMin: number; winTurnsMax: number; n: number }
export function measure(stage: Pick<Stage, 'waves'>, mk: (i: number) => SquadMember[], n: number, seed0 = 0): Stat {
  let w = 0, wt = 0, t = 0, mx = 0, st = 0, wmin = Infinity, wmax = 0;
  for (let i = 0; i < n; i++) {
    const r = fight(mk(seed0 + i), stage, 1000 + (seed0 + i) * 7919);
    t += r.turns; mx = Math.max(mx, r.turns); if (r.reason === 'stalemate') st++;
    if (r.victory) { w++; wt += r.turns; wmin = Math.min(wmin, r.turns); wmax = Math.max(wmax, r.turns); }
  }
  return { avgWinTurns: w ? wt / w : 0, win: w / n, avgTurns: t / n, maxTurns: mx, stalemates: st, winTurnsMin: wmin, winTurnsMax: wmax, n };
}
