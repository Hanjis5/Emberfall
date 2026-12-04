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
