import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/rng';
import { chapters } from '../src/data/story/chapters';
import { enemies } from '../src/data/enemies';
import { allHeroes } from '../src/data/heroes';
import { allDungeonStages, BOSS_STAT_REF, BOSS_TIERS, BOSS_TRIAL, bossAttemptsLeft, bossTierFor, DUNGEON_TIERS, dungeonId, dungeonStage, dungeonUnlocked, GEAR_DUNGEONS, parseDungeonId, parseStageId, runBossTrial,
  settleBossTrial, startBossTrial, trialsUnlocked, variantId, variantStage, variantUnlocked } from '../src/engine/modes';
import { applyReward, completeStage, DAY_MS, enhanceCost, enhanceGear, GEAR_LEVEL_CAP, getCounter, ITEM, newSave, rollGear, salvageGear, startStage } from '../src/engine/rewards';
import { computeStats, setBonusFor } from '../src/engine/stats';
import { fight, starterIds, squadOf } from './engine-balance-sim';

const stages = chapters.flatMap(c => c.stages);
const t0 = Date.UTC(2026, 0, 5, 12);
const fresh = () => newSave('t', 'T', t0, starterIds(allHeroes, mulberry32(1)));
const win = { victory: true, turns: 5, wavesCleared: 2, totalWaves: 2, survivors: [], deaths: 0, bossesDefeated: 1 };

describe('Hard / Nightmare variants', () => {
  it('exist for all 60 stages, share the difficulty curve and cost more energy', () => {
    for (const s of stages) {
      const h = variantStage(s, 'hard'), n = variantStage(s, 'nightmare');
      expect(h.id).toBe(`${s.id}:h`); expect(n.id).toBe(`${s.id}:n`);
      expect(h.energy).toBeGreaterThan(s.energy); expect(n.energy).toBeGreaterThan(h.energy);
      expect(h.enemyLevel!).toBeGreaterThan(s.enemyLevel ?? 1); expect(n.enemyLevel!).toBeGreaterThan(h.enemyLevel!);
      expect(h.recommendedPower).toBeGreaterThan(s.recommendedPower); expect(n.recommendedPower).toBeGreaterThan(h.recommendedPower);
      expect(h.waves).toEqual(s.waves);
      expect(parseStageId(h.id)).toEqual({ baseId: s.id, difficulty: 'hard' }); expect(parseStageId(s.id).difficulty).toBe('normal');
    }
  });
  it('better drops: dust and shards on every clear, gear on stage 5 and bosses, small first-clear gems', () => {
    const s = stages.find(x => x.id === 'c1s5')!, boss = stages.find(x => x.id === 'c1s10')!;
    const h = variantStage(s, 'hard'), nb = variantStage(boss, 'nightmare');
    expect(h.repeat.items.some(i => i.kind === 'dust')).toBe(true);
    expect(h.repeat.items.some(i => i.kind === 'gear')).toBe(true);
    expect(variantStage(stages.find(x => x.id === 'c1s2')!, 'hard').repeat.items.some(i => i.kind === 'gear')).toBe(false);
    expect(nb.repeat.items.find(i => i.kind === 'gear')).toMatchObject({ rarity: 'ultra_rare' });
    const gems = (r: { items: { kind: string; amount?: number }[] }) => r.items.filter(i => i.kind === 'diamonds').reduce((a, i) => a + (i.amount ?? 0), 0);
    expect(gems(h.firstClear)).toBeLessThanOrEqual(3); expect(gems(nb.firstClear)).toBeLessThanOrEqual(10);
  });
  it('unlock in order and never count as chapter clears, boss kills or distinct stage clears', () => {
    let sv = fresh();
    expect(variantUnlocked(sv, 'c1s1', 'hard')).toBe(false);
    sv = completeStage(sv, stages[0]!, win, mulberry32(1), { now: t0 }).save;
    expect(variantUnlocked(sv, 'c1s1', 'hard')).toBe(true); expect(variantUnlocked(sv, 'c1s1', 'nightmare')).toBe(false);
    const before = { f: getCounter(sv, 'stages_first_cleared'), b: getCounter(sv, 'bosses_defeated'), c: getCounter(sv, 'chapter_cleared') };
    const hs = variantStage(stages[9]!, 'hard');
    sv = completeStage(sv, hs, win, mulberry32(2), { now: t0 }).save;
    expect(sv.progress.clearedStages[hs.id]).toBeGreaterThan(0);
    expect(getCounter(sv, 'stages_first_cleared')).toBe(before.f); expect(getCounter(sv, 'bosses_defeated')).toBe(before.b); expect(getCounter(sv, 'chapter_cleared')).toBe(before.c);
    expect(sv.progress.chapterUnlocked).toBe(1);
  });
});

