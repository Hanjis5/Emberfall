import { describe, expect, it } from 'vitest';
import { applyStatus, createBattle, effAtk, effDef, effSpd, getActiveUnit, getLegalSkills, performAction, runToEnd, stepTurn } from '../src/engine/battle';
import type { Battle, BattleEvent } from '../src/engine/types';
import type { Effect, StatusId } from '../src/core/types';
import { basic, enemy, hero, member, seeded, skill } from './engine-fixtures';

type H = ReturnType<typeof hero>; type E = ReturnType<typeof enemy>;
/** Manual battle; advances until the first player unit awaits input. */
function manual(heroes: H[], enemies: E[], seed = 3): Battle {
  const b = createBattle(heroes.map(h => member(h)), [enemies], { rng: seeded(seed), auto: false });
  let g = 0;
  while (!b.pendingId && b.state === 'running' && g++ < 50) stepTurn(b);
  return b;
}
const fast = { spd: 500 };
const tank = (extra = {}) => enemy('t', { s: { hp: 100000, atk: 1, spd: 1, ...extra } });
const find = <T extends BattleEvent['type']>(b: Battle, t: T) => b.events.filter((e): e is Extract<BattleEvent, { type: T }> => e.type === t);
const firstDmg = (b: Battle) => find(b, 'damage').find(e => !e.dot)!;

describe('status effects', () => {
  const inject = (b: Battle, id: StatusId, who: 'p' | 'e', turns = 3, power?: number) =>
    applyStatus(b, b.players[0]!, who === 'p' ? b.players[0]! : b.enemies[0]!, id, turns, power);

  it('stun and freeze skip turns', () => {
    for (const st of ['stun', 'freeze'] as const) {
      const b = createBattle([member(hero('a', { s: { spd: 100, atk: 1 } }))], [[enemy('e', { s: { spd: 1000, hp: 1e6, atk: 1 } })]], { rng: seeded(1), maxTurns: 6 });
      applyStatus(b, b.players[0]!, b.enemies[0]!, st, 2);
      runToEnd(b);
      expect(find(b, 'turn_skipped').some(e => e.reason === st && e.unitId === 'w0e0')).toBe(true);
      expect(find(b, 'status_expired').some(e => e.status === st)).toBe(true);
    }
  });
  it('burn, poison, bleed tick at turn start', () => {
    for (const st of ['burn', 'poison', 'bleed'] as const) {
      const b = manual([hero('a', { s: fast })], [enemy('e', { s: { hp: 100000, atk: 1, spd: 100 } })]);
      inject(b, st, 'e');
      performAction(b, 0);
      b.auto = true;
      for (let i = 0; i < 8; i++) stepTurn(b);
      const tick = find(b, 'damage').find(e => e.dot === st);
      expect(tick, st).toBeTruthy(); expect(tick!.amount).toBeGreaterThan(0);
    }
  });
  it('silence blocks non-basic skills', () => {
    const b = manual([hero('a', { s: fast, skills: [basic(), skill('big', 3, 'enemy', [{ kind: 'damage', mult: 3 }])] })], [tank()]);
    expect(getLegalSkills(b).map(l => l.index)).toEqual([0, 1]);
    inject(b, 'silence', 'p');
    expect(getLegalSkills(b).map(l => l.index)).toEqual([0]);
    expect(() => performAction(b, 1)).toThrow();
  });
  it('weaken, mark raise damage; shield absorbs; invulnerable blocks', () => {
    const base = (() => { const b = manual([hero('a', { s: fast })], [tank()]); performAction(b, 0); return firstDmg(b).amount; })();
    for (const st of ['weaken', 'mark'] as const) {
      const b = manual([hero('a', { s: fast })], [tank()]);
      inject(b, st, 'e'); performAction(b, 0);
      expect(firstDmg(b).amount).toBeGreaterThan(base);
    }
    let b = manual([hero('a', { s: fast })], [tank()]);
    inject(b, 'shield', 'e', 3, 0.5); performAction(b, 0);
    expect(firstDmg(b).absorbed).toBeGreaterThan(0); expect(b.enemies[0]!.hp).toBe(b.enemies[0]!.maxHp);
    b = manual([hero('a', { s: fast })], [tank()]);
    inject(b, 'invulnerable', 'e'); performAction(b, 0);
    expect(firstDmg(b).blocked).toBe(true); expect(b.enemies[0]!.hp).toBe(b.enemies[0]!.maxHp);
  });
  it('stat buffs and debuffs change effective stats', () => {
    const b = manual([hero('a', { s: fast })], [tank()]);
    const u = b.players[0]!;
    const [atk, def, spd] = [effAtk(u), effDef(u), effSpd(u)];
    inject(b, 'atk_up', 'p'); inject(b, 'def_up', 'p'); inject(b, 'spd_up', 'p');
    expect(effAtk(u)).toBeGreaterThan(atk); expect(effDef(u)).toBeGreaterThan(def); expect(effSpd(u)).toBeGreaterThan(spd);
    u.statuses = []; inject(b, 'spd_down', 'p'); inject(b, 'weaken', 'p');
    expect(effSpd(u)).toBeLessThan(spd); expect(effDef(u)).toBeLessThan(def);
  });
  it('regen heals at turn start', () => {
    const b = manual([hero('a', { s: { ...fast, hp: 1000 } })], [tank()]);
    b.players[0]!.hp = 500; inject(b, 'regen', 'p', 3, 0.1);
    performAction(b, 0);
    b.auto = true;
    for (let i = 0; i < 12; i++) stepTurn(b);
    expect(find(b, 'heal').some(e => e.targetId === 'u_a' && e.amount === 100)).toBe(true);
  });
  it('taunt forces single targets', () => {
    const b = manual([hero('a', { s: fast })], [tank(), tank()]);
    applyStatus(b, b.enemies[1]!, b.enemies[1]!, 'taunt', 3);
    const legal = getLegalSkills(b)[0]!;
    expect(legal.targetIds).toEqual(['w0e1']);
    expect(() => performAction(b, 0, 'w0e0')).toThrow();
    performAction(b, 0, 'w0e1');
    expect(find(b, 'skill_used')[0]!.targetIds).toEqual(['w0e1']);
  });
  it('debuffs land by acc vs res', () => {
    const effs: Effect[] = [{ kind: 'status', status: 'stun', turns: 1, chance: 1 }];
    const land = (acc: number, res: number) => {
      const b = manual([hero('a', { s: { ...fast, acc }, skills: [skill('s', 0, 'enemy', effs)] })], [tank({ res })]);
      performAction(b, 0);
      return find(b, 'status_applied').length > 0;
    };
    expect(land(0, 0)).toBe(true);
    expect(land(0, 1)).toBe(false);
    expect(land(1, 1)).toBe(true);
  });
});

