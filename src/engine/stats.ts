// Stat conventions (units):
//  - hp/atk/def/spd: integers. critRate: fraction 0..1. critDmg: multiplier (1.5 = +50%). res/acc: fractions (0.2 = 20%).
//  - Raw values that look like "points" (critRate>1, critDmg>=10, res/acc>3) are auto-normalised /100.
//  - Gear values: hp/atk/def < 1 means PERCENT (0.12 = +12%), otherwise flat. spd flat. crit/res/acc additive fractions.
import type { GearItem, Stats } from '../core/types';
import type { LevelInfo, StatBonus, StatSource } from './types';

export const BASE_LEVEL_CAP = 50;
export const ASCENDED_LEVEL_CAP = 60;
export const MAX_STARS = 6;

export function levelCap(ascension = 0): number { return ascension > 0 ? ASCENDED_LEVEL_CAP : BASE_LEVEL_CAP; }
export function levelMult(level: number): number { return 1 + (Math.max(1, level) - 1) * 0.06; }
export function starMult(stars: number): number { return 1 + (clamp(stars, 1, MAX_STARS) - 1) * 0.2; }

export function xpToNext(level: number): number { return Math.round(100 * Math.pow(Math.max(1, level), 1.4)); }

export function applyXp<T extends { level: number; xp: number; ascension?: number }>(inst: T, xp: number): { inst: T; levelsGained: number } {
  const cap = levelCap(inst.ascension ?? 0);
  let level = inst.level, cur = inst.xp + Math.max(0, Math.floor(xp));
  while (level < cap && cur >= xpToNext(level)) { cur -= xpToNext(level); level++; }
  if (level >= cap) cur = 0;
  return { inst: { ...inst, level, xp: cur }, levelsGained: level - inst.level };
}

function clamp(v: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, v)); }

export function normStat(stat: keyof Stats, v: number): number {
  if (stat === 'critRate') return v > 1 ? v / 100 : v;
  if (stat === 'critDmg') return v >= 10 ? v / 100 : v;
  if (stat === 'res' || stat === 'acc') return v > 3 ? v / 100 : v;
  return v;
}

/** Hero data writes crit damage as a bonus in points (62 = +62% => 1.62x); enemies write the total (150 = 1.5x). */
function baseCritDmg(v: number): number { const n = normStat('critDmg', v); return n < 1 ? 1 + n : n; }
/** Base res/acc are written in percent points (2 = 2%); the >3 heuristic in normStat would read 2 as 200%. */
function basePoints(v: number): number { return v > 1 ? v / 100 : v; }

/** Gear set bonuses: 2 pieces give `two`, 4+ pieces give `two + four`. hp/atk/def/spd are percent of the stat; others are additive fractions. */
export const SET_BONUS: Record<string, { stat: keyof Stats; two: number; four: number; label: string }> = {
  ember_forged: { stat: 'atk', two: 0.08, four: 0.1, label: 'ATK' },
  tidal_veil: { stat: 'hp', two: 0.1, four: 0.12, label: 'HP' },
  wild_thorn: { stat: 'def', two: 0.1, four: 0.12, label: 'DEF' },
  hollow_mask: { stat: 'critRate', two: 0.06, four: 0.08, label: 'Crit rate' },
  dawn_vow: { stat: 'res', two: 0.1, four: 0.12, label: 'RES' },
};
export function setBonusFor(gear: GearItem[]): Partial<Record<keyof Stats, number>> {
  const n: Record<string, number> = {};
  for (const g of gear) n[g.set] = (n[g.set] ?? 0) + 1;
  const out: Partial<Record<keyof Stats, number>> = {};
  for (const [set, c] of Object.entries(n)) {
    const b = SET_BONUS[set]; if (!b || c < 2) continue;
    out[b.stat] = (out[b.stat] ?? 0) + b.two + (c >= 4 ? b.four : 0);
  }
  return out;
}

export const GEAR_ENHANCE_STEP = 0.06;
export function gearMainValue(g: GearItem): number { return g.main.value * (1 + (Math.max(1, g.level) - 1) * GEAR_ENHANCE_STEP); }

export function computeStats(def: StatSource, inst: LevelInfo, gear: GearItem[] = [], bonds?: StatBonus): Stats {
  const lm = levelMult(inst.level), sm = starMult(inst.stars ?? 1), b = def.base;
  const core = { hp: b.hp * lm * sm, atk: b.atk * lm * sm, def: b.def * lm * sm, spd: b.spd * (1 + (inst.level - 1) * 0.004) };
  const flat: Record<keyof Stats, number> = { hp: 0, atk: 0, def: 0, spd: 0, critRate: 0, critDmg: 0, res: 0, acc: 0 };
  const pct: Record<'hp' | 'atk' | 'def' | 'spd', number> = { hp: 0, atk: 0, def: 0, spd: 0 };
  const add = (stat: keyof Stats, v: number) => {
    if (stat === 'hp' || stat === 'atk' || stat === 'def') { if (v < 1) pct[stat] += v; else flat[stat] += v; }
    else if (stat === 'spd') flat.spd += v;
    else flat[stat] += normStat(stat, v);
  };
  for (const g of gear) { add(g.main.stat, gearMainValue(g)); for (const s of g.subs) add(s.stat, s.value); }
  for (const [k, v] of Object.entries(setBonusFor(gear)) as [keyof Stats, number][]) {
    if (k === 'hp' || k === 'atk' || k === 'def' || k === 'spd') pct[k] += v; else flat[k] += v;
  }
  if (bonds) for (const k of Object.keys(bonds) as (keyof Stats)[]) {
    const v = bonds[k] ?? 0;
    if (k === 'hp' || k === 'atk' || k === 'def' || k === 'spd') pct[k] += v; else flat[k] += v;
  }
  const mk = (k: 'hp' | 'atk' | 'def' | 'spd') => Math.max(1, Math.round((core[k] + flat[k]) * (1 + pct[k])));
  return {
    hp: mk('hp'), atk: mk('atk'), def: mk('def'), spd: mk('spd'),
    critRate: clamp(normStat('critRate', b.critRate) + flat.critRate, 0, 1),
    critDmg: baseCritDmg(b.critDmg) + flat.critDmg,
    res: Math.max(0, basePoints(b.res) + flat.res),
    acc: Math.max(0, basePoints(b.acc) + flat.acc),
  };
}

export function statsPower(s: Stats): number {
  return Math.round(s.hp * 0.1 + s.atk * 1.0 + s.def * 1.0 + s.spd * 2 + s.critRate * s.atk * (s.critDmg - 1) * 0.5 + (s.res + s.acc) * 20);
}

export function heroPower(def: StatSource, inst: LevelInfo, gear: GearItem[] = [], bonds?: StatBonus): number {
  return statsPower(computeStats(def, inst, gear, bonds));
}
