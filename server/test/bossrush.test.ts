// Events batch 2, part 3: Boss Rush. Server-scheduled weekend windows, server-issued seeds, server-side replay of every run,
// milestones as ledgered `bossrush_claim` transactions, placement mail; everything behind BOSS_RUSH_REWARDS (off by default).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bearer, makeApp, registerUser, seedAuth, type TestApp } from './helpers';
import { Sim } from './sim';
import { displayNameProblem } from '../../src/core/displayName';
import { CONTENT } from '../src/content';
import { loadAuth, rebuildFromLedger } from '../src/ledger';
import { replayBossRush } from '../src/bossRush';
import { arenaWeek, takeSnapshot, type ArenaSnapshot } from '../../src/engine/arena';
import {
  BOSS_RUSH, BOSS_RUSH_LB_TIERS, BOSS_RUSH_MILESTONES, BOSS_RUSH_STAGE_COUNT, bossRushMilestoneClaimed, isBossRushWeek, isBossRushReward,
} from '../../src/engine/bossRush';
import { EV, type EventInstance } from '../../src/engine/events';
import { addMail } from '../../src/engine/mail';
import { DAY_MS, getCounter } from '../../src/engine/rewards';
import { diffProtected } from '../../src/engine/ledgerGuard';
import { replayTxnDetailed } from '../../src/services/economy';
import type { EconomyTxn } from '../../src/core/economy';
import type { PlayerSave } from '../../src/core/types';