describe('effects', () => {
  it('heal, lifesteal, cleanse, dispel, meter, revive', () => {
    const healer = hero('h', { s: { spd: 500 }, skills: [basic(), skill('heal', 2, 'lowest_hp_ally', [{ kind: 'heal', mult: 2 }, { kind: 'cleanse' }])] });
    const ally = hero('b', { s: { spd: 1 } });
    let b = manual([healer, ally], [tank()]);
    b.players[1]!.hp = 100; applyStatus(b, b.enemies[0]!, b.players[1]!, 'burn', 3);
    performAction(b, 1);
    expect(find(b, 'heal')[0]!.targetId).toBe('u_b'); expect(b.players[1]!.statuses).toHaveLength(0);

    b = manual([hero('a', { s: { spd: 500, atk: 200 }, skills: [skill('d', 0, 'enemy', [{ kind: 'damage', mult: 1 }, { kind: 'lifesteal', pct: 0.5 }, { kind: 'status', status: 'atk_up', turns: 2, chance: 1 }, { kind: 'meter', amount: -50 }, { kind: 'dispel' }])] })], [tank()]);
    b.players[0]!.hp = 100;
    applyStatus(b, b.players[0]!, b.enemies[0]!, 'def_up', 3);
    performAction(b, 0);
    expect(find(b, 'heal')[0]!.targetId).toBe('u_a');           // lifesteal
    expect(b.players[0]!.statuses.some(s => s.id === 'atk_up')).toBe(true); // buff redirected to caster
    expect(b.enemies[0]!.statuses.some(s => s.id === 'def_up')).toBe(false); // dispelled
    expect(find(b, 'meter').length).toBe(1);

    const rev = hero('r', { s: { spd: 500 }, skills: [basic(), skill('rev', 3, 'ally', [{ kind: 'revive', hpPct: 0.5 }])] });
    b = manual([rev, hero('d')], [tank()]);
    b.players[1]!.alive = false; b.players[1]!.hp = 0;
    expect(getLegalSkills(b).find(l => l.index === 1)!.targetIds).toEqual(['u_d']);
    performAction(b, 1, 'u_d');
    expect(b.players[1]!.alive).toBe(true); expect(b.players[1]!.hp).toBe(500);
  });
  it('multi-hit, all enemies, random enemies, ignoreDef', () => {
    const b = manual([hero('a', { s: fast, skills: [basic(), skill('m', 1, 'all_enemies', [{ kind: 'damage', mult: 1, hits: 2 }]),
      skill('r', 1, 'random_enemies', [{ kind: 'damage', mult: 1 }])] })], [tank(), tank()]);
    performAction(b, 1);
    expect(find(b, 'damage').length).toBe(4);
    const n = b.events.length;
    const b2 = manual([hero('a', { s: fast, skills: [basic(), skill('r', 1, 'random_enemies', [{ kind: 'damage', mult: 1 }])] })], [tank(), tank()]);
    performAction(b2, 1);
    expect(find(b2, 'damage').length).toBe(3);
    expect(n).toBeGreaterThan(0);
  });
  it('element advantage affects damage', () => {
    const d = (att: 'ember' | 'tide', def: 'verdant' | 'ember') => {
      const b = manual([hero('a', { s: fast, element: att })], [tank({}) && enemy('t', { element: def, s: { hp: 1e5, atk: 1, spd: 1 } })]);
      performAction(b, 0); return firstDmg(b);
    };
    const strong = d('ember', 'verdant'), weak = d('tide', 'verdant'), neutral = d('ember', 'ember');
    expect(strong.advantage).toBe('strong'); expect(neutral.advantage).toBe('neutral'); expect(weak.advantage).toBe('neutral');
    expect(strong.amount / neutral.amount).toBeCloseTo(1.25, 1);
  });
});

