import { describe, expect, it } from 'vitest';
import { PITY, SHARDS_BY_RARITY, summonMany, summonOnce, ultraRate } from '../src/engine/summon';
import type { PityState } from '../src/engine/summon';
import { hero, seeded } from './engine-fixtures';
import type { Rarity } from '../src/core/types';

const pool = (['common', 'uncommon', 'rare', 'ultra_rare'] as Rarity[]).flatMap(r => [1, 2, 3].map(i => hero(`${r}_${i}`, { rarity: r })));
const zero: PityState = { pityRare: 0, pityUltra: 0, totalSummons: 0 };

describe('summon', () => {
  it('premium: rare+ within 10 pulls, ultra within 50, every seed', () => {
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
  it('standard pity: rare by 20, ultra by 100', () => {
    const rng = seeded(99); let s = zero, sr = 0, su = 0;
    for (let i = 0; i < 3000; i++) {
      const r = summonOnce(s, 'standard', pool, rng); s = r.state;
      const rar = r.results[0]!.rarity;
      sr = rar === 'rare' || rar === 'ultra_rare' ? 0 : sr + 1; su = rar === 'ultra_rare' ? 0 : su + 1;
      expect(sr).toBeLessThan(PITY.standard.rare); expect(su).toBeLessThan(PITY.standard.ultra);
    }
  });
  it('soft pity ramps from pull 35', () => {
    expect(ultraRate('premium', 0)).toBe(0.05);
    expect(ultraRate('premium', 33)).toBe(0.05);
    expect(ultraRate('premium', 34)).toBeGreaterThan(0.05);
    expect(ultraRate('premium', 45)).toBeGreaterThan(ultraRate('premium', 40));
    expect(ultraRate('premium', 49)).toBe(1);
  });
  it('premium base rates are roughly 40/35/20/5 (pity-adjusted a bit higher for rare+)', () => {
    const rng = seeded(1234); let s = zero; const c: Record<string, number> = {}; const N = 20000;
    for (let i = 0; i < N; i++) { const r = summonOnce(s, 'premium', pool, rng); s = r.state; c[r.results[0]!.rarity] = (c[r.results[0]!.rarity] ?? 0) + 1; }
    expect(c.common! / N).toBeGreaterThan(0.3); expect(c.common! / N).toBeLessThan(0.42);
    expect(c.ultra_rare! / N).toBeGreaterThan(0.04); expect(c.ultra_rare! / N).toBeLessThan(0.08);
    expect((c.rare! + c.ultra_rare!) / N).toBeGreaterThan(0.24);
  });
  it('10-pull guarantees rare+ even on standard', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = summonMany(zero, 'standard', 10, pool, seeded(seed));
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
