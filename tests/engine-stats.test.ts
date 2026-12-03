import { describe, expect, it } from 'vitest';
import { applyXp, computeStats, heroPower, levelCap, xpToNext } from '../src/engine/stats';
import { hero, inst } from './engine-fixtures';
import type { GearItem } from '../src/core/types';

const d = hero('a');
const gear = (main: GearItem['main'], subs: GearItem['subs'] = []): GearItem => ({ uid: 'g', slot: 'weapon', rarity: 'rare', level: 1, set: 's', main, subs });

describe('stats', () => {
  it('scales with level and stars', () => {
    const l1 = computeStats(d, inst('x', 'a', 1, 1));
    const l50 = computeStats(d, inst('x', 'a', 50, 1));
    const s6 = computeStats(d, inst('x', 'a', 1, 6));
    expect(l1.atk).toBe(100);
    expect(l50.atk).toBeGreaterThan(l1.atk * 3);
    expect(s6.atk).toBe(200);
    expect(heroPower(d, inst('x', 'a', 50, 6))).toBeGreaterThan(heroPower(d, inst('x', 'a', 1, 1)));
  });
  it('level cap 50, ascension 60', () => {
    expect(levelCap(0)).toBe(50);
    expect(levelCap(1)).toBe(60);
    const r = applyXp({ ...inst('x', 'a', 49), xp: 0 }, 10_000_000);
    expect(r.inst.level).toBe(50);
    expect(applyXp({ ...inst('x', 'a', 49), ascension: 1, xp: 0 }, 10_000_000).inst.level).toBe(60);
  });
  it('xp curve and level ups', () => {
    expect(xpToNext(2)).toBeGreaterThan(xpToNext(1));
    const r = applyXp(inst('x', 'a', 1), xpToNext(1) + 5);
    expect(r.inst.level).toBe(2); expect(r.inst.xp).toBe(5); expect(r.levelsGained).toBe(1);
  });
  it('applies flat, percent, and bond bonuses', () => {
    const base = computeStats(d, inst('x', 'a'));
    expect(computeStats(d, inst('x', 'a'), [gear({ stat: 'atk', value: 50 })]).atk).toBe(base.atk + 50);
    expect(computeStats(d, inst('x', 'a'), [gear({ stat: 'hp', value: 0.1 })]).hp).toBe(Math.round(base.hp * 1.1));
    const g = computeStats(d, inst('x', 'a'), [gear({ stat: 'critRate', value: 0.1 }, [{ stat: 'res', value: 0.2 }])]);
    expect(g.critRate).toBeCloseTo(0.1); expect(g.res).toBeCloseTo(0.2);
    expect(computeStats(d, inst('x', 'a'), [], { atk: 0.05 }).atk).toBe(105);
  });
});
