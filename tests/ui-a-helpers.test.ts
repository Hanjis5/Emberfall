import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/rng';
import { buildBundledPack } from '../src/services/content';
import { createEmptySave } from '../src/services/save';
import { activeBonds, applyDailyLogin, bondBonus, filterSortHeroes, fmtCountdown, fmtGearVal, pickStarterSquad, toggleSquad, validateCredentials, heroRows, claimableCount } from '../src/ui/util';
import { quipFor } from '../src/ui/screens/hearth';
import { newSave } from '../src/engine/rewards';

const pack = buildBundledPack();
const day = 86_400_000;

describe('ui-a helpers', () => {
  it('pickStarterSquad: 4 heroes, one per role slot, a guaranteed Rare striker, deterministic', () => {
    const ids = pickStarterSquad(pack.heroes, mulberry32(7));
    const defs = ids.map((id) => pack.heroes.find((h) => h.id === id)!);
    expect(defs).toHaveLength(4);
    expect(defs.map((d) => d.role)[0]).toBe('warden');
    expect(defs[1].role).toBe('striker');
    expect(['mystic', 'ranger']).toContain(defs[2].role);
    expect(defs[3].role).toBe('support');
    expect(defs[1].rarity).toBe('rare');
    expect([defs[0], defs[2], defs[3]].every((d) => d.rarity === 'common' || d.rarity === 'uncommon')).toBe(true);
    expect(pickStarterSquad(pack.heroes, mulberry32(7))).toEqual(ids);
  });
  it('toggleSquad respects max 4', () => {
    expect(toggleSquad(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(toggleSquad(['a', 'b', 'c', 'd'], 'e')).toEqual(['a', 'b', 'c', 'd']);
    expect(toggleSquad(['a', 'b'], 'a')).toEqual(['b']);
  });
  it('validateCredentials', () => {
    expect(validateCredentials('ab', 'lantern99')).toMatch(/Username/);
    expect(validateCredentials('Wick', 'short1')).toMatch(/8/);
    expect(validateCredentials('Wick', 'lanternnn')).toMatch(/digit/);
    expect(validateCredentials('Wick', 'lantern99', 'nope')).toMatch(/match/);
    expect(validateCredentials('Wick', 'lantern99', 'lantern99')).toBeNull();
  });
  it('fmtCountdown / fmtGearVal', () => {
    expect(fmtCountdown(65_000)).toBe('1:05');
    expect(fmtCountdown(3_725_000)).toBe('1:02:05');
    expect(fmtGearVal('atk', 0.12)).toBe('+12%');
    expect(fmtGearVal('spd', 7)).toBe('+7');
  });
  it('applyDailyLogin increments login_days once per UTC day', () => {
    const base = newSave('acc_x', 'x', 5 * day + 1000, []);
    const s1 = applyDailyLogin(base, 5 * day + 2000, ['daily_login']);
    expect(s1.quests.counters['login_days']).toBe(1);
    expect(applyDailyLogin(s1, 5 * day + 9000, ['daily_login'])).toBe(s1);
    const s2 = applyDailyLogin(s1, 6 * day + 10, ['daily_login']);
    expect(s2.quests.counters['login_days']).toBe(2);
    expect(s2.quests.counters['daily:login_days']).toBe(1);
  });
  it('bonds: active only when all members are in the squad; percent -> fraction', () => {
    const b = pack.bonds[0];
    expect(activeBonds(pack.bonds, b.heroIds.slice(1))).not.toContain(b);
    const act = activeBonds(pack.bonds, b.heroIds);
    expect(act).toContain(b);
    const bonus = bondBonus([b]);
    for (const [k, v] of Object.entries(b.bonus)) expect(bonus[k as keyof typeof bonus]).toBeCloseTo((v as number) / 100);
  });
  it('filterSortHeroes filters and sorts by power desc', () => {
    const ids = pack.heroes.filter((h) => h.rarity === 'common').slice(0, 6).map((h) => h.id);
    const save = newSave('acc_y', 'y', 0, ids);
    const rows = heroRows(save, (id) => pack.heroes.find((h) => h.id === id));
    const sorted = filterSortHeroes(rows, {}, 'power');
    for (let i = 1; i < sorted.length; i++) expect(sorted[i - 1].power).toBeGreaterThanOrEqual(sorted[i].power);
    const el = sorted[0].def.element;
    expect(filterSortHeroes(rows, { element: el }, 'level').every((r) => r.def.element === el)).toBe(true);
    expect(claimableCount(createEmptySave('z', 'z', 0), pack.quests)).toBe(0);
  });
  it('quipFor prefers quips naming the hero, else any', () => {
    expect(quipFor('Wick the Moth', () => 0, ['Hesper: hi', 'Wick: hello'])).toBe('Wick: hello');
    expect(quipFor('Nobody', () => 0.99, ['a', 'b'])).toBe('b');
  });
});
