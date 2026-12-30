import { describe, expect, it } from 'vitest';
import { buildBundledPack } from '../src/services/content';
import { createBattle } from '../src/engine/battle';
import { mulberry32 } from '../src/core/rng';
import { activeBondsFor, bondStatBonus, eliteStage, findStageById, mergeItems, parseLine, powerTone, stageOpen, chaptersLit } from '../src/ui/screens/shared/game';
import { attackStyleFor, compactNum, effectiveSpeed, nextSpeed, predictQueue } from '../src/ui/screens/shared/battleView';
import { makeSave } from './services-fixtures';

const pack = buildBundledPack();

describe('ui-b helpers', () => {
  it('parses dialogue speakers', () => {
    expect(parseLine('Wick: "Hello there."')).toEqual({ speaker: 'Wick', text: 'Hello there.' });
    expect(parseLine('The road is long.')).toEqual({ text: 'The road is long.' });
  });
  it('merges reward items', () => {
    const m = mergeItems([{ kind: 'gold', amount: 5 }, { kind: 'gold', amount: 7 }, { kind: 'summon_scroll', tier: 'premium', amount: 1 }, { kind: 'summon_scroll', tier: 'standard', amount: 1 }]);
    expect(m).toHaveLength(3);
    expect(m[0]).toEqual({ kind: 'gold', amount: 12 });
  });
  it('bonds convert percents to fractions', () => {
    const b = pack.bonds[1];
    const act = activeBondsFor(b.heroIds, pack.bonds);
    expect(act.map((x) => x.id)).toContain(b.id);
    expect(bondStatBonus([b]).def).toBeCloseTo(0.06);
  });
  it('builds 6 elite stages and gates them', () => {
    for (let i = 1; i <= 6; i++) { const s = eliteStage(i, pack); expect(s?.waves.at(-1)).toHaveLength(1); expect(findStageById(`elite_${i}`, pack)?.id).toBe(`elite_${i}`); }
    const s1 = eliteStage(1, pack)!;
    const save = makeSave('a', { progress: { clearedStages: {}, chapterUnlocked: 1 } });
    expect(stageOpen(save, s1, pack.chapters)).toBe(false);
    const boss = pack.chapters[0].stages.find((x) => x.index === 10)!;
    expect(stageOpen({ ...save, progress: { clearedStages: { [boss.id]: 1 }, chapterUnlocked: 2 } }, s1, pack.chapters)).toBe(true);
    expect(chaptersLit(save, pack.chapters)).toBe(0);
  });
  it('stage gating is sequential', () => {
    const save = makeSave('a');
    const [s1, s2] = pack.chapters[0].stages;
    expect(stageOpen(save, s1, pack.chapters)).toBe(true);
    expect(stageOpen(save, s2, pack.chapters)).toBe(false);
  });
  it('power tone and speed helpers', () => {
    expect(powerTone(100, 100)).toBe('ok'); expect(powerTone(85, 100)).toBe('warn'); expect(powerTone(10, 100)).toBe('bad');
    expect(nextSpeed(3)).toBe(1); expect(effectiveSpeed(2, 0)).toBe(2); expect(effectiveSpeed(3, 2)).toBe(6);
    expect(compactNum(12345)).toBe('12.3k');
  });
  it('predicts a queue of alive units', () => {
    const hero = pack.heroes[0];
    const b = createBattle([{ def: hero, inst: { uid: 'h1', defId: hero.id, level: 1, stars: 1, xp: 0, ascension: 0, equipment: {}, acquiredAt: 0 } }], [[pack.enemies[0]]], { rng: mulberry32(1) });
    const q = predictQueue(b, 6);
    expect(q).toHaveLength(6);
    expect(new Set(q)).toEqual(new Set(['h1', b.enemies[0].id]));
  });
  it('classifies attack styles by hero weapon, enemy role, and support intent', () => {
    expect(attackStyleFor('sword', 'striker', false)).toBe('melee');
    expect(attackStyleFor('axe', 'warden', false)).toBe('melee');
    expect(attackStyleFor('dagger', 'striker', false)).toBe('melee');
    expect(attackStyleFor('spear', 'warden', false)).toBe('melee');
    expect(attackStyleFor('bow', 'ranger', false)).toBe('ranged');
    expect(attackStyleFor('staff', 'mystic', false)).toBe('caster');
    expect(attackStyleFor('orb', 'mystic', false)).toBe('caster');
    expect(attackStyleFor('tome', 'mystic', false)).toBe('caster');
    expect(attackStyleFor('', 'ranger', false)).toBe('ranged');
    expect(attackStyleFor('', 'mystic', false)).toBe('caster');
    expect(attackStyleFor('', 'support', false)).toBe('support');
    expect(attackStyleFor('', 'warden', false)).toBe('melee');
    expect(attackStyleFor('', 'striker', false)).toBe('melee');
    expect(attackStyleFor('sword', 'warden', true)).toBe('support');
    expect(attackStyleFor('staff', 'mystic', true)).toBe('support');
  });
});