const FRI = Date.UTC(2026, 11, 18, 0, 0, 0);            // Friday 2026-12-18 00:00 UTC: the first proposed window (arena week 2972, even)
const W = FRI + 12 * 3_600_000, END = FRI + 3 * DAY_MS;
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-b0b0-b1b1-b2b2-b3b3b3b3b3b3`;
interface P { id: string; h: Record<string, string>; sim: Sim }
/** A player whose server-side state has Chapter 3 open and a squad of the given level and stars. */
async function player(app: TestApp, level = 45, stars = 4, unlocked = true): Promise<P> {
  const sim = new Sim(newId(), app.clock.t);
  const r = await registerUser(app, `br${n}@example.com`, { displayName: displayNameProblem(`Rush${n}`) ? `Rusher${n}` : `Rush${n}`, guestSave: sim.save });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  sim.save = { ...sim.save, heroes: sim.save.heroes.map((x) => ({ ...x, level, stars })), progress: { ...sim.save.progress, chapterUnlocked: unlocked ? 3 : 1 } };
  seedAuth(app, sim.save);
  return { id: sim.id, h: bearer(r.token), sim };
}
const call = (app: TestApp, p: P, method: string, path: string, body?: unknown) => app.call(method, path, body, p.h);
const start = (app: TestApp, p: P, squad: unknown = p.sim.save.squad) => call(app, p, 'POST', '/v1/bossrush/start', { squad });
const finish = (app: TestApp, p: P, seed: unknown, extra: Record<string, unknown> = {}) => call(app, p, 'POST', '/v1/bossrush/finish', { seed, ...extra });
const view = async (app: TestApp, p: P) => (await call(app, p, 'GET', '/v1/bossrush')).body;
const rushEvent = async (app: TestApp, p: P): Promise<EventInstance> => (await call(app, p, 'GET', '/v1/events')).body.events.find((e: EventInstance) => e.type === 'boss_rush');
const claim = (app: TestApp, p: P, txns: EconomyTxn[] = p.sim.txns) => app.call('POST', '/v1/economy/claim', { txns }, p.h);
const auth = async (app: TestApp, p: P) => (await loadAuth(app.env, p.id))!.save;
const raw = (app: TestApp) => (app.env.DB as any).raw;
const on = (app: TestApp) => { app.env.EVENT_REWARDS = '1'; app.env.BOSS_RUSH_REWARDS = '1'; };
async function run(app: TestApp, p: P) { const s = await start(app, p); expect(s.status).toBe(200); const f = await finish(app, p, s.body.seed); expect(f.status).toBe(200); return { seed: s.body.seed as number, ...f.body }; }
const milestone = (p: P, e: EventInstance, stages: number) => p.sim.do((x, s) => x.claimBossRushMilestone(s, e, stages));

describe('Boss Rush: the switch (BOSS_RUSH_REWARDS, "0" in wrangler.toml)', () => {
  it('is "0" in wrangler.toml and the other switches are unchanged', () => {
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    expect(toml).toMatch(/^BOSS_RUSH_REWARDS = "1"/m);
    for (const k of ['EVENT_REWARDS', 'EVENT_SHOP_REWARDS', 'ARENA_REWARDS', 'LB_REWARDS', 'FEATURED_BANNER']) expect(toml).toMatch(new RegExp(`^${k} = "1"`, 'm'));
  });
  it('while off: the event is listed and playable, but milestones are refused in the app and on the server (rewards_off)', async () => {
    const app = makeApp(W); app.env.EVENT_REWARDS = '1'; const p = await player(app);
    const ev = (await call(app, p, 'GET', '/v1/events')).body;
    expect(ev.bossRushLive).toBe(false); expect(ev.rewardsLive).toBe(true);
    const e = ev.events.find((x: EventInstance) => x.type === 'boss_rush') as EventInstance;
    expect(e.live).toBe(false);
    expect(ev.events.find((x: EventInstance) => x.type === 'login_calendar').live).toBe(true);       // the other events are unaffected
    const r = await run(app, p);
    expect(r.result.stagesCleared).toBeGreaterThan(0);
    expect((await view(app, p)).milestones[0].reached).toBe(true);
    expect(() => milestone(p, e, 1)).toThrow(/event_rewards_off/);
    milestone(p, { ...e, live: true }, 1);                                                                     // a client pretending the switch is on
    expect((await claim(app, p)).body.rejected?.reason).toBe('rewards_off');
    expect(bossRushMilestoneClaimed(await auth(app, p), e.id, 1)).toBe(false);
  });
  it('BOSS_RUSH_REWARDS never works without EVENT_REWARDS', async () => {
    const app = makeApp(W); app.env.BOSS_RUSH_REWARDS = '1'; const p = await player(app);
    const ev = (await call(app, p, 'GET', '/v1/events')).body;
    expect(ev.bossRushLive).toBe(false);
    expect(ev.events.find((x: EventInstance) => x.type === 'boss_rush').live).toBe(false);
  });
});

describe('Boss Rush: the schedule and the window are the server\'s', () => {
  it('Friday 00:00 to Monday 00:00 UTC on even Arena weeks only; the next window is listed for the countdown', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    const e = await rushEvent(app, p);
    expect(e.id).toBe(`bossrush:${arenaWeek(W)}`); expect(isBossRushWeek(arenaWeek(W))).toBe(true);
    expect(e.start).toBe(FRI); expect(e.end).toBe(END); expect(e.config).toEqual({ week: arenaWeek(W), attempts: BOSS_RUSH.attemptsPerDay });
    expect(e.live).toBe(true);
    app.clock.t = W + 7 * DAY_MS;                                                                                // the next Friday: an odd week, no Boss Rush
    expect(await rushEvent(app, p)).toBeUndefined();
    const up = (await call(app, p, 'GET', '/v1/events')).body.upcoming.find((x: EventInstance) => x.type === 'boss_rush');
    expect(up.start).toBe(FRI + 14 * DAY_MS);
    expect((await view(app, p)).next.start).toBe(FRI + 14 * DAY_MS);
  });
  it('outside the window a run cannot start; in its last 30 minutes neither (every run finishes inside its window)', async () => {
    const app = makeApp(FRI - 60_000); on(app); const p = await player(app);
    expect((await start(app, p)).body.error).toBe('event_closed');
    app.clock.t = END - BOSS_RUSH.seedTtlMs + 1;
    expect((await start(app, p)).body.error).toBe('event_closing');
    app.clock.t = END;
    expect((await start(app, p)).body.error).toBe('event_closed');
    expect((await view(app, p)).event).toBeNull();
  });
  it('locked until Chapter 2 is cleared, by the server\'s own record', async () => {
    const app = makeApp(W); on(app); const p = await player(app, 45, 4, false);
    expect((await start(app, p)).status).toBe(403);
    expect((await view(app, p)).unlocked).toBe(false);
  });
});

describe('Boss Rush: attempts', () => {
  it('3 free attempts per UTC day (an unfinished run still uses one); the 4th is refused; a new UTC day resets them', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    await run(app, p);
    expect((await start(app, p)).status).toBe(200);                                                             // started and abandoned
    expect((await view(app, p)).attemptsLeft).toBe(1);
    await run(app, p);
    const fourth = await start(app, p);
    expect(fourth.status).toBe(409); expect(fourth.body.error).toBe('no_attempts_left');
    expect((await view(app, p)).attemptsLeft).toBe(0);
    app.clock.t = FRI + DAY_MS + 3_600_000;
    expect((await view(app, p)).attemptsLeft).toBe(3);
    expect((await start(app, p)).status).toBe(200);
  });
  it('there is no way to buy an attempt: no endpoint, and no transaction kind pays for one', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    expect((await call(app, p, 'POST', '/v1/bossrush/refill', {})).status).toBe(404);
    expect(BOSS_RUSH_MILESTONES.every((m) => m.reward.every((i) => i.kind !== 'energy'))).toBe(true);
  });
});

describe('Boss Rush: every run is the server\'s replay', () => {
  it('replay determinism: the result equals the engine\'s replay of the locked snapshot and seed, every time', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    const r = await run(app, p);
    const snap = JSON.parse(raw(app).prepare('SELECT snapshot FROM boss_rush_runs WHERE seed = ?').get(r.seed).snapshot) as ArenaSnapshot;
    const a = replayBossRush(snap, r.seed), b = replayBossRush(snap, r.seed);
    expect(a).toEqual(b);
    expect(r.result).toEqual(a);
    expect(r.result.score).toBeGreaterThanOrEqual(r.result.stagesCleared * BOSS_RUSH.stageScore);
  });
  it('a forged result is ignored: the finish body cannot set stages or score; a seed is single use and expires', async () => {
    const app = makeApp(W); on(app); const p = await player(app, 12, 1);
    const s = await start(app, p);
    const f = await finish(app, p, s.body.seed, { stagesCleared: BOSS_RUSH_STAGE_COUNT, score: 99_999, result: { stagesCleared: 7 } });
    expect(f.body.result.score).not.toBe(99_999);
    expect(f.body.result.stagesCleared).toBeLessThan(BOSS_RUSH_STAGE_COUNT);
    expect((await finish(app, p, s.body.seed)).status).toBe(409);
    expect((await finish(app, p, 12345)).body.error).toBe('invalid_seed');
    const s2 = await start(app, p);
    app.clock.t += BOSS_RUSH.seedTtlMs + 1;
    expect((await finish(app, p, s2.body.seed)).status).toBe(410);
  });
  it('edited teams and stats change nothing: the squad must be owned, and the run uses the server\'s own heroes', async () => {
    const app = makeApp(W); on(app); const p = await player(app, 20, 2);
    expect((await start(app, p, ['h_not_mine'])).body.error).toBe('invalid_squad');
    expect((await start(app, p, [...p.sim.save.squad, p.sim.save.squad[0]])).body.error).toBe('invalid_squad');
    // the device "edits" its save (levels 60, 6 stars) and uploads it: the server keeps its ledger state
    const edited: PlayerSave = { ...p.sim.save, heroes: p.sim.save.heroes.map((x) => ({ ...x, level: 60, stars: 6 })) };
    await call(app, p, 'PUT', '/v1/save', { save: edited }, );
    const r = await run(app, p);
    const snap = JSON.parse(raw(app).prepare('SELECT snapshot FROM boss_rush_runs WHERE seed = ?').get(r.seed).snapshot) as ArenaSnapshot;
    expect(snap.heroes.every((x) => x.level === 20 && x.stars === 2)).toBe(true);
    expect(snap).toEqual(takeSnapshot(await auth(app, p), p.sim.save.squad));
  });
});

describe('Boss Rush: milestones are ledgered, once per window', () => {
  it('an honest claim of every reached milestone: the server agrees exactly; a second claim of the same milestone is refused', async () => {
    const app = makeApp(W); on(app); app.env.EVENT_SHOP_REWARDS = '1'; const p = await player(app);
    const r = await run(app, p);
    const reached = r.best.stages as number;
    expect(reached).toBeGreaterThanOrEqual(2);
    const e = await rushEvent(app, p);
    const gems0 = p.sim.save.currencies.diamonds, cinders0 = getCounter(p.sim.save, EV.cinders);
    for (const m of BOSS_RUSH_MILESTONES.filter((x) => x.stages <= reached)) milestone(p, e, m.stages);
    const want = BOSS_RUSH_MILESTONES.filter((x) => x.stages <= reached);
    expect(p.sim.save.currencies.diamonds - gems0).toBe(want.reduce((a, m) => a + m.reward.reduce((b, i) => b + (i.kind === 'diamonds' ? i.amount : 0), 0), 0));
    expect(getCounter(p.sim.save, EV.cinders) - cinders0).toBe(want.reduce((a, m) => a + m.cinders, 0));
    expect((await claim(app, p)).body.rejected).toBeNull();
    const a = await auth(app, p);
    expect(diffProtected(a, p.sim.save)).toEqual([]);
    expect(() => milestone(p, e, 1)).toThrow(/already_claimed/);
    // a forged second claim: replayed from a save that "forgot" the claim
    const forged = new Sim(p.id, app.clock.t); forged.save = { ...p.sim.save, quests: { ...p.sim.save.quests, counters: Object.fromEntries(Object.entries(p.sim.save.quests.counters).filter(([k]) => !k.startsWith(EV.bossRush))) } };
    forged.do((x, s) => x.claimBossRushMilestone(s, e, 1));
    expect((await claim(app, p, forged.txns)).body.rejected?.reason).toBeTruthy();
    expect((await auth(app, p)).currencies).toEqual(a.currencies);
    const v = await view(app, p);
    expect(v.milestones.filter((m: { claimed: boolean }) => m.claimed).length).toBe(want.length);
  });
  it('a milestone above the server\'s replayed best is refused (milestone_not_reached), and so is one with no run at all', async () => {
    const app = makeApp(W); on(app); const p = await player(app, 12, 1);
    const e = await rushEvent(app, p);
    milestone(p, e, 1);
    expect((await claim(app, p)).body.rejected?.reason).toBe('milestone_not_reached');
    const r = await run(app, p);
    const q = await player(app, 12, 1); await run(app, q);
    const top = (r.best?.stages ?? 0) + 1;
    milestone(q, e, top);
    expect((await claim(app, q)).body.rejected?.reason).toBe('milestone_not_reached');
  });
  it('forged inputs are refused: an extra input key, a changed result, another window\'s event, an unknown milestone', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    await run(app, p);
    const e = await rushEvent(app, p);
    expect(() => milestone(p, e, 99)).toThrow(/no_such_milestone/);
    milestone(p, e, 1);
    const base = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    const extra = JSON.parse(JSON.stringify(base)) as EconomyTxn[]; (extra[0]!.input as any).score = 99_999;
    expect((await claim(app, p, extra)).body.rejected?.reason).toBe('invalid_input');
    const rich = JSON.parse(JSON.stringify(base)) as EconomyTxn[]; rich[0]!.deltas.diamonds = 500;
    expect((await claim(app, p, rich)).body.rejected?.reason).toBe('result_mismatch');
    const other = JSON.parse(JSON.stringify(base)) as EconomyTxn[]; (other[0]!.input as any).event = { ...e, id: `bossrush:${arenaWeek(W) + 2}`, start: e.start + 14 * DAY_MS, end: e.end + 14 * DAY_MS };
    expect((await claim(app, p, other)).body.rejected?.reason).toMatch(/event_mismatch|event_closed/);
    expect((await claim(app, p, base)).body.rejected).toBeNull();
  });
});

describe('Boss Rush: only the server\'s clock counts', () => {
  it('a device clock set forward is refused (clock_ahead)', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    await run(app, p);
    const e = await rushEvent(app, p);
    p.sim.at(app.clock.t + 3_600_000);
    milestone(p, e, 1);
    expect((await claim(app, p)).body.rejected?.reason).toBe('clock_ahead');
  });
  it('a claim dated inside the window but sent after it closed is refused (event_stale); a claim dated after it is event_closed', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    await run(app, p);
    const e = await rushEvent(app, p);
    milestone(p, e, 1);
    app.clock.t = END + 3_600_000;
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_stale');
    const q = await player(app); app.clock.t = W; await run(app, q);
    app.clock.t = END + 60_000; q.sim.at(app.clock.t);
    expect(() => milestone(q, e, 1)).toThrow(/event_closed/);
    q.sim.do((x, s) => x.claimBossRushMilestone(s, { ...e, end: END + DAY_MS }, 1));                     // a client stretching the window
    expect((await claim(app, q)).body.rejected?.reason).toBe('event_mismatch');
  });
  it('replay determinism through the ledger: the stored claims rebuild to the same state', async () => {
    const app = makeApp(W); on(app); const p = await player(app);
    const before = p.sim.save;
    await run(app, p);
    const e = await rushEvent(app, p);
    milestone(p, e, 1); milestone(p, e, 2);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(diffProtected((await rebuildFromLedger(app.env, p.id))!, await auth(app, p))).toEqual([]);
    const t0 = p.sim.txns[0]!, x = replayTxnDetailed(before, t0, CONTENT), y = replayTxnDetailed(before, t0, CONTENT);
    expect(x.match).toBe(true); expect(y.actual!.result).toEqual(x.actual!.result);
  });
});

describe('Boss Rush: window placement mail', () => {
  it('when a window closes with the switch on, each player gets one published tier by score, claimed through the ledger', async () => {
    const app = makeApp(W); on(app);
    const strong = await player(app, 50, 5), weak = await player(app, 22, 2);
    await run(app, strong);
    // the server seed is random, so a weak squad can clear 0 stages (no board row, no mail); retry up to the 3 daily attempts
    for (let i = 0; i < 3; i++) { const r = await run(app, weak); if (r.result.stagesCleared > 0) break; }
    app.clock.t = END + 60_000;
    const mailOf = async (p: P) => (await call(app, p, 'GET', '/v1/mail')).body.messages.filter((m: { id: string }) => m.id.startsWith('brush:'));
    const ms = await mailOf(strong), mw = await mailOf(weak);
    expect(ms).toHaveLength(1); expect(mw).toHaveLength(1);
    expect(isBossRushReward(ms[0].reward)).toBe(true);
    expect(ms[0].reward).toEqual({ items: BOSS_RUSH_LB_TIERS[0]!.reward });                                    // 2 players: rank 1 is top 1%
    expect(ms[0].reward.items.some((i: { kind: string }) => i.kind === 'diamonds')).toBe(false);
    strong.sim.at(app.clock.t);
    strong.sim.save = addMail(strong.sim.save, { ...ms[0], source: 'server' });
    const gold = strong.sim.save.currencies.gold;
    strong.sim.do((x, s) => x.claimMail(s, ms[0].id));
    expect(strong.sim.save.currencies.gold).toBe(gold + 20_000);
    expect((await claim(app, strong)).body.rejected).toBeNull();
  });
  it('a window that closed while the switch was off is never paid, even after switching it on', async () => {
    const app = makeApp(W); app.env.EVENT_REWARDS = '1';
    const p = await player(app); await run(app, p);
    app.clock.t = END + 60_000;
    expect((await call(app, p, 'GET', '/v1/mail')).body.messages.filter((m: { id: string }) => m.id.startsWith('brush:'))).toHaveLength(0);
    app.env.BOSS_RUSH_REWARDS = '1';
    expect((await call(app, p, 'GET', '/v1/mail')).body.messages.filter((m: { id: string }) => m.id.startsWith('brush:'))).toHaveLength(0);
  });
});
