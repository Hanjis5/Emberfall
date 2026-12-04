import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bearer, makeApp, registerUser, seedAuth, type TestApp } from './helpers';
import { Sim } from './sim';
import { CONTENT } from '../src/content';
import { loadAuth } from '../src/ledger';
import {
  CALENDAR, CALENDAR_DAYS, EV, LANTERN_MAX, LANTERN_PERIOD_MS, MERCHANT_POOL, MERCHANT_SLOTS, WHEEL_SLICES, WHEEL_TOTAL, claimLantern, lanternState, merchantStock, pickSlice, wheelOddsPct,
  weekendBonus, isStoryStage, type EventInstance,
} from '../../src/engine/events';
import { ITEM, getCounter, DAY_MS } from '../../src/engine/rewards';
import { mulberry32 } from '../../src/core/rng';
import { diffProtected } from '../../src/engine/ledgerGuard';
import type { EconomyTxn } from '../../src/core/economy';
import type { PlayerSave } from '../../src/core/types';

const MON = Date.UTC(2026, 11, 7, 12), TUE_VISIT = Date.UTC(2026, 11, 8, 17), SAT = Date.UTC(2026, 11, 12, 12), SUN = Date.UTC(2026, 11, 13, 12);
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-e1e1-e2e2-e3e3-e4e4e4e4e4e4`;

interface P { id: string; h: Record<string, string>; sim: Sim }
async function player(app: TestApp, tweak?: (s: PlayerSave) => PlayerSave): Promise<P> {
  const sim = new Sim(newId(), app.clock.t);
  const r = await registerUser(app, `ev${n}@example.com`, { displayName: `Eventer${n}`, guestSave: sim.save });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  if (tweak) { sim.save = tweak(sim.save); seedAuth(app, sim.save); }
  return { id: sim.id, h: bearer(r.token), sim };
}
const events = async (app: TestApp, p: P) => (await app.call('GET', '/v1/events', undefined, p.h)).body as { events: EventInstance[]; upcoming: EventInstance[]; rewardsLive: boolean };
const find = async (app: TestApp, p: P, type: string) => (await events(app, p)).events.find((e) => e.type === type)!;
const claim = (app: TestApp, p: P, txns: EconomyTxn[] = p.sim.txns) => app.call('POST', '/v1/economy/claim', { txns }, p.h);
const auth = async (app: TestApp, p: P) => (await loadAuth(app.env, p.id))!.save;
const live = (app: TestApp) => { app.env.EVENT_REWARDS = '1'; };
const at = (app: TestApp, p: P, t: number) => { app.clock.t = t; p.sim.at(t); };
const logs = (app: TestApp, kind: string) => ((app.env.DB as any).raw.prepare('SELECT detail FROM security_log WHERE kind = ?').all(kind) as { detail: string }[]).map((x) => JSON.parse(x.detail));

describe('the schedule is the server\'s, in server time', () => {
  it('permanent events are always on; the weekend and the merchant only inside their windows', async () => {
    const app = makeApp(MON); const p = await player(app);
    const types = async () => (await events(app, p)).events.map((e) => e.type).sort();
    expect(await types()).toEqual(['cinder_shop', 'ember_wheel', 'featured_banner', 'lantern_chest', 'login_calendar']);                         // Monday noon
    app.clock.t = TUE_VISIT; expect(await types()).toContain('wandering_merchant');                            // Tuesday 17:00
    app.clock.t = Date.UTC(2026, 11, 8, 20, 0, 0); expect(await types()).not.toContain('wandering_merchant');   // 20:00 sharp: closed
    app.clock.t = SAT; const sat = await events(app, p);
    expect(sat.events.map((e) => e.type)).toContain('weekend_double');
    const w = sat.events.find((e) => e.type === 'weekend_double')!;
    expect(new Date(w.start).getUTCDay()).toBe(6); expect(new Date(w.end).getUTCDay()).toBe(1); expect(w.config.mult).toBe(2);
    app.clock.t = Date.UTC(2026, 11, 14, 0, 0, 0); expect((await events(app, p)).events.map((e) => e.type)).not.toContain('weekend_double');   // Monday 00:00 UTC
  });
  it('lists what comes next for the countdowns, and needs a sign-in', async () => {
    const app = makeApp(MON); const p = await player(app);
    const e = await events(app, p);
    expect(e.upcoming.length).toBeGreaterThan(0); expect(e.upcoming[0]!.start).toBeGreaterThan(MON);
    expect((await app.call('GET', '/v1/events')).status).toBe(401);
  });
  it('the owner can switch a scheduled event off in D1 and it stays off', async () => {
    const app = makeApp(MON); const p = await player(app);
    await events(app, p);
    (app.env.DB as any).raw.prepare("UPDATE events SET enabled = 0 WHERE id = 'lantern'").run();
    expect((await events(app, p)).events.map((x) => x.type)).not.toContain('lantern_chest');
  });
});

describe('the reward switch (EVENT_REWARDS, approved and "1" in wrangler.toml; off in test env by default)', () => {
  it('approved in wrangler.toml; with the switch off, events are visible with live false, and no claim can pay', async () => {
    expect(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')).toMatch(/^EVENT_REWARDS = "1"/m);
    const app = makeApp(MON); const p = await player(app);
    const lantern = await find(app, p, 'lantern_chest'), cal = await find(app, p, 'login_calendar');
    expect(lantern.live).toBe(false);
    expect(() => p.sim.do((e, s) => e.claimLantern(s, lantern))).toThrow(/event_rewards_off/);                 // the app refuses locally
    const forged = { ...cal, live: true };                                                                     // a client that pretends rewards are on
    p.sim.do((e, s) => e.claimCalendar(s, forged));
    const r = await claim(app, p);
    expect(r.body.rejected?.reason).toBe('rewards_off');
    expect((await auth(app, p)).currencies).toEqual({ gold: 5000, diamonds: 600 });
  });
  it('a weekend-double stage clear is refused while off', async () => {
    const app = makeApp(SAT); const p = await player(app);
    const w = { ...(await find(app, p, 'weekend_double')), live: true };
    p.sim.at(SAT); p.sim.do((e, s) => e.startStage(s, p.sim.stage('c1s1')));
    const c = p.sim.battle('c1s1', 5)!;
    p.sim.do((e, s) => e.completeStage(s, p.sim.stage('c1s1'), c, w));
    expect((await claim(app, p)).body.rejected?.reason).toBe('rewards_off');
  });
});

describe('28-day login calendar', () => {
  it('one claim per UTC day, advancing only on claimed days, with bigger rewards on 7, 14, 21 and 28', async () => {
    const app = makeApp(MON); live(app); const p = await player(app);
    let cal = await find(app, p, 'login_calendar');
    const claimDay = async (t: number) => { at(app, p, t); cal = await find(app, p, 'login_calendar'); p.sim.do((e, s) => e.claimCalendar(s, cal)); return (await claim(app, p)).body; };
    expect((await claimDay(MON)).rejected).toBeNull();
    expect(() => p.sim.do((e, s) => e.claimCalendar(s, cal))).toThrow(/already_claimed/);                      // same UTC day
    at(app, p, MON + 11 * 3_600_000 + 59 * 60_000); expect(() => p.sim.do((e, s) => e.claimCalendar(s, cal))).toThrow(/already_claimed/);   // 23:59 UTC: still the same day
    at(app, p, MON + 12 * 3_600_000); cal = await find(app, p, 'login_calendar'); p.sim.do((e, s) => e.claimCalendar(s, cal));                   // midnight UTC: the next day opens
    expect((await claim(app, p)).body.rejected).toBeNull();
  });
  it('skipping days does not advance or reset the calendar; day 7 pays the big reward', async () => {
    const app = makeApp(MON); live(app); const p = await player(app);
    const claimDay = async (dayOffset: number) => { at(app, p, MON + dayOffset * DAY_MS); const cal = await find(app, p, 'login_calendar'); p.sim.do((e, s) => e.claimCalendar(s, cal)); const r = await claim(app, p); expect(r.body.rejected).toBeNull(); return r.body.save as PlayerSave; };
    const gems: number[] = [];
    for (const d of [0, 1, 3, 4, 8, 9, 10]) gems.push((await claimDay(d)).currencies.diamonds);                  // 7 claims over 11 days, with gaps
    expect(getCounter(await auth(app, p), EV.calDay)).toBe(7);                                                 // the calendar moved 7 days, not 11
    expect(gems[6]! - gems[5]!).toBe(15);                                                                      // the 7th claim: day 7's 15 gems
    expect(gems[5]! - gems[0]!).toBe(0);                                                                       // days 2-6 paid no gems
    expect(CALENDAR[6]!.items.some((i) => i.kind === 'diamonds')).toBe(true);
    for (const d of [7, 14, 21, 28]) expect(CALENDAR[d - 1]!.items.find((i) => i.kind === 'diamonds')).toBeTruthy();   // big days
    expect(CALENDAR.filter((c) => c.items.some((i) => i.kind === 'diamonds'))).toHaveLength(4);
    expect(CALENDAR).toHaveLength(CALENDAR_DAYS);
    expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
  it('double-claiming a day through a forged transaction is rejected by the server\'s own record', async () => {
    const app = makeApp(MON); live(app); const p = await player(app);
    const cal = await find(app, p, 'login_calendar');
    p.sim.do((e, s) => e.claimCalendar(s, cal));
    expect((await claim(app, p)).body.rejected).toBeNull();
    p.sim.save = { ...p.sim.save, quests: { ...p.sim.save.quests, counters: { ...p.sim.save.quests.counters, [EV.calLast]: 0 } } };   // the device wipes its own "already claimed" mark
    p.sim.at(MON + 60_000); app.clock.t = MON + 60_000;
    p.sim.do((e, s) => e.claimCalendar(s, cal));
    const r = await claim(app, p);
    expect(r.body.rejected).toMatchObject({ kind: 'calendar_claim' });
    expect((await auth(app, p)).currencies.gold).toBe(5000 + CALENDAR[0]!.items.filter((i) => i.kind === 'gold').reduce((t, i) => t + (i as { amount: number }).amount, 0));
  });
});

const rich = (s: PlayerSave): PlayerSave => ({ ...s, currencies: { gold: 900_000, diamonds: 600 }, quests: { ...s.quests, counters: { ...s.quests.counters, [ITEM.dust]: 500 } } });
describe('time: only the server\'s clock counts', () => {
  it('a device clock set forward is refused', async () => {
    const app = makeApp(MON); live(app); const p = await player(app);
    const cal = await find(app, p, 'login_calendar');
    p.sim.at(MON + 3 * DAY_MS);                                                                                // the device thinks it is three days later
    p.sim.do((e, s) => e.claimCalendar(s, cal));
    expect((await claim(app, p)).body.rejected?.reason).toBe('clock_ahead');
    expect(getCounter(await auth(app, p), EV.calDay)).toBe(0);
  });
  it('a device clock set forward into the next merchant visit or the weekend does not open it', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, rich);
    app.clock.t = TUE_VISIT; const m = await find(app, p, 'wandering_merchant');
    app.clock.t = MON;                                                                                         // the server is on Monday
    p.sim.at(TUE_VISIT + 60_000); p.sim.do((e, s) => e.merchantBuy(s, m, 0));
    expect((await claim(app, p)).body.rejected?.reason).toBe('clock_ahead');
  });
  it('a clock set back to reach an event that has closed is refused as stale', async () => {
    const app = makeApp(TUE_VISIT); live(app); const p = await player(app, rich);
    const m = await find(app, p, 'wandering_merchant');
    app.clock.t = Date.UTC(2026, 11, 8, 22, 0, 0);                                                              // the visit ended at 20:00 server time
    p.sim.at(Date.UTC(2026, 11, 8, 18, 0, 0));                                                                  // the device was wound back to 18:00
    p.sim.do((e, s) => e.merchantBuy(s, m, 0));
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_stale');
  });
  it('claims outside the event window are refused: by the app, and by the server for a forged window', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, rich);
    app.clock.t = TUE_VISIT; const m = await find(app, p, 'wandering_merchant');
    app.clock.t = Date.UTC(2026, 11, 8, 21, 0, 0); p.sim.at(app.clock.t);
    expect(() => p.sim.do((e, s) => e.merchantBuy(s, m, 0))).toThrow(/event_closed/);
    const widened = { ...m, end: m.end + 6 * 3_600_000 };                                                        // pretend the visit ran longer
    p.sim.do((e, s) => e.merchantBuy(s, widened, 0));
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_mismatch');
  });
  it('a forged event (changed config, another event\'s id, an unknown id) is rejected', async () => {
    const app = makeApp(MON); live(app);
    const mk = async (mut: (e: EventInstance) => EventInstance) => { const p = await player(app); p.sim.save = { ...p.sim.save }; const e = mut(await find(app, p, 'lantern_chest')); p.sim.do((x, s) => x.claimLantern(s, e)); return (await claim(app, p)).body.rejected?.reason; };
    expect(await mk((e) => ({ ...e, config: { ...e.config, maxCharges: 9 } }))).toBe('event_mismatch');
    expect(await mk((e) => ({ ...e, id: 'wheel' }))).toBe('event_mismatch');
    expect(await mk((e) => ({ ...e, id: 'made-up' }))).toBe('event_mismatch');
    await expect(mk((e) => ({ ...e, type: 'login_calendar' as const }))).rejects.toThrow(/wrong_event/);                                    // the app itself refuses a mislabelled event
  });
  it('a forged result is rejected', async () => {
    const app = makeApp(MON); live(app); const p = await player(app);
    const e = await find(app, p, 'lantern_chest');
    p.sim.do((x, s) => x.claimLantern(s, e));
    const t = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    t[0]!.deltas.gold += 90_000;
    expect((await claim(app, p, t)).body.rejected?.reason).toBe('result_mismatch');
  });
});

describe('Ember Wheel: tokens only', () => {
  const withDailies = (s: PlayerSave): PlayerSave => ({ ...s, quests: { ...s.quests, claimed: CONTENT.quests.filter((q) => q.kind === 'daily').slice(0, 3).map((q) => q.id) } });
  it('odds are published and add up; no slice costs gems or pays for a spin', () => {
    expect(WHEEL_TOTAL).toBe(1000);
    expect(WHEEL_SLICES.reduce((t, s) => t + wheelOddsPct(s), 0)).toBeCloseTo(100, 6);
    const counts = new Map<string, number>(); const rng = mulberry32(7);
    for (let i = 0; i < 20_000; i++) { const s = pickSlice(rng); counts.set(s.id, (counts.get(s.id) ?? 0) + 1); }
    for (const s of WHEEL_SLICES) expect(Math.abs((counts.get(s.id) ?? 0) / 200 - wheelOddsPct(s))).toBeLessThan(1.5);   // the shown odds are the real odds
    const expectedGems = WHEEL_SLICES.reduce((t, s) => t + (wheelOddsPct(s) / 100) * s.items.filter((i) => i.kind === 'diamonds').reduce((a, i) => a + (i as { amount: number }).amount, 0), 0);
    expect(expectedGems).toBeCloseTo(0.4, 6);
  });
  it('tokens come from daily quests (up to 3 a day); a spin uses exactly one token', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, withDailies);
    const w = await find(app, p, 'ember_wheel');
    expect(() => p.sim.do((e, s) => e.spinWheel(s, w))).toThrow(/no_token/);                                  // nothing collected yet
    p.sim.do((e, s) => e.collectWheelTokens(s, w));
    expect(getCounter(p.sim.save, ITEM.wheelToken)).toBe(3);
    expect(() => p.sim.do((e, s) => e.collectWheelTokens(s, w))).toThrow(/nothing_to_collect/);
    p.sim.do((e, s) => e.spinWheel(s, w)); p.sim.do((e, s) => e.spinWheel(s, w));
    expect(getCounter(p.sim.save, ITEM.wheelToken)).toBe(1);
    const r = await claim(app, p);
    expect(r.body.rejected).toBeNull(); expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
  it('a spin paid with gems is rejected: no tokens means no spin, and a gem-payment field in the claim is refused', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, (s) => ({ ...s, currencies: { gold: 5000, diamonds: 50_000 } }));
    const w = await find(app, p, 'ember_wheel');
    expect(() => p.sim.do((e, s) => e.spinWheel(s, w))).toThrow(/no_token/);                                  // 50,000 gems do not help
    // a hand-made spin transaction that claims a prize with no token behind it
    const honest = await player(app, withDailies);
    honest.sim.do((e, s) => e.collectWheelTokens(s, w)); honest.sim.do((e, s) => e.spinWheel(s, w));
    const fake = JSON.parse(JSON.stringify(honest.sim.txns[1]!)) as EconomyTxn; fake.nonce = 0; fake.id = `${p.id}:0`;
    const noToken = await claim(app, p, [fake]);
    expect(noToken.body.rejected).toBeTruthy();                                                                // seed (other account) or no_token: either way no prize
    const paid = { ...fake, input: { ...(fake.input as object), payWith: 'gems' } } as EconomyTxn;
    const r = await claim(app, p, [paid]);
    expect(['invalid_input']).toContain(r.body.rejected?.reason);
    expect((await auth(app, p)).currencies.diamonds).toBe(50_000);
  });
  it('the spin is seeded: the server replays the same slice, and a forged slice is rejected', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, withDailies);
    const w = await find(app, p, 'ember_wheel');
    p.sim.do((e, s) => e.collectWheelTokens(s, w)); p.sim.do((e, s) => e.spinWheel(s, w));
    const t = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    (t[1]!.result as any).slice = 'gems30';
    expect((await claim(app, p, t)).body.rejected?.reason).toBe('result_mismatch');
    expect((await claim(app, p)).body.rejected).toBeNull();
  });
});

describe('Wandering Merchant: gold or Gear Dust, never gems; no rerolls', () => {
  it('no item costs gems, and every price is a discount', () => {
    for (const it of MERCHANT_POOL) {
      expect(Object.keys(it.price).every((k) => k === 'gold' || k === 'dust')).toBe(true);
      expect(it.price.gold ?? 0).toBeLessThan(it.was.gold ?? Infinity); expect(it.price.dust ?? 0).toBeLessThanOrEqual(it.was.dust ?? Infinity);
      expect(it.items.every((i) => i.kind !== 'diamonds')).toBe(true);
    }
  });
  it('stock is fixed per player per visit: it cannot be rerolled by reopening, resyncing or changing ids', () => {
    const a = merchantStock('acc_aaaa', 'merchant:1'), again = merchantStock('acc_aaaa', 'merchant:1');
    expect(a.map((x) => x.id)).toEqual(again.map((x) => x.id)); expect(a).toHaveLength(MERCHANT_SLOTS); expect(new Set(a.map((x) => x.id)).size).toBe(MERCHANT_SLOTS);
    const other = new Set<string>(); for (let i = 0; i < 12; i++) other.add(merchantStock(`acc_${i}`, 'merchant:1').map((x) => x.id).join(','));
    expect(other.size).toBeGreaterThan(3);                                                                     // different players see different stock
    const visits = new Set<string>(); for (let d = 0; d < 12; d++) visits.add(merchantStock('acc_aaaa', `merchant:${d}`).map((x) => x.id).join(','));
    expect(visits.size).toBeGreaterThan(3);                                                                    // and a new visit is a new draw
  });
  it('buys a slot once; a second buy, a missing slot, a forged item and a different economy id (re-seeding) are all rejected', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, (s) => ({ ...s, currencies: { gold: 900_000, diamonds: 600 }, quests: { ...s.quests, counters: { ...s.quests.counters, [ITEM.dust]: 500 } } }));
    app.clock.t = TUE_VISIT; p.sim.at(TUE_VISIT); const m = await find(app, p, 'wandering_merchant');
    const stock = merchantStock(p.id, m.id), price = stock[0]!.price;
    p.sim.do((e, s) => e.merchantBuy(s, m, 0));
    expect(p.sim.save.currencies.gold).toBe(900_000 - (price.gold ?? 0)); expect(p.sim.save.currencies.diamonds).toBe(600);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(() => p.sim.do((e, s) => e.merchantBuy(s, m, 0))).toThrow(/sold_out/);                              // no second copy
    expect(() => p.sim.do((e, s) => e.merchantBuy(s, m, 9))).toThrow(/no_such_slot/);
    // a device that reseeds its own economy id to see a different stock gets a different txn that the server cannot reproduce
    const cheat = await player(app, (s) => ({ ...s, currencies: { gold: 900_000, diamonds: 600 } }));
    cheat.sim.at(TUE_VISIT + 1000); app.clock.t = TUE_VISIT + 1000;
    const real = merchantStock(cheat.id, m.id).map((x) => x.id).join(','); let fake = 'x';
    const seeds = ['acc_zz1', 'acc_zz2', 'acc_zz3', 'acc_zz4', 'acc_zz5', 'acc_zz6'];
    const alt = seeds.find((sd) => merchantStock(sd, m.id).map((x) => x.id).join(',') !== real)!;
    cheat.sim.save = { ...cheat.sim.save, economyId: alt };
    cheat.sim.do((e, s) => e.merchantBuy(s, m, 0));
    const r = await claim(app, cheat);
    fake = r.body.rejected?.reason;
    expect(['seed_mismatch', 'result_mismatch']).toContain(fake);
  });
  it('there is no way to pay in gems: not enough gold or dust is simply refused', async () => {
    const app = makeApp(MON); live(app); const p = await player(app, (s) => ({ ...s, currencies: { gold: 0, diamonds: 99_999 } }));
    app.clock.t = TUE_VISIT; p.sim.at(TUE_VISIT); const m = await find(app, p, 'wandering_merchant');
    const stock = merchantStock(p.id, m.id);
    for (let i = 0; i < stock.length; i++) expect(() => p.sim.do((e, s) => e.merchantBuy(s, m, i))).toThrow(/not_enough_(gold|dust)/);
  });
});

describe('Lantern Chest', () => {
  const inst = (over: Partial<EventInstance> = {}): EventInstance => ({ id: 'lantern', type: 'lantern_chest', start: 0, end: Number.MAX_SAFE_INTEGER, config: { periodMs: LANTERN_PERIOD_MS, maxCharges: LANTERN_MAX }, live: true, ...over });
  it('starts with 2 charges, holds at most 2, and gains one every 4 hours', () => {
    let s = new Sim(newId(), MON).save; const e = inst(); const rng = mulberry32(3);
    expect(lanternState(s, e, MON).charges).toBe(2);
    for (let i = 0; i < 2; i++) { const r = claimLantern(s, e, MON, rng); expect(r.ok).toBe(true); if (r.ok) s = r.save; }
    expect(claimLantern(s, e, MON, rng)).toMatchObject({ ok: false, reason: 'not_ready' });
    expect(lanternState(s, e, MON + LANTERN_PERIOD_MS - 1).charges).toBe(0);
    expect(lanternState(s, e, MON + LANTERN_PERIOD_MS).charges).toBe(1);
    expect(lanternState(s, e, MON + 3 * LANTERN_PERIOD_MS).charges).toBe(2);
    expect(lanternState(s, e, MON + 30 * LANTERN_PERIOD_MS).charges).toBe(2);                                  // never more than 2
  });
  it('pays gold and Gear Dust, and only now and then a few gems', () => {
    const e = inst(); const rng = mulberry32(11); let gems = 0, gemClaims = 0; const base = new Sim(newId(), MON).save;
    for (let i = 0; i < 2000; i++) {
      const r = claimLantern(base, e, MON, rng);
      if (!r.ok) throw new Error('claim failed');
      const gold = r.save.currencies.gold - base.currencies.gold, dust = getCounter(r.save, ITEM.dust) - getCounter(base, ITEM.dust), g = r.save.currencies.diamonds - base.currencies.diamonds;
      expect(gold).toBeGreaterThanOrEqual(1000); expect(gold).toBeLessThanOrEqual(3000); expect(dust).toBeGreaterThanOrEqual(3); expect(dust).toBeLessThanOrEqual(6);
      if (g) { gemClaims++; gems += g; expect(g).toBe(3); }
    }
    expect(gemClaims / 2000).toBeGreaterThan(0.03); expect(gemClaims / 2000).toBeLessThan(0.08);               // about 5%
  });
  it('through the ledger: claim, claim, refused, wait 4 hours, claim', async () => {
    const app = makeApp(MON); live(app); const p = await player(app);
    const e = await find(app, p, 'lantern_chest');
    p.sim.do((x, s) => x.claimLantern(s, e)); p.sim.at(MON + 1000); app.clock.t = MON + 1000; p.sim.do((x, s) => x.claimLantern(s, e));
    expect(() => p.sim.do((x, s) => x.claimLantern(s, e))).toThrow(/not_ready/);
    expect((await claim(app, p)).body.rejected).toBeNull();
    at(app, p, MON + LANTERN_PERIOD_MS + 2000); p.sim.do((x, s) => x.claimLantern(s, e));
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
});

describe('weekend double drops', () => {
  it('double gold and Gear Dust from story stages only; gems, scrolls and gear are never doubled', () => {
    const e: EventInstance = { id: 'weekend:1', type: 'weekend_double', start: SAT - 12 * 3_600_000, end: SAT + 36 * 3_600_000, config: { mult: 2 }, live: true };
    const grants = [{ item: { kind: 'gold' as const, amount: 800 } }, { item: { kind: 'dust' as const, amount: 5 } }, { item: { kind: 'diamonds' as const, amount: 20 } }, { item: { kind: 'summon_scroll' as const, tier: 'standard' as const, amount: 1 } }, { item: { kind: 'gear' as const, slot: 'ring' as const, rarity: 'rare' as const } }];
    expect(weekendBonus({ id: 'c2s3' }, grants, e, SAT)).toEqual([{ kind: 'gold', amount: 800 }, { kind: 'dust', amount: 5 }]);
    for (const id of ['c2s3:h', 'c2s3:n', 'dungeon:ember_forged:1', 'elite_2', 'boss:old_marrow']) expect(isStoryStage({ id })).toBe(false);
    expect(weekendBonus({ id: 'c2s3:h' }, grants, e, SAT)).toEqual([]); expect(weekendBonus({ id: 'dungeon:ember_forged:1' }, grants, e, SAT)).toEqual([]);
    expect(weekendBonus({ id: 'c2s3' }, grants, e, e.end)).toEqual([]);                                         // outside the window
    expect(weekendBonus({ id: 'c2s3' }, grants, { ...e, live: false }, SAT)).toEqual([]);
  });
  it('through the ledger on a weekend: a story clear pays its gold and dust twice, and the server agrees', async () => {
    const app = makeApp(SAT); live(app); const p = await player(app);
    const w = await find(app, p, 'weekend_double');
    expect(w.type).toBe('weekend_double');
    const stage = p.sim.stage('c1s1');
    p.sim.at(SAT + 1000); app.clock.t = SAT + 1000;
    p.sim.do((e, s) => e.startStage(s, stage));
    const claimData = p.sim.battle('c1s1', 9)!;
    const before = p.sim.save.currencies.gold;
    const r = p.sim.do((e, s) => e.completeStage(s, stage, claimData, w));
    const res = r.txn.result as { grants: { item: { kind: string; amount?: number } }[]; bonus?: { kind: string; amount: number }[] };
    const gold = res.grants.filter((g) => g.item.kind === 'gold').reduce((t, g) => t + (g.item.amount ?? 0), 0);
    expect(res.bonus).toEqual([{ kind: 'gold', amount: gold }]);                                               // a first clear has gold but no dust
    expect(p.sim.save.currencies.gold - before).toBe(gold * 2);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
  it('the same claim on a Monday is refused by the server (window), and a weekend flag on a non-weekend instance fails', async () => {
    const app = makeApp(SAT); live(app); const p = await player(app);
    const w = await find(app, p, 'weekend_double');
    const stage = p.sim.stage('c1s1');
    p.sim.at(SAT + 1000); app.clock.t = SAT + 1000; p.sim.do((e, s) => e.startStage(s, stage));
    const c = p.sim.battle('c1s1', 9)!;
    const monday = Date.UTC(2026, 11, 14, 12); p.sim.at(monday); app.clock.t = monday;
    expect(p.sim.do((e, s) => e.completeStage(s, stage, c, w)).txn.result).not.toHaveProperty('bonus');         // the app adds nothing: the weekend is over
    const t = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    (t[1]!.input as any).weekend = w;                                                                            // ...so a device that pins the old instance on it
    expect((await claim(app, p, t)).body.rejected?.reason).toMatch(/event_closed|result_mismatch/);
  });
});