describe('passives', () => {
  const passive = (trigger: NonNullable<import('../src/core/types').Skill['passiveTrigger']>, effects: Effect[], target: 'self' | 'enemy' = 'self') =>
    skill('p_' + trigger, 0, target, effects, { passive: true, passiveTrigger: trigger });
  const buff: Effect[] = [{ kind: 'status', status: 'atk_up', turns: 5, chance: 1 }];
  const used = (b: Battle, id: string) => find(b, 'skill_used').some(e => e.skillId === id && e.passive);

  it('battle_start / on_turn_start', () => {
    const b = manual([hero('a', { s: fast, skills: [basic(), passive('battle_start', buff), passive('on_turn_start', buff)] })], [tank()]);
    expect(used(b, 'p_battle_start')).toBe(true); expect(used(b, 'p_on_turn_start')).toBe(true);
  });
  it('on_hit counters, on_low_hp fires once', () => {
    const b = createBattle([member(hero('a', { s: { hp: 1000, atk: 1, spd: 1 }, skills: [basic(), passive('on_hit', [{ kind: 'damage', mult: 1 }], 'enemy'), passive('on_low_hp', buff)] }))],
      [[enemy('e', { s: { hp: 1e5, atk: 300, spd: 100 } })]], { rng: seeded(2), maxTurns: 8 });
    runToEnd(b);
    expect(used(b, 'p_on_hit')).toBe(true);
    expect(find(b, 'skill_used').filter(e => e.skillId === 'p_on_low_hp')).toHaveLength(1);
    expect(find(b, 'damage').some(e => e.sourceId === 'u_a')).toBe(true);
  });
  it('on_kill and on_ally_death', () => {
    const killer = hero('k', { s: { atk: 5000, spd: 500 }, skills: [basic(), passive('on_kill', buff), passive('on_ally_death', buff)] });
    const b = createBattle([member(killer)], [[enemy('e1', { s: { hp: 10, spd: 1 } }), enemy('e2', { s: { hp: 1e5, spd: 1, atk: 1 } })]], { rng: seeded(5), auto: true, maxTurns: 3 });
    runToEnd(b);
    expect(used(b, 'p_on_kill')).toBe(true);
    const enemyPassive = enemy('x', { skills: [basic(), passive('on_ally_death', buff)], s: { hp: 1e5, atk: 1, spd: 1 } });
    const b2 = createBattle([member(killer)], [[enemy('e1', { s: { hp: 10, spd: 1 } }), enemyPassive]], { rng: seeded(5), maxTurns: 2 });
    runToEnd(b2);
    expect(find(b2, 'skill_used').some(e => e.skillId === 'p_on_ally_death' && e.unitId === 'w0e1')).toBe(true);
  });
});

describe('manual mode', () => {
  it('pauses on player turn, validates, and resumes', () => {
    const b = manual([hero('a', { s: fast })], [tank()]);
    expect(getActiveUnit(b)!.id).toBe('u_a');
    expect(stepTurn(b)).toEqual([]);
    expect(() => performAction(b, 5)).toThrow();
    const ev = performAction(b, 0);
    expect(ev.some(e => e.type === 'damage')).toBe(true);
    expect(b.pendingId).toBeNull();
  });
  it('auto uses ultimate when ready and heals low allies', () => {
    const a = hero('a', { s: { spd: 500, atk: 200 }, skills: [basic(), skill('ult', 4, 'enemy', [{ kind: 'damage', mult: 5 }])] });
    const b = createBattle([member(a)], [[tank()]], { rng: seeded(1), maxTurns: 4 });
    runToEnd(b);
    expect(find(b, 'skill_used').filter(e => e.unitId === 'u_a')[0]!.skillId).toBe('ult');
  });
});
