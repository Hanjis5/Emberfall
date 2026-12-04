// Boss Rush: engine rules (the ladder, carry-over, scoring, milestones, placement mail). The server tests cover the replay and claim path.
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { mulberry32 } from '../src/core/rng';
import type { PlayerSave } from '../src/core/types';
import { addCounter, getCounter, newSave } from '../src/engine/rewards';
import { createBattle, stepTurn } from '../src/engine/battle';
import { buildSquadMembers } from '../src/engine/squad';
import {
  BOSS_RUSH, BOSS_RUSH_LB_TIERS, BOSS_RUSH_MILESTONES, BOSS_RUSH_STAGES, BOSS_RUSH_STAGE_COUNT, bossRushMailId, bossRushScore, bossRushWaves,
  bossRushTierFor, claimBossRushMilestone, isBossRushReward, runBossRush,
} from '../src/engine/bossRush';
import { BOSS_ROTATION } from '../src/engine/modes';
import { EV, type EventInstance } from '../src/engine/events';
import { addMail, claimMail } from '../src/engine/mail';
import { diffProtected } from '../src/engine/ledgerGuard';
import { buildBundledPack } from '../src/services/content';
import { createLocalEconomy, replayTxnDetailed } from '../src/services/economy';

const content = buildBundledPack();
const T = Date.UTC(2026, 11, 18, 12);
const E = new Map(content.enemies.map((e) => [e.id, e]));
const getEnemy = (id: string) => E.get(id);
const ev = (over: Partial<EventInstance> = {}): EventInstance => ({ id: 'bossrush:2972', type: 'boss_rush', start: T - 12 * 3_600_000, end: T + 60 * 3_600_000, config: { week: 2972, attempts: 3 }, live: true, cinders: false, ...over });
const save = (level = 40, stars = 4, chapter = 3): PlayerSave => {
  const s = newSave('acc_rush', 'R', T, content.heroes.filter((h) => h.rarity === 'rare').slice(0, 4).map((h) => h.id));
  return { ...s, heroes: s.heroes.map((h) => ({ ...h, level, stars })), progress: { ...s.progress, chapterUnlocked: chapter } };
};
const members = (s: PlayerSave) => buildSquadMembers(s, (id) => content.heroes.find((h) => h.id === id), content.bonds);
const mk = () => createLocalEconomy({ clock: new FakeClock(T), content });

describe('Boss Rush ladder and runs', () => {
  it('seven stages, the chapter bosses in order, each harder than the last', () => {
    expect(BOSS_RUSH_STAGE_COUNT).toBe(7);
    expect(BOSS_RUSH_STAGES.map((s) => s.bossId)).toEqual(BOSS_ROTATION);
    for (let i = 1; i < BOSS_RUSH_STAGES.length; i++) {
      expect(BOSS_RUSH_STAGES[i]!.level).toBeGreaterThan(BOSS_RUSH_STAGES[i - 1]!.level);
      expect(BOSS_RUSH_STAGES[i]!.hpMult).toBeGreaterThanOrEqual(BOSS_RUSH_STAGES[i - 1]!.hpMult);
    }
    expect(bossRushWaves(getEnemy).every((w) => w.length === 1 && w[0]!.def.boss)).toBe(true);
  });
  it('is deterministic: the same squad and seed always give the same run', () => {
    const m = members(save());
    const a = runBossRush(m, getEnemy, 4242), b = runBossRush(members(save()), getEnemy, 4242);
    expect(a).toEqual(b);
    expect(a.stages).toHaveLength(BOSS_RUSH_STAGE_COUNT);
    expect(a.stages.filter((s) => s.cleared)).toHaveLength(a.stagesCleared);
  });
  it('HP, deaths and cooldowns carry over: nothing heals or revives the squad between stages', () => {
    let hurtSeen = false;
    for (let seed = 1; seed <= 6; seed++) {
      const b = createBattle(members(save(22, 2)), bossRushWaves(getEnemy), { rng: mulberry32(seed), auto: true, maxTurns: BOSS_RUSH.maxTurns });
      let guard = 0;
      while (b.state === 'running' && b.waveIndex < 1 && guard++ < 10_000) stepTurn(b);
      if (b.waveIndex < 1) continue;
      const clear = b.events.findIndex((e) => e.type === 'wave_clear' && e.wave === 0), start = b.events.findIndex((e) => e.type === 'wave_start' && e.wave === 1);
      expect(clear).toBeGreaterThan(0); expect(start).toBeGreaterThan(clear);
      expect(b.events.slice(clear, start).some((e) => e.type === 'heal' || e.type === 'revive')).toBe(false);
      if (b.players.some((p) => p.hp < p.maxHp || !p.alive)) hurtSeen = true;
    }
    expect(hurtSeen).toBe(true);
  });
  it('a stronger squad clears at least as many stages; score = stages x 1,000 + a bounded speed bonus', () => {
    const weak = runBossRush(members(save(10, 1)), getEnemy, 1), strong = runBossRush(members(save(55, 6)), getEnemy, 1);
    expect(strong.stagesCleared).toBeGreaterThanOrEqual(weak.stagesCleared);
    expect(strong.stagesCleared).toBeGreaterThan(0);
    for (const r of [weak, strong]) {
      expect(r.score).toBe(bossRushScore(r.stagesCleared, r.turnsToClear));
      expect(r.score - r.stagesCleared * BOSS_RUSH.stageScore).toBeGreaterThanOrEqual(0);
      expect(r.score - r.stagesCleared * BOSS_RUSH.stageScore).toBeLessThanOrEqual(BOSS_RUSH.maxBonus);
    }
    expect(bossRushScore(0, 0)).toBe(0);
    expect(bossRushScore(2, 1)).toBeLessThan(bossRushScore(3, 400));               // a stage always outweighs speed
  });
});

