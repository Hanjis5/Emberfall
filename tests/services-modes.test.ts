import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { applyReward, newSave, getCounter, ITEM } from '../src/engine/rewards';
import { mulberry32 } from '../src/core/rng';
import { BOSS_TIERS, dungeonStage, eliteStageFor, findAnyStage, variantStage } from '../src/engine/modes';
import { buildBundledPack } from '../src/services/content';
import { EconomyError, createLocalEconomy, replayTxn } from '../src/services/economy';

const content = buildBundledPack();
const T = Date.UTC(2026, 0, 5, 12);
const mk = (t = T) => createLocalEconomy({ clock: new FakeClock(t), content });
const base = () => { const s = newSave('acc_modes', 'T', T, content.heroes.slice(0, 4).map((h) => h.id)); return { ...s, currencies: { gold: 500_000, diamonds: 0 }, progress: { clearedStages: {}, chapterUnlocked: 3 } }; };
const withDust = (s: ReturnType<typeof base>, n = 500) => applyReward(s, { items: [{ kind: 'dust', amount: n }, { kind: 'gear', slot: 'weapon', rarity: 'rare' }] }, mulberry32(1)).save;
const win = (stars = 3) => ({ stageId: '', seed: 1, squad: [] as string[], auto: true, won: true, turns: 6, stars });

describe('economy: gear and trials', () => {
  it('enhance and salvage are ledgered, replayable transactions', () => {
    const s = withDust(base()); const g = s.gear[0]!;
    const e = mk().enhanceGear(s, g.uid);
    expect(e.save.gear[0]!.level).toBe(2); expect(e.txn.kind).toBe('gear_enhance'); expect(e.txn.deltas.gold).toBeLessThan(0);
    expect(replayTxn(s, e.txn, content)).toBe(true);
    const sv = mk().salvageGear(s, g.uid);
    expect(sv.save.gear).toHaveLength(0); expect(getCounter(sv.save, ITEM.dust)).toBeGreaterThan(getCounter(s, ITEM.dust));
    expect(replayTxn(s, sv.txn, content)).toBe(true);
    expect(() => mk().enhanceGear(base(), 'nope')).toThrow(EconomyError);
  });

  it('a dungeon and a Hard stage clear go through the normal stage path and replay', () => {
    const dg = dungeonStage('ember_forged', 1)!;
    const s = base();
    const paid = mk().startStage(s, dg); expect(paid.save.energy.value).toBe(s.energy.value - dg.energy);
    const done = mk().completeStage(paid.save, dg, { ...win(), stageId: dg.id });
    expect(done.save.gear.at(-1)!.set).toBe('ember_forged'); expect(getCounter(done.save, ITEM.dust)).toBeGreaterThan(0);
    expect(replayTxn(paid.save, done.txn, content)).toBe(true);
    const hs = variantStage(content.chapters[0]!.stages[0]!, 'hard');
    const h = mk().completeStage(s, hs, { ...win(), stageId: hs.id });
    expect(h.save.progress.clearedStages[hs.id]).toBe(3); expect(replayTxn(s, h.txn, content)).toBe(true);
  });

  it('daily boss: locked early, pays by tier, one free attempt, replays, resets next day', () => {
    const locked = { ...base(), progress: { clearedStages: {}, chapterUnlocked: 2 } };
    expect(() => mk().bossTrial(locked)).toThrow(EconomyError);
    const strong = { ...base(), heroes: base().heroes.map((h) => ({ ...h, level: 50, stars: 4 })) };
    const a = mk().bossTrial(strong);
    const res = a.txn.result as { damage: number; tier: number; bossId: string };
    expect(res.damage).toBeGreaterThan(BOSS_TIERS[0]!.damage); expect(res.tier).toBeGreaterThanOrEqual(1);
    expect(a.save.currencies.gold).toBeGreaterThan(strong.currencies.gold);
    expect(replayTxn(strong, a.txn, content)).toBe(true);
    const b = mk().bossTrial(a.save);
    expect(b.save.energy.value).toBeLessThan(a.save.energy.value); // second attempt costs energy
    expect(getCounter(b.save, 'daily:boss_attempts')).toBe(2);
    const c = mk(T + 86_400_000).bossTrial(b.save);
    expect(getCounter(c.save, 'daily:boss_attempts')).toBe(1);
    expect((c.txn.result as { bossId: string }).bossId).not.toBe(res.bossId);
  });

  it('live boss trial: start spends the attempt, settle pays the tier once, replays, and cannot be forged', () => {
    const s = base();
    expect(() => mk().bossSettle(s, 50_000)).toThrow(EconomyError); // no open attempt
    const st = mk().bossStart(s);
    expect(getCounter(st.save, 'daily:boss_attempts')).toBe(1);
    expect(replayTxn(s, st.txn, content)).toBe(true);
    const fin = mk().bossSettle(st.save, 12_000);
    const res = fin.txn.result as { tier: number; tierName: string };
    expect(res.tier).toBe(3); expect(res.tierName).toBe('Gold');
    expect(fin.save.currencies.diamonds).toBeGreaterThan(0);
    expect(replayTxn(st.save, fin.txn, content)).toBe(true);
    expect(() => mk().bossSettle(fin.save, 50_000)).toThrow(EconomyError); // attempt already settled
    const st2 = mk().bossStart(fin.save);
    const again = mk().bossSettle(st2.save, 12_000);
    expect((again.txn.result as { paidTiers: number[] }).paidTiers).toEqual([]);
    const huge = mk().bossSettle(mk().bossStart(s).save, 1e12);
    expect((huge.txn.result as { damage: number }).damage).toBe(200_000);
  });

  it('elite stages resolve in the economy, replay, and skip first-clear metrics', () => {
    const el = eliteStageFor(1, content.chapters, content.enemies)!;
    expect(el.id).toBe('elite_1'); expect(findAnyStage('elite_1', content.chapters, content.enemies)?.id).toBe('elite_1');
    const s = base();
    const done = mk().completeStage(s, el, { ...win(), stageId: el.id });
    expect(done.save.progress.clearedStages['elite_1']).toBe(3);
    expect(getCounter(done.save, 'stages_first_cleared')).toBe(0);
    const normal = mk().completeStage(s, content.chapters[0]!.stages[0]!, { ...win(), stageId: content.chapters[0]!.stages[0]!.id });
    expect(getCounter(normal.save, 'stages_first_cleared')).toBe(1);
    expect(replayTxn(s, done.txn, content)).toBe(true);
  });
});
