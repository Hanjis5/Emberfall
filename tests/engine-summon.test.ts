import { describe, expect, it } from 'vitest';
import { PITY, SHARDS_BY_RARITY, summonMany, summonOnce, ultraRate } from '../src/engine/summon';
import type { PityState } from '../src/engine/summon';
import { hero, seeded } from './engine-fixtures';
import type { Rarity } from '../src/core/types';

const pool = (['common', 'uncommon', 'rare', 'ultra_rare'] as Rarity[]).flatMap(r => [1, 2, 3].map(i => hero(`${r}_${i}`, { rarity: r })));
const zero: PityState = { pityRare: 0, pityUltra: 0, totalSummons: 0 };

describe('summon', () => {
  it('premium: rare+ within 10 pulls, ultra within 80, every seed', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rng = seeded(seed);
      let s = zero, sinceRare = 0, sinceUltra = 0;
      for (let i = 0; i < 300; i++) {
        const r = summonOnce(s, 'premium', pool, rng);
        s = r.state;
        const rar = r.results[0]!.rarity;
        sinceRare = rar === 'rare' || rar === 'ultra_rare' ? 0 : sinceRare + 1;
        sinceUltra = rar === 'ultra_rare' ? 0 : sinceUltra + 1;
        expect(sinceRare).toBeLessThan(PITY.premium.rare);
        expect(sinceUltra).toBeLessThan(PITY.premium.ultra);
      }
    }
  });
  it('soft pity ramps from pull 60', () => {
    expect(ultraRate('premium', 0)).toBe(0.02);
    expect(ultraRate('premium', 58)).toBe(0.02);
    expect(ultraRate('premium', 59)).toBeGreaterThan(0.02);
    expect(ultraRate('premium', 70)).toBeGreaterThan(ultraRate('premium', 65));
    expect(ultraRate('premium', 79)).toBe(1);
  });
  it('premium base rates are roughly 43/35/20/2 (pity-adjusted a bit higher for rare+)', () => {
    const rng = seeded(1234); let s = zero; const c: Record<string, number> = {}; const N = 20000;
    for (let i = 0; i < N; i++) { const r = summonOnce(s, 'premium', pool, rng); s = r.state; c[r.results[0]!.rarity] = (c[r.results[0]!.rarity] ?? 0) + 1; }
    expect(c.common! / N).toBeGreaterThan(0.3); expect(c.common! / N).toBeLessThan(0.45);
    expect(c.ultra_rare! / N).toBeGreaterThan(0.02); expect(c.ultra_rare! / N).toBeLessThan(0.045);
    expect((c.rare! + c.ultra_rare!) / N).toBeGreaterThan(0.24);
  });
  it('gold pulls: mostly common/uncommon, never ultra, no pity, and they leave premium pity untouched', () => {
    const rng = seeded(7); const c: Record<string, number> = {}; let s = { ...zero, pityRare: 5, pityUltra: 9 };
    for (let i = 0; i < 4000; i++) { const r = summonOnce(s, 'standard', pool, rng); s = r.state; c[r.results[0]!.rarity] = (c[r.results[0]!.rarity] ?? 0) + 1; }
    expect((c.common! + c.uncommon!) / 4000).toBeGreaterThan(0.93);
    expect(c.ultra_rare ?? 0).toBe(0);
    expect(s.pityRare).toBe(5); expect(s.pityUltra).toBe(9); expect(s.totalSummons).toBe(4000);
  });
  it('10-pull guarantees rare+ on premium', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = summonMany(zero, 'premium', 10, pool, seeded(seed));
      expect(r.results.some(x => x.rarity === 'rare' || x.rarity === 'ultra_rare')).toBe(true);
      expect(r.state.totalSummons).toBe(10);
    }
  });
  it('duplicates convert to shards', () => {
    const one = [hero('only', { rarity: 'rare' })];
    const r = summonMany(zero, 'premium', 3, one, seeded(1), []);
    expect(r.results.map(x => x.isNew)).toEqual([true, false, false]);
    expect(r.results[1]!.shards).toBe(SHARDS_BY_RARITY.rare);
    expect(r.shardsGained).toBe(2 * SHARDS_BY_RARITY.rare);
    expect(summonOnce(zero, 'premium', one, seeded(1), ['only']).shardsGained).toBe(SHARDS_BY_RARITY.rare);
  });
});
