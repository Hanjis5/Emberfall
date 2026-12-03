import { describe, expect, it } from 'vitest';
import { ENERGY_BASE_CAP, ENERGY_REGEN_MS, ITEM, applyReward, ascendHero, claimQuest, completeStage, dailyReset, equip, getCounter, grantXpToSquad,
  levelUpHero, newSave, performSummon, regenEnergy, rollGear, spendEnergy, startOfUtcDay, starUpHero, startStage, syncQuests, unequip, DAY_MS } from '../src/engine/rewards';
import { computeStats } from '../src/engine/stats';
import type { Quest, Stage } from '../src/core/types';
import type { BattleResult } from '../src/engine/types';
import { hero, seeded } from './engine-fixtures';

const T0 = Date.UTC(2026, 0, 10, 15, 0, 0);
const save = () => newSave('acc', 'Tester', T0, ['h1', 'h2', 'h3', 'h4', 'h5']);
const win: BattleResult = { victory: true, turns: 10, wavesCleared: 2, totalWaves: 2, survivors: [], deaths: 0, bossesDefeated: 1 };
const stage: Stage = { id: 's1', chapter: 1, index: 1, name: 'S', energy: 6, waves: [], recommendedPower: 1,
  firstClear: { items: [{ kind: 'gold', amount: 1000 }, { kind: 'diamonds', amount: 50 }, { kind: 'hero', defId: 'h1' }] },
  repeat: { items: [{ kind: 'gold', amount: 100 }] } };

describe('newSave', () => {
  it('generous start', () => {
    const s = save();
    expect(s.currencies).toEqual({ gold: 5000, diamonds: 600 });
    expect(s.energy.value).toBe(100); expect(s.squad).toHaveLength(4); expect(s.heroes).toHaveLength(5);
    expect(getCounter(s, ITEM.scrollPremium)).toBe(2);
  });
});

describe('applyReward', () => {
  it('grants every kind immutably', () => {
    const s = save(); const frozen = JSON.stringify(s);
    const r = applyReward(s, { items: [{ kind: 'gold', amount: 10 }, { kind: 'diamonds', amount: 5 }, { kind: 'hero_xp', amount: 7 }, { kind: 'shards', amount: 3 },
      { kind: 'summon_scroll', tier: 'premium', amount: 2 }, { kind: 'summon_scroll', tier: 'standard', amount: 1 },
      { kind: 'gear', slot: 'weapon', rarity: 'rare' }, { kind: 'hero', defId: 'newbie' }, { kind: 'hero', defId: 'h1' }] }, seeded(1));
    expect(JSON.stringify(s)).toBe(frozen);
    expect(r.save.currencies).toEqual({ gold: 5010, diamonds: 605 });
    expect(getCounter(r.save, ITEM.heroXp)).toBe(1007);
    expect(getCounter(r.save, ITEM.scrollPremium)).toBe(4);
    expect(r.save.gear).toHaveLength(1);
    expect(r.save.heroes.some(h => h.defId === 'newbie')).toBe(true);
    expect(r.grants.at(-1)!.duplicateShards).toBeGreaterThan(0);
    expect(getCounter(r.save, ITEM.shards)).toBe(3 + r.grants.at(-1)!.duplicateShards!);
  });
});

