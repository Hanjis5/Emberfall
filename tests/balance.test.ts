// Balance regression: headless battles with fixed seeds. See tests/engine-balance-sim.ts for the harness.
import { describe, expect, it } from 'vitest';
import { allHeroes } from '../src/data/heroes';
import { mulberry32 } from '../src/core/rng';
import { enemies } from '../src/data/enemies';
import { createBattle, runToEnd } from '../src/engine/battle';
import { computeStats } from '../src/engine/stats';
import { fight, impliedLevel, impliedStars, measure, squadOf, stages, starterSquad, strongSquad } from './engine-balance-sim';

const N = 24;
const impliedMk = (s: (typeof stages)[number]) => (i: number) => starterSquad(i + 1, impliedLevel(s), impliedStars(s));
const ch1 = stages.filter(s => s.chapter === 1);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('hero stat normalisation', () => {
  it('hero crit damage is a multiplier >= 1 and acc/res are fractions', () => {
    for (const h of allHeroes) {
      const s = computeStats(h, { level: 1, stars: 1 });
      expect(s.critDmg, h.id).toBeGreaterThanOrEqual(1.3);
      expect(s.critDmg, h.id).toBeLessThan(2.5);
      expect(s.acc, h.id).toBeLessThan(0.8);
      expect(s.res, h.id).toBeLessThan(0.8);
    }
  });
});

describe('chapter 1 pacing', () => {
  const fresh = ch1.map(s => measure(s, i => starterSquad(i + 1), N));
  const implied = ch1.map(s => measure(s, impliedMk(s), N));

  it('a fresh starter squad wins stages 1-6 about 85-95% of the time', () => {
    const w = fresh.slice(0, 6).map(m => m.win);
    expect(mean(w)).toBeGreaterThan(0.8);
    expect(mean(w)).toBeLessThan(0.99);
    for (const x of w) expect(x).toBeGreaterThanOrEqual(0.75);
  });
  it('stages 1-9 are won in 6-14 battle turns on average (fresh 1-6, implied level 1-9)', () => {
    for (const m of fresh.slice(0, 6)) { expect(m.avgWinTurns).toBeGreaterThanOrEqual(6); expect(m.avgWinTurns).toBeLessThanOrEqual(14); }
    for (const m of implied.slice(0, 9)) { expect(m.avgWinTurns).toBeGreaterThanOrEqual(6); expect(m.avgWinTurns).toBeLessThanOrEqual(14); }
  });
  it('the boss is a coin flip at the recommended level, also in 14 turns', () => {
    const b = implied[9];
    expect(b.win).toBeGreaterThanOrEqual(0.4);
    expect(b.win).toBeLessThanOrEqual(0.7);
    expect(b.avgWinTurns).toBeLessThanOrEqual(14);
  });
  it('c1s1 no longer drags on (was 111 turns)', () => {
    for (let i = 0; i < 10; i++) expect(fight(starterSquad(i + 1), stages[0], 77 + i).turns).toBeLessThanOrEqual(20);
  });
});

describe('difficulty curve across all chapters', () => {
  // Chapters 2+ scale enemies by level so progress is gated by hero power; a mid-game roster (Rare heroes, Lv40, 3 stars, geared) must still finish the map.
  const mid = strongSquad('rare', 40, 3);
  const rows = stages.map(s => ({ s, m: measure(s, () => mid, 6) }));
  it('a levelled, starred and geared squad can finish every stage', () => {
    for (const r of rows.filter(r => r.s.index < 10)) expect(r.m.win, r.s.id).toBeGreaterThanOrEqual(0.5);
    for (const r of rows.filter(r => r.s.index === 10)) expect(r.m.win, r.s.id).toBeGreaterThanOrEqual(0.3);
  });
  it('enemy level and recommended power never fall inside a chapter and rise from chapter 2 on', () => {
    for (const c of [2, 3, 4, 5, 6]) {
      const cs = stages.filter(s => s.chapter === c);
      for (let i = 1; i < cs.length; i++) { expect(cs[i]!.enemyLevel!, cs[i]!.id).toBeGreaterThanOrEqual(cs[i - 1]!.enemyLevel!); expect(cs[i]!.recommendedPower, cs[i]!.id).toBeGreaterThan(cs[i - 1]!.recommendedPower); }
    }
    expect(stages.filter(s => s.chapter === 1).every(s => (s.enemyLevel ?? 1) === 1)).toBe(true);
    expect(stages.find(s => s.id === 'c6s10')!.recommendedPower).toBeGreaterThan(2 * stages.find(s => s.id === 'c1s10')!.recommendedPower);
  });
  it('no stalemates or marathon fights anywhere', () => {
    for (const r of rows) { expect(r.m.stalemates, r.s.id).toBe(0); expect(r.m.maxTurns, r.s.id).toBeLessThan(60); }
  });
});

describe('every hero pulls their weight', () => {
  it('all 120 heroes can carry a mid-chapter stage inside a filler squad', () => {
    const stage = stages.find(s => s.id === 'c3s5')!;
    const fill = (role: string, k: number) => allHeroes.filter(h => h.rarity === 'common' && h.role === role)[k];
    const rates = allHeroes.map(h => {
      const others = ['warden', 'striker', 'support', 'ranger', 'mystic'].filter(r => r !== h.role).slice(0, 3).map((r, i) => fill(r, i));
      let w = 0;
      for (let i = 0; i < 10; i++) if (fight(squadOf([h, ...others], 50, 3), stage, 500 + i * 31).victory) w++;
      return { id: h.id, rate: w / 10 };
    });
    expect(rates).toHaveLength(120);
    for (const r of rates) expect(r.rate, r.id).toBeGreaterThanOrEqual(0.2);
    expect(mean(rates.map(r => r.rate))).toBeGreaterThan(0.7);
  });
});

describe('damage formula sanity', () => {
  it('always deals at least 1 damage, even against absurd defence', () => {
    const squad = starterSquad(1);
    const tank = { ...enemies[0], base: { ...enemies[0].base, def: 1_000_000, hp: 12, atk: 1 } };
    const b = createBattle(squad, [[tank]], { rng: mulberry32(3), auto: true, maxTurns: 400 });
    const r = runToEnd(b);
    expect(r.victory).toBe(true);
    expect(r.turns).toBeLessThan(400);
  });
});
