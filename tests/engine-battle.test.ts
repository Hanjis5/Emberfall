import { describe, expect, it } from 'vitest';
import { createBattle, elementMultiplier, getActiveUnit, getLegalSkills, performAction, runToEnd, stepTurn, applyStatus } from '../src/engine/battle';
import type { Battle } from '../src/engine/types';
import type { Effect, StatusId } from '../src/core/types';
import { basic, enemy, hero, member, seeded, skill } from './engine-fixtures';

const mk = (heroes: ReturnType<typeof hero>[], waves: ReturnType<typeof enemy>[][], opts: Partial<Parameters<typeof createBattle>[2]> = {}) =>
  createBattle(heroes.map(h => member(h)), waves, { rng: seeded(7), ...opts });
const types = (b: Battle) => b.events.map(e => e.type);

describe('battle core', () => {
  it('element triangle', () => {
    expect(elementMultiplier('ember', 'verdant')).toBe(1.25);
    expect(elementMultiplier('verdant', 'ember')).toBe(0.75);
    expect(elementMultiplier('tide', 'ember')).toBe(1.25);
    expect(elementMultiplier('umbra', 'radiant')).toBe(1.25);
    expect(elementMultiplier('radiant', 'umbra')).toBe(1.25);
    expect(elementMultiplier('ember', 'ember')).toBe(1);
  });
  it('wins multi-wave battle deterministically', () => {
    const run = () => {
      const b = mk([hero('a', { s: { atk: 400 } }), hero('b', { s: { atk: 400 } })],
        [[enemy('e1'), enemy('e2')], [enemy('boss', { boss: true, s: { hp: 3000 } })]]);
      return { b, r: runToEnd(b) };
    };
    const { b, r } = run();
    expect(r.victory).toBe(true); expect(r.wavesCleared).toBe(2); expect(r.bossesDefeated).toBe(1);
    expect(types(b)).toContain('wave_clear'); expect(types(b).filter(t => t === 'wave_start')).toHaveLength(2);
    expect(types(b).at(-1)).toBe('victory');
    expect(JSON.stringify(run().b.events)).toBe(JSON.stringify(b.events));
    const dmg = b.events.find(e => e.type === 'damage');
    expect(dmg && 'crit' in dmg).toBe(true);
  });
  it('loses to overwhelming enemies', () => {
    const b = mk([hero('a')], [[enemy('e1', { s: { atk: 5000, spd: 200 } })]]);
    const r = runToEnd(b);
    expect(r.victory).toBe(false); expect(r.reason).toBe('wipe'); expect(types(b)).toContain('defeat');
  });
  it('godMode keeps players alive; stalemate cap gives defeat', () => {
    const b = mk([hero('a', { s: { atk: 1 } })], [[enemy('e1', { s: { atk: 5000, hp: 1e9 } })]], { godMode: true, maxTurns: 30 });
    const r = runToEnd(b);
    expect(b.players[0]!.alive).toBe(true);
    expect(r.victory).toBe(false); expect(r.reason).toBe('stalemate');
  });
  it('faster units act more often', () => {
    const b = mk([hero('a', { s: { spd: 200, atk: 1 } })], [[enemy('e', { s: { spd: 100, hp: 1e9, atk: 1 } })]], { maxTurns: 30 });
    runToEnd(b);
    const turns = b.events.filter(e => e.type === 'turn_start');
    const a = turns.filter(e => e.type === 'turn_start' && e.unitId === 'u_a').length;
    expect(a).toBeGreaterThanOrEqual(19);
  });
});