describe('gear', () => {
  it('rolls by slot/rarity with subs and sets', () => {
    const g = rollGear('weapon', 'ultra_rare', seeded(3));
    expect(g.main.stat).toBe('atk'); expect(g.subs).toHaveLength(4); expect(g.set).toBeTruthy();
    expect(new Set(g.subs.map(x => x.stat + (x.value < 1 ? '%' : ''))).size).toBe(4);
    expect(rollGear('boots', 'common', seeded(3)).subs).toHaveLength(1);
    expect(rollGear('weapon', 'ultra_rare', seeded(3)).main.value).toBeGreaterThan(rollGear('weapon', 'common', seeded(3)).main.value);
  });
  it('equip/unequip moves gear between heroes and boosts stats', () => {
    let s = applyReward(save(), { items: [{ kind: 'gear', slot: 'weapon', rarity: 'rare' }] }, seeded(2)).save;
    const gu = s.gear[0]!.uid;
    let r = equip(s, 'h_start1', gu); expect(r.ok).toBe(true); s = r.save;
    expect(s.heroes[0]!.equipment.weapon).toBe(gu);
    expect(getCounter(s, 'gear_equipped')).toBe(1);
    const d = hero('h1');
    expect(computeStats(d, s.heroes[0]!, [s.gear[0]!]).atk).toBeGreaterThan(computeStats(d, s.heroes[0]!).atk);
    s = equip(s, 'h_start2', gu).save;
    expect(s.heroes[0]!.equipment.weapon).toBeUndefined(); expect(s.heroes[1]!.equipment.weapon).toBe(gu);
    s = unequip(s, 'h_start2', 'weapon').save;
    expect(s.heroes[1]!.equipment.weapon).toBeUndefined();
    expect(equip(s, 'nope', gu).ok).toBe(false);
  });
});

describe('energy', () => {
  it('regens 1 per 3 minutes, capped', () => {
    expect(regenEnergy({ value: 10, updatedAt: 0 }, 3 * ENERGY_REGEN_MS + 1000)).toEqual({ value: 13, updatedAt: 3 * ENERGY_REGEN_MS });
    expect(regenEnergy({ value: 10, updatedAt: 0 }, 1000 * ENERGY_REGEN_MS).value).toBe(ENERGY_BASE_CAP);
    expect(regenEnergy({ value: 10, updatedAt: 0 }, ENERGY_REGEN_MS - 1).value).toBe(10);
  });
  it('spend', () => {
    expect(spendEnergy({ value: 5, updatedAt: 0 }, 6, 0).ok).toBe(false);
    const r = spendEnergy({ value: 100, updatedAt: 0 }, 20, 5000);
    expect(r.ok).toBe(true); expect(r.energy).toEqual({ value: 80, updatedAt: 5000 });
    const r2 = spendEnergy({ value: 5, updatedAt: 0 }, 6, ENERGY_REGEN_MS);
    expect(r2.ok).toBe(true); expect(r2.energy.value).toBe(0);
  });
  it('startStage spends and counts', () => {
    const r = startStage(save(), stage, T0);
    expect(r.ok && r.save.energy.value).toBe(94); expect(getCounter(r.save, 'energy_spent')).toBe(6);
    expect(startStage({ ...save(), energy: { value: 1, updatedAt: T0 } }, stage, T0).ok).toBe(false);
  });
});

