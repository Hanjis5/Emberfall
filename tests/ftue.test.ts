import { describe, expect, it } from 'vitest';
import { evaluateFtue, isUnlocked, markSquadDone, skipFtue, unlockedSet, ftueStep } from '../src/engine/ftue';
import { newSave } from '../src/engine/rewards';

const fresh = () => newSave('acc', 'T', Date.UTC(2026, 0, 1), ['h1', 'h2', 'h3', 'h4', 'h5']);

describe('ftue', () => {
  it('new saves start at the fight with nothing unlocked', () => {
    const s = fresh();
    expect(ftueStep(s)).toBe('fight');
    expect(unlockedSet(s)).toEqual([]);
  });
  it('advances one step at a time from save facts', () => {
    let s = fresh();
    s = { ...s, progress: { ...s.progress, clearedStages: { a: { stars: 3, clears: 1 } } as never } };
    s = evaluateFtue(s); expect(ftueStep(s)).toBe('summon'); expect(isUnlocked(s, 'summon')).toBe(true); expect(isUnlocked(s, 'heroes')).toBe(false);
    s = evaluateFtue({ ...s, summon: { ...s.summon, totalSummons: 1 } }); expect(ftueStep(s)).toBe('squad');
    expect(evaluateFtue(s)).toBe(s);
    s = evaluateFtue(markSquadDone(s)); expect(ftueStep(s)).toBe('quest'); expect(isUnlocked(s, 'quests')).toBe(true);
    s = evaluateFtue({ ...s, quests: { ...s.quests, claimed: ['q'] } }); expect(ftueStep(s)).toBe('done');
    expect(isUnlocked(s, 'inbox')).toBe(true); expect(isUnlocked(s, 'shop')).toBe(false);
  });
  it('skip unlocks everything; legacy saves are unaffected', () => {
    expect(unlockedSet(skipFtue(fresh()))).toHaveLength(5);
    const legacy = { ...fresh(), flags: { isAdmin: false, tutorialDone: true } };
    expect(unlockedSet(legacy)).toHaveLength(5);
  });
});

import { createLocalEconomy } from '../src/services/economy';
import { FakeClock } from '../src/core/clock';
import { buildBundledPack } from '../src/services/content';
import { ITEM } from '../src/engine/rewards';

describe('skip tutorial path', () => {
  const content = buildBundledPack();
  const mk = () => createLocalEconomy({ clock: new FakeClock(1_000_000), content });
  const rank = { common: 0, uncommon: 1, rare: 2, ultra_rare: 3 } as const;
  const start = () => newSave('acc', 'T', 1_000_000, content.heroes.slice(0, 4).map((h) => h.id));

  it('a skipper keeps every unlock, the starter scrolls and gems, and the guaranteed Rare', () => {
    for (let seed = 0; seed < 25; seed++) {
      const s0 = skipFtue({ ...start(), accountId: `acc${seed}` });
      expect(unlockedSet(s0)).toHaveLength(5);
      expect(ftueStep(s0)).toBe('done');
      expect(s0.quests.counters[ITEM.scrollPremium]).toBeGreaterThanOrEqual(2);
      const r = mk().summon(s0, 'premium', 1, 'scroll');
      const pull = (r.txn.result as { pulls: { rarity: keyof typeof rank }[] }).pulls[0]!;
      expect(rank[pull.rarity]).toBeGreaterThanOrEqual(rank.rare);
      expect(r.save.flags.ftue?.rareGiven).toBe(true);
    }
  });
  it('a standard gold summon first does not eat the free Rare', () => {
    const s0 = skipFtue({ ...start(), currencies: { gold: 500_000, diamonds: 600 } });
    const a = mk().summon(s0, 'standard', 1, 'currency');
    expect(a.save.flags.ftue?.rareGiven).toBeFalsy();
    const b = mk().summon(a.save, 'premium', 1, 'scroll');
    const pull = (b.txn.result as { pulls: { rarity: keyof typeof rank }[] }).pulls[0]!;
    expect(rank[pull.rarity]).toBeGreaterThanOrEqual(rank.rare);
  });
  it('the free Rare is given once only, and only to tutorial or skipped saves', () => {
    const s0 = skipFtue(start());
    const a = mk().summon(s0, 'premium', 1, 'scroll');
    expect(a.save.flags.ftue?.rareGiven).toBe(true);
    const legacy = { ...start(), flags: { isAdmin: false, tutorialDone: true } };
    expect(mk().summon(legacy, 'premium', 1, 'scroll').save.flags.ftue).toBeUndefined();
  });
  it('skipping mid-tutorial after the first summon keeps the Rare flag logic intact', () => {
    let s = start();
    s = mk().summon(s, 'premium', 1, 'scroll').save;
    s = skipFtue(s);
    expect(s.flags.ftue?.rareGiven).toBe(true);
    expect(unlockedSet(s)).toHaveLength(5);
  });
});