describe('Gear dungeons', () => {
  it('five sets x five tiers, parseable ids, each drops one piece of its own set', () => {
    expect(allDungeonStages()).toHaveLength(GEAR_DUNGEONS.length * DUNGEON_TIERS);
    for (const d of GEAR_DUNGEONS) for (let t = 1; t <= DUNGEON_TIERS; t++) {
      const s = dungeonStage(d.set, t)!;
      expect(parseDungeonId(s.id)).toEqual({ set: d.set, tier: t });
      expect(s.repeat.items.filter(i => i.kind === 'gear_set')).toEqual([expect.objectContaining({ set: d.set })]);
      expect(s.repeat.items.some(i => i.kind === 'dust')).toBe(true);
      for (const w of s.waves) for (const id of w) expect(enemies.some(e => e.id === id), id).toBe(true);
    }
    expect(dungeonStage('ember_forged', 6)).toBeUndefined(); expect(parseDungeonId('dg:nope:1')).toBeNull();
    const tiers = Array.from({ length: 5 }, (_, i) => dungeonStage('tidal_veil', i + 1)!);
    for (let i = 1; i < 5; i++) { expect(tiers[i]!.energy).toBeGreaterThan(tiers[i - 1]!.energy); expect(tiers[i]!.recommendedPower).toBeGreaterThan(tiers[i - 1]!.recommendedPower); }
  });
  it('open after Chapter 2 and tier by tier', () => {
    let sv = fresh();
    expect(trialsUnlocked(sv)).toBe(false); expect(dungeonUnlocked(sv, 'ember_forged', 1)).toBe(false);
    sv = { ...sv, progress: { ...sv.progress, chapterUnlocked: 3 } };
    expect(dungeonUnlocked(sv, 'ember_forged', 1)).toBe(true); expect(dungeonUnlocked(sv, 'ember_forged', 2)).toBe(false);
    sv = { ...sv, progress: { ...sv.progress, clearedStages: { [dungeonId('ember_forged', 1)]: 3 } } };
    expect(dungeonUnlocked(sv, 'ember_forged', 2)).toBe(true); expect(dungeonUnlocked(sv, 'tidal_veil', 2)).toBe(false);
  });
  it('a clear grants gear of that set in some slot plus dust, and uses the normal energy path', () => {
    const st = dungeonStage('wild_thorn', 2)!;
    let sv = { ...fresh(), progress: { clearedStages: {}, chapterUnlocked: 3 } };
    const e0 = sv.energy.value;
    const paid = startStage(sv, st, t0); expect(paid.ok).toBe(true); if (paid.ok) sv = paid.save;
    expect(sv.energy.value).toBe(e0 - st.energy);
    const r = completeStage(sv, st, win, mulberry32(3), { now: t0 });
    const g = r.save.gear.at(-1)!;
    expect(g.set).toBe('wild_thorn'); expect(g.rarity).toBe('rare');
    expect(getCounter(r.save, ITEM.dust)).toBeGreaterThan(0);
  });
});

describe('Gear enhancement, salvage and set bonuses', () => {
  const withGear = (rarity: 'common' | 'rare' | 'ultra_rare' = 'rare') => {
    const g = rollGear('weapon', rarity, mulberry32(4), 'g_test');
    let sv = fresh(); sv = { ...sv, gear: [g], currencies: { ...sv.currencies, gold: 1_000_000 } };
    return { sv, g };
  };
  it('costs gold and dust, raises the level, and stops at the rarity cap', () => {
    let { sv, g } = withGear();
    const c = enhanceCost(g);
    expect(enhanceGear(sv, g.uid)).toMatchObject({ ok: false, reason: 'not_enough_dust' });
    sv = applyReward(sv, { items: [{ kind: 'dust', amount: 100000 }] }, mulberry32(1)).save;
    const r = enhanceGear(sv, g.uid); expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.save.gear[0]!.level).toBe(2); expect(r.save.currencies.gold).toBe(1_000_000 - c.gold); expect(getCounter(r.save, ITEM.dust)).toBe(100000 - c.dust);
    let s2 = sv; for (let i = 0; i < 50; i++) { const x = enhanceGear(s2, g.uid); if (!x.ok) { expect(x.reason).toBe('gear_max_level'); break; } s2 = x.save; }
    expect(s2.gear[0]!.level).toBe(GEAR_LEVEL_CAP.rare);
    expect(enhanceCost({ ...g, level: 5 }).gold).toBeGreaterThan(enhanceCost({ ...g, level: 2 }).gold);
  });
  it('enhanced gear is stronger', () => {
    const { g } = withGear(); const def = allHeroes[0]!;
    expect(computeStats(def, { level: 10, stars: 1 }, [{ ...g, level: 8 }]).atk + computeStats(def, { level: 10, stars: 1 }, [{ ...g, level: 8 }]).hp)
      .toBeGreaterThan(computeStats(def, { level: 10, stars: 1 }, [g]).atk + computeStats(def, { level: 10, stars: 1 }, [g]).hp);
  });
  it('salvage turns unworn gear into dust and refuses worn gear', () => {
    const { sv, g } = withGear('ultra_rare');
    const r = salvageGear(sv, g.uid); expect(r.ok).toBe(true); if (r.ok) { expect(r.save.gear).toHaveLength(0); expect(getCounter(r.save, ITEM.dust)).toBe(r.dust); expect(r.dust).toBeGreaterThan(0); }
    const worn = { ...sv, heroes: sv.heroes.map((h, i) => (i === 0 ? { ...h, equipment: { weapon: g.uid } } : h)) };
    expect(salvageGear(worn, g.uid)).toMatchObject({ ok: false, reason: 'gear_equipped' });
  });
  it('2 pieces of a set give the 2-piece bonus, 4 pieces give both', () => {
    const mk = (set: string, n: number) => Array.from({ length: n }, (_, i) => ({ ...rollGear('helm', 'rare', mulberry32(i + 1), `g${i}`), set }));
    expect(setBonusFor(mk('ember_forged', 1))).toEqual({});
    expect(setBonusFor(mk('ember_forged', 2)).atk).toBeCloseTo(0.08);
    expect(setBonusFor(mk('ember_forged', 4)).atk).toBeCloseTo(0.18);
    expect(setBonusFor([...mk('ember_forged', 2), ...mk('tidal_veil', 2)])).toMatchObject({ atk: expect.any(Number), hp: expect.any(Number) });
  });
});