describe('stages and quests', () => {
  it('first clear vs repeat, progress, counters, xp', () => {
    const a = completeStage(save(), stage, win, seeded(1), { now: T0, isFinalStage: true });
    expect(a.firstClear).toBe(true); expect(a.stars).toBe(3);
    expect(a.save.currencies.gold).toBe(6000); expect(a.save.currencies.diamonds).toBe(650);
    expect(a.save.progress.chapterUnlocked).toBe(2); expect(a.save.progress.clearedStages.s1).toBe(3);
    expect(getCounter(a.save, 'battles_won')).toBe(1); expect(getCounter(a.save, 'bosses_defeated')).toBe(1);
    expect(getCounter(a.save, 'chapter_cleared')).toBe(1); expect(getCounter(a.save, 'daily:stages_cleared')).toBe(1);
    expect(a.save.heroes[0]!.xp + a.save.heroes[0]!.level).toBeGreaterThan(1);
    const b = completeStage(a.save, stage, { ...win, deaths: 2 }, seeded(1), { now: T0, isFinalStage: true });
    expect(b.firstClear).toBe(false); expect(b.save.currencies.gold).toBe(6100); expect(b.save.currencies.diamonds).toBe(650);
    expect(b.save.progress.clearedStages.s1).toBe(3);
    const lose = completeStage(a.save, stage, { ...win, victory: false }, seeded(1));
    expect(lose.save).toBe(a.save);
  });
  it('grantXpToSquad levels up and counts', () => {
    const r = grantXpToSquad(save(), 1000);
    expect(r.levelUps.length).toBe(4); expect(getCounter(r.save, 'hero_level_up')).toBeGreaterThanOrEqual(4);
    expect(r.save.heroes[4]!.level).toBe(1);
  });
  const q: Quest = { id: 'daily_win', kind: 'daily', title: '', desc: '', goal: { metric: 'battles_won', target: 2 }, reward: { items: [{ kind: 'diamonds', amount: 20 }] } };
  it('claimQuest requires completion and prevents double claim', () => {
    let s = save();
    expect(claimQuest(s, q, seeded(1)).ok).toBe(false);
    s = completeStage(completeStage(s, stage, win, seeded(1)).save, stage, win, seeded(1)).save;
    expect(syncQuests(s, [q]).quests.completed).toContain('daily_win');
    const c = claimQuest(s, q, seeded(1));
    expect(c.ok).toBe(true); expect(c.save.currencies.diamonds).toBe(s.currencies.diamonds + 20);
    expect(claimQuest(c.save, q, seeded(1)).ok).toBe(false);
  });
  it('dailyReset clears daily counters/claims once per UTC day', () => {
    let s = completeStage(completeStage(save(), stage, win, seeded(1)).save, stage, win, seeded(1)).save;
    s = claimQuest(s, q, seeded(1)).save;
    expect(dailyReset(s, T0 + 1000)).toBe(s);
    const r = dailyReset(s, T0 + DAY_MS);
    expect(r.quests.claimed).not.toContain('daily_win');
    expect(getCounter(r, 'daily:battles_won')).toBe(0);
    expect(getCounter(r, 'battles_won')).toBe(2);
    expect(r.quests.dailyResetAt).toBe(startOfUtcDay(T0 + DAY_MS));
    expect(dailyReset(r, T0 + DAY_MS + 5)).toBe(r);
  });
});

describe('progression and summon payment', () => {
  it('level up costs gold + hero_xp; star up costs shards; ascend', () => {
    let s = save();
    const r = levelUpHero(s, 'h_start1');
    expect(r.ok).toBe(true); expect(r.save.heroes[0]!.level).toBe(2); expect(r.save.currencies.gold).toBeLessThan(5000);
    expect(levelUpHero({ ...s, currencies: { gold: 0, diamonds: 0 } }, 'h_start1').ok).toBe(false);
    expect(starUpHero(s, 'h_start1').ok).toBe(false);
    s = applyReward(s, { items: [{ kind: 'shards', amount: 100 }] }, seeded(1)).save;
    const st = starUpHero(s, 'h_start1');
    expect(st.ok && st.save.heroes[0]!.stars).toBe(2);
    expect(ascendHero(s, 'h_start1').ok).toBe(false);
    const hi = { ...s, currencies: { gold: 50000, diamonds: 0 }, heroes: s.heroes.map(h => ({ ...h, level: 50 })) };
    const asc = ascendHero(hi, 'h_start1');
    expect(asc.ok && asc.save.heroes[0]!.ascension).toBe(1);
  });
  it('performSummon uses scrolls then diamonds, adds heroes, updates pity', () => {
    const pool = [hero('p1', { rarity: 'common' }), hero('p2', { rarity: 'rare' })];
    const s = save();
    const r = performSummon(s, 'premium', 3, pool, seeded(4), T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(getCounter(r.save, ITEM.scrollPremium)).toBe(0);
    expect(r.save.currencies.diamonds).toBe(600 - 300);
    expect(r.save.summon.totalSummons).toBe(3); expect(getCounter(r.save, 'summons_done')).toBe(3);
    expect(r.save.heroes.length).toBeGreaterThan(5);
    expect(performSummon({ ...s, currencies: { gold: 0, diamonds: 0 } }, 'standard', 10, pool, seeded(1), T0).ok).toBe(false);
  });
});
