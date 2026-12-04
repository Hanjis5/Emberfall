import { describe, expect, it } from 'vitest';
import { PROFILES, run } from './econ-report';

describe('free player economy (balance targets)', () => {
  const res = run(14, 6);
  const wk = (name: keyof typeof PROFILES, k: 'gemsEarned' | 'summons') => res[name]!.rows.slice(0, 7).reduce((a, r) => a + r[k], 0);

  it('clears Chapter 1 without paying, for every play pattern', () => {
    for (const r of Object.values(res)) expect(r.ch1.every(d => d !== null && d <= 3)).toBe(true);
  });
  it('regular player: week-1 gems are a trickle, not a pack', () => {
    expect(wk('regular', 'gemsEarned')).toBeGreaterThanOrEqual(1300);
    expect(wk('regular', 'gemsEarned')).toBeLessThanOrEqual(2200);
    expect(wk('casual', 'gemsEarned')).toBeLessThanOrEqual(2200);
    expect(wk('dedicated', 'gemsEarned')).toBeLessThanOrEqual(2200);
  });
  it('regular player: about 25-35 summons in week 1 (the rest of the roster is a goal, not a gift)', () => {
    expect(wk('regular', 'summons')).toBeGreaterThanOrEqual(25);
    expect(wk('regular', 'summons')).toBeLessThanOrEqual(38);
    expect(res.regular!.rows[6]!.heroes).toBeLessThan(45);
  });
  it('regular player ends week 1 holding some gems, so a refill or starter pack is tempting', () => {
    const held = res.regular!.rows[6]!.gemsHeld;
    expect(held).toBeGreaterThanOrEqual(300);
    expect(held).toBeLessThanOrEqual(900);
  });
  it('hero power gates the campaign: chapter 2 inside week 1, around chapter 4 by day 14', () => {
    expect(res.regular!.ch2Day).not.toBeNull();
    expect(res.regular!.ch2Day!).toBeLessThanOrEqual(7);
    expect(res.regular!.ch2Day!).toBeGreaterThan(1.5);
    expect(res.regular!.ch4Day).not.toBeNull();
    expect(res.regular!.ch4Day!).toBeGreaterThanOrEqual(9);
    expect(res.regular!.ch4Day!).toBeLessThanOrEqual(17);
    expect(res.regular!.rows[13]!.stagesCleared).toBeLessThan(50);
  });
  it('week-2 content is used: Hard stages, gear dungeons, enhanced gear and the daily boss all pay out', () => {
    const r = res.regular!.rows[13]!;
    expect(r.hardBattles).toBeGreaterThan(40);
    expect(r.dungeonBattles).toBeGreaterThan(10);
    expect(r.gearLevels).toBeGreaterThan(20);
    expect(r.bossTier).toBeGreaterThanOrEqual(1);
  });
}, 300000);