describe('Daily boss trial', () => {
  const unlocked = () => { const s = fresh(); return { ...s, progress: { ...s.progress, chapterUnlocked: 3 } }; };
  it('is locked until Chapter 2 is cleared, gives one free attempt then paid attempts, three a day', () => {
    expect(startBossTrial(fresh(), t0)).toMatchObject({ ok: false, reason: 'trials_locked' });
    let sv = unlocked();
    const e0 = sv.energy.value;
    const a1 = startBossTrial(sv, t0); expect(a1.ok).toBe(true); if (!a1.ok) return; sv = a1.save;
    expect(sv.energy.value).toBe(e0); expect(bossAttemptsLeft(sv)).toBe(BOSS_TRIAL.maxAttempts - 1);
    const a2 = startBossTrial(sv, t0); expect(a2.ok).toBe(true); if (!a2.ok) return; sv = a2.save;
    expect(sv.energy.value).toBe(e0 - BOSS_TRIAL.extraAttemptEnergy);
    const a3 = startBossTrial(sv, t0); expect(a3.ok).toBe(true); if (!a3.ok) return; sv = a3.save;
    expect(startBossTrial(sv, t0)).toMatchObject({ ok: false, reason: 'no_attempts' });
    expect(bossAttemptsLeft(startBossTrial(sv, t0 + DAY_MS).ok ? (startBossTrial(sv, t0 + DAY_MS) as { save: typeof sv }).save : sv)).toBe(BOSS_TRIAL.maxAttempts - 1);
  });
  it('tiers come from damage and rewards are paid once per tier per day, as the difference', () => {
    expect(bossTierFor(0)).toBe(0); expect(bossTierFor(BOSS_TIERS[0]!.damage)).toBe(1); expect(bossTierFor(1e9)).toBe(BOSS_TIERS.length);
    for (let i = 1; i < BOSS_TIERS.length; i++) expect(BOSS_TIERS[i]!.damage).toBeGreaterThan(BOSS_TIERS[i - 1]!.damage);
    const rng = mulberry32(5);
    const a = settleBossTrial(unlocked(), BOSS_TIERS[1]!.damage, rng); expect(a.tier).toBe(2); expect(a.paidTiers).toEqual([1, 2]);
    const gold1 = a.save.currencies.gold - unlocked().currencies.gold;
    const b = settleBossTrial(a.save, BOSS_TIERS[1]!.damage, rng); expect(b.paidTiers).toEqual([]); expect(b.save.currencies.gold).toBe(a.save.currencies.gold);
    const c = settleBossTrial(a.save, BOSS_TIERS[3]!.damage, rng); expect(c.paidTiers).toEqual([3, 4]); expect(c.save.currencies.gold - a.save.currencies.gold).toBeLessThan(gold1 + 8000);
    const nothing = settleBossTrial(unlocked(), 10, rng); expect(nothing.tier).toBe(0); expect(nothing.grants).toEqual([]);
  });
  it('is deterministic and a stronger squad deals more damage', () => {
    const boss = enemies.find(e => e.id === 'old_marrow')!, ref = enemies.find(e => e.id === BOSS_STAT_REF)!;
    const defs = starterIds(allHeroes, mulberry32(2)).map(id => allHeroes.find(h => h.id === id)!);
    const weak = squadOf(defs, 5, 1), strong = squadOf(defs, 40, 3);
    const d1 = runBossTrial(weak, boss, ref, mulberry32(9)), d2 = runBossTrial(weak, boss, ref, mulberry32(9));
    expect(d1).toBe(d2); expect(runBossTrial(strong, boss, ref, mulberry32(9))).toBeGreaterThan(d1);
    expect(fight(strong, stages[0]!, 1).victory).toBe(true);
  });
  it('variant ids stay unique and never collide with chapter stages', () => {
    const ids = new Set([...stages.map(s => s.id), ...stages.map(s => variantId(s.id, 'hard')), ...stages.map(s => variantId(s.id, 'nightmare')), ...allDungeonStages().map(s => s.id)]);
    expect(ids.size).toBe(60 * 3 + 25);
  });
});