describe('Boss Rush milestones', () => {
  it('a claim is a ledgered bossrush_claim that replays to the same result and pays once per window', () => {
    const s = save(), r = mk().claimBossRushMilestone(s, ev(), 4);
    expect(r.txn.kind).toBe('bossrush_claim'); expect(r.txn.input).toEqual({ event: ev(), stages: 4 });
    expect(r.save.currencies.diamonds - s.currencies.diamonds).toBe(5);
    expect(replayTxnDetailed(s, r.txn, content).match).toBe(true);
    expect(() => mk().claimBossRushMilestone(r.save, ev(), 4)).toThrow(/already_claimed/);
    expect(() => mk().claimBossRushMilestone(r.save, ev({ id: 'bossrush:2974' }), 4)).not.toThrow();   // a new window, a new claim
  });
  it('refuses while the switch is off, outside the window, before Chapter 3, for an unknown milestone or another event', () => {
    const s = save(), rng = mulberry32(1);
    expect(claimBossRushMilestone(s, ev({ live: false }), 1, T, rng)).toMatchObject({ ok: false, reason: 'event_rewards_off' });
    expect(claimBossRushMilestone(s, ev({ end: T }), 1, T, rng)).toMatchObject({ ok: false, reason: 'event_closed' });
    expect(claimBossRushMilestone(save(40, 4, 2), ev(), 1, T, rng)).toMatchObject({ ok: false, reason: 'boss_rush_locked' });
    expect(claimBossRushMilestone(s, ev(), 8, T, rng)).toMatchObject({ ok: false, reason: 'no_such_milestone' });
    expect(claimBossRushMilestone(s, ev(), 1.5, T, rng)).toMatchObject({ ok: false, reason: 'no_such_milestone' });
    expect(claimBossRushMilestone(s, { ...ev(), type: 'cinder_shop' }, 1, T, rng)).toMatchObject({ ok: false, reason: 'wrong_event' });
  });
  it('Cinders are paid only with the Cinder switch on as well', () => {
    const s = save(), rng = () => 0.5;
    const off = claimBossRushMilestone(s, ev(), 1, T, rng), on = claimBossRushMilestone(s, ev({ cinders: true }), 1, T, rng);
    expect(off.ok && off.cinders).toBe(0); expect(on.ok && on.cinders).toBe(BOSS_RUSH_MILESTONES[0]!.cinders);
    expect(on.ok && getCounter(on.save, EV.cinders)).toBe(BOSS_RUSH_MILESTONES[0]!.cinders);
  });
  it('a milestone counter is ledger-protected: a save edited to un-claim it differs from the ledger', () => {
    const r = mk().claimBossRushMilestone(save(), ev(), 1);
    const edited = addCounter(r.save, `${EV.bossRush}${ev().id}:1`, -1);
    expect(diffProtected(r.save, edited)).toContain('items');
  });
  it('modest amounts: at most 30 gems a window from milestones; no milestone or tier costs anything or pays energy or scrolls', () => {
    const gems = BOSS_RUSH_MILESTONES.reduce((a, m) => a + m.reward.reduce((b, i) => b + (i.kind === 'diamonds' ? i.amount : 0), 0), 0);
    expect(gems).toBe(30);
    for (const r of [...BOSS_RUSH_MILESTONES.map((m) => m.reward), ...BOSS_RUSH_LB_TIERS.map((t) => t.reward)]) expect(r.every((i) => ['gold', 'dust', 'shards', 'diamonds'].includes(i.kind))).toBe(true);
    expect(BOSS_RUSH_LB_TIERS.every((t) => t.reward.every((i) => i.kind !== 'diamonds'))).toBe(true);
    expect(BOSS_RUSH.attemptsPerDay).toBe(3);
  });
});

describe('Boss Rush placement mail', () => {
  it('tiers by percent rank; the app refuses any brush: mail that is not a published tier', () => {
    expect(bossRushTierFor(1, 2).id).toBe('top1'); expect(bossRushTierFor(2, 2).id).toBe('all');
    expect(bossRushTierFor(10, 100).id).toBe('top10'); expect(bossRushTierFor(26, 100).id).toBe('top50');
    const s = save(), id = bossRushMailId(2972, s.accountId);
    const ok = { id, title: 'Boss Rush', body: '', sentAt: T, source: 'server' as const, reward: { items: BOSS_RUSH_LB_TIERS[1]!.reward } };
    expect(isBossRushReward(ok.reward)).toBe(true);
    expect(claimMail(addMail(s, ok), id, mulberry32(1), T).ok).toBe(true);
    const forged = { ...ok, reward: { items: [{ kind: 'diamonds' as const, amount: 5000 }] } };
    expect(claimMail(addMail(s, forged), id, mulberry32(1), T)).toMatchObject({ ok: false, reason: 'no_reward' });
  });
});
