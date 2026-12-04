// Events batch 2, part 1: Cinders (event currency) and the Cinder Shop. Ledgered, replayed, server-scheduled, behind EVENT_SHOP_REWARDS.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bearer, makeApp, registerUser, seedAuth, type TestApp } from './helpers';
import { Sim } from './sim';
import { CONTENT } from '../src/content';
import { loadAuth } from '../src/ledger';
import {
  CINDERS, CINDER_FEATURED, CINDER_POOL, CINDER_SLOTS, EV, EVENT_KINDS, cinderBalance, cinderBuy, cinderStock, claimCalendar, weekendCinders, type EventInstance,
} from '../../src/engine/events';
import { ITEM, addCounter, getCounter, DAY_MS } from '../../src/engine/rewards';
import { mulberry32 } from '../../src/core/rng';
import { diffProtected } from '../../src/engine/ledgerGuard';
import type { EconomyTxn } from '../../src/core/economy';
import type { PlayerSave } from '../../src/core/types';

const MON = Date.UTC(2026, 11, 7, 12), SAT = Date.UTC(2026, 11, 12, 12), NEXT_MON = Date.UTC(2026, 11, 14, 12);
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-c1c1-c2c2-c3c3-c4c4c4c4c4c4`;
interface P { id: string; h: Record<string, string>; sim: Sim }
async function player(app: TestApp, tweak?: (s: PlayerSave) => PlayerSave): Promise<P> {
  const sim = new Sim(newId(), app.clock.t);
  const r = await registerUser(app, `cin${n}@example.com`, { displayName: `Cinder${n}`, guestSave: sim.save });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  if (tweak) { sim.save = tweak(sim.save); seedAuth(app, sim.save); }
  return { id: sim.id, h: bearer(r.token), sim };
}
const events = async (app: TestApp, p: P) => (await app.call('GET', '/v1/events', undefined, p.h)).body as { events: EventInstance[]; upcoming: EventInstance[]; rewardsLive: boolean; shopLive: boolean };
const find = async (app: TestApp, p: P, type: string) => (await events(app, p)).events.find((e) => e.type === type)!;
const claim = (app: TestApp, p: P, txns: EconomyTxn[] = p.sim.txns) => app.call('POST', '/v1/economy/claim', { txns }, p.h);
const auth = async (app: TestApp, p: P) => (await loadAuth(app.env, p.id))!.save;
const allOn = (app: TestApp) => { app.env.EVENT_REWARDS = '1'; app.env.EVENT_SHOP_REWARDS = '1'; };
const withCinders = (k: number) => (s: PlayerSave): PlayerSave => addCounter(s, EV.cinders, k);
const withDailies = (s: PlayerSave): PlayerSave => ({ ...s, quests: { ...s.quests, claimed: CONTENT.quests.filter((q) => q.kind === 'daily').slice(0, 3).map((q) => q.id) } });

describe('Cinders: the switch (EVENT_SHOP_REWARDS, approved, "1" in wrangler.toml, off in the test env by default; separate from EVENT_REWARDS)', () => {
  it('is "0" in wrangler.toml, and event rewards stay approved', () => {
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    expect(toml).toMatch(/^EVENT_SHOP_REWARDS = "1"/m);
    expect(toml).toMatch(/^EVENT_REWARDS = "1"/m); expect(toml).toMatch(/^ARENA_REWARDS = "1"/m); expect(toml).toMatch(/^LB_REWARDS = "1"/m);
  });
  it('while off: events still pay their normal rewards but no Cinders; the shop is listed and refuses (app and server)', async () => {
    const app = makeApp(MON); app.env.EVENT_REWARDS = '1'; const p = await player(app, withCinders(500));
    const v = await events(app, p);
    expect(v.rewardsLive).toBe(true); expect(v.shopLive).toBe(false);
    const cal = v.events.find((e) => e.type === 'login_calendar')!, shop = v.events.find((e) => e.type === 'cinder_shop')!;
    expect(cal.cinders).toBe(false); expect(shop).toBeTruthy();
    const r = p.sim.do((e, s) => e.claimCalendar(s, cal));
    expect((r.txn.result as { cinders?: number }).cinders).toBeUndefined();
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(cinderBalance(await auth(app, p))).toBe(500);                                                       // nothing added
    expect(() => p.sim.do((e, s) => e.cinderBuy(s, shop, cinderStock(shop)[0]!.id))).toThrow(/shop_rewards_off/);
    const forged = { ...shop, cinders: true };                                                                  // a client that pretends the shop is open
    p.sim.do((e, s) => e.cinderBuy(s, forged, cinderStock(shop)[0]!.id));
    expect((await claim(app, p)).body.rejected?.reason).toBe('rewards_off');
    expect(cinderBalance(await auth(app, p))).toBe(500);
  });
  it('a calendar claim that pretends Cinders are on is refused while off', async () => {
    const app = makeApp(MON); app.env.EVENT_REWARDS = '1'; const p = await player(app);
    const cal = { ...(await find(app, p, 'login_calendar')), cinders: true };
    p.sim.do((e, s) => e.claimCalendar(s, cal));
    expect((await claim(app, p)).body.rejected?.reason).toBe('rewards_off');
  });
  it('the shop switch never works without EVENT_REWARDS', async () => {
    const app = makeApp(MON); app.env.EVENT_SHOP_REWARDS = '1'; const p = await player(app);
    const v = await events(app, p);
    expect(v.rewardsLive).toBe(false); expect(v.shopLive).toBe(false);
  });
  it('with both on, a claim whose Cinders flag is dropped is a mismatch (cannot opt out of the server\'s own state)', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app);
    const cal = { ...(await find(app, p, 'login_calendar')), cinders: false };
    p.sim.do((e, s) => e.claimCalendar(s, cal));
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_mismatch');
  });
});

describe('Cinders: earned from event claims only, replayed by the server', () => {
  it('calendar, lantern and wheel spins pay Cinders; the server agrees exactly', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app, withDailies);
    const v = await events(app, p);
    const get = (t: string) => v.events.find((e) => e.type === t)!;
    p.sim.do((e, s) => e.claimCalendar(s, get('login_calendar')));
    p.sim.do((e, s) => e.claimLantern(s, get('lantern_chest')));
    p.sim.do((e, s) => e.collectWheelTokens(s, get('ember_wheel'))); p.sim.do((e, s) => e.spinWheel(s, get('ember_wheel')));
    expect(cinderBalance(p.sim.save)).toBe(CINDERS.calendar + CINDERS.lantern + CINDERS.wheelSpin);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(cinderBalance(await auth(app, p))).toBe(CINDERS.calendar + CINDERS.lantern + CINDERS.wheelSpin);
    expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
  it('weekend story clears pay Cinders up to the daily cap; other stages pay none', () => {
    const e: EventInstance = { id: 'weekend:1', type: 'weekend_double', start: SAT - DAY_MS, end: SAT + DAY_MS, config: { mult: 2 }, live: true, cinders: true };
    let s = new Sim('acc_pure', SAT).save, total = 0;
    for (let i = 0; i < 30; i++) { const r = weekendCinders(s, { id: 'c1s1' }, e, SAT); s = r.save; total += r.cinders; }
    expect(total).toBe(CINDERS.weekendDailyCap); expect(cinderBalance(s)).toBe(CINDERS.weekendDailyCap);
    expect(weekendCinders(s, { id: 'c1s1' }, e, SAT + DAY_MS / 2).cinders).toBe(CINDERS.weekendClear);         // a new UTC day (Sunday) opens a new cap
    expect(weekendCinders(s, { id: 'c1s1:h' }, e, SAT).cinders).toBe(0);
    expect(weekendCinders(s, { id: 'c1s1' }, { ...e, cinders: false }, SAT).cinders).toBe(0);
    expect(weekendCinders(s, { id: 'c1s1' }, e, e.end).cinders).toBe(0);
  });
  it('a weekend story clear pays Cinders through the ledger and the server replays it', async () => {
    const app = makeApp(SAT); allOn(app); const p = await player(app);
    const w = await find(app, p, 'weekend_double'); const stage = p.sim.stage('c1s1');
    p.sim.at(SAT + 1000); app.clock.t = SAT + 1000; p.sim.do((e, s) => e.startStage(s, stage));
    const c = p.sim.battle('c1s1', 9)!;
    const r = p.sim.do((e, s) => e.completeStage(s, stage, c, w));
    expect((r.txn.result as { cinders?: number }).cinders).toBe(CINDERS.weekendClear);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(cinderBalance(await auth(app, p))).toBe(CINDERS.weekendClear);
  });
  it('a save edited to hold more Cinders differs from the server\'s record (ledger guard)', () => {
    const s = new Sim('acc_guard', MON).save;
    expect(diffProtected(s, withCinders(999)(s))).toEqual(['items']);
    expect(diffProtected(s, addCounter(s, `${EV.cinderShop}cshop:1:gems`, -1))).toEqual(['items']);       // nor can purchase counts be wiped
  });
  it('a forged Cinder amount in a claim result is rejected', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app);
    const cal = await find(app, p, 'login_calendar');
    p.sim.do((e, s) => e.claimCalendar(s, cal));
    const t = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    (t[0]!.result as { cinders: number }).cinders = 5_000;
    expect((await claim(app, p, t)).body.rejected?.reason).toBe('result_mismatch');
    expect(cinderBalance(await auth(app, p))).toBe(0);
  });
});

describe('Cinder Shop: Cinders only, per-rotation limits, server-scheduled rotation', () => {
  it('the rotation is a server row: Monday 00:00 to Monday 00:00 UTC, the same stock for everyone, featured slot alternating gems / Premium Scroll', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app);
    const shop = await find(app, p, 'cinder_shop');
    expect(new Date(shop.start).getUTCDay()).toBe(1); expect(new Date(shop.start).getUTCHours()).toBe(0); expect(shop.end - shop.start).toBe(7 * DAY_MS);
    expect(shop.cinders).toBe(true);
    const stock = cinderStock(shop);
    expect(stock).toHaveLength(CINDER_SLOTS + 1); expect(new Set(stock.map((x) => x.id)).size).toBe(CINDER_SLOTS + 1);
    expect(cinderStock(shop).map((x) => x.id)).toEqual(stock.map((x) => x.id));                                     // fixed for the rotation
    expect((await events(app, p)).upcoming.find((e) => e.type === 'cinder_shop')?.start).toBe(shop.end);                // the countdown to the next rotation
    app.clock.t = NEXT_MON; const next = await find(app, p, 'cinder_shop');
    expect(next.id).not.toBe(shop.id);
    expect(cinderStock(next).at(-1)!.id).not.toBe(stock.at(-1)!.id);                                                 // featured alternates
  });
  it('prices are Cinders only; gems and Premium Scrolls appear only as the single featured item, limit 1', () => {
    for (const it of [...CINDER_POOL, ...CINDER_FEATURED]) { expect(it.price).toBeGreaterThan(0); expect(it.limit).toBeGreaterThanOrEqual(1); }
    for (const it of CINDER_POOL) expect(it.items.some((i) => i.kind === 'diamonds' || (i.kind === 'summon_scroll' && i.tier === 'premium'))).toBe(false);
    for (const it of CINDER_FEATURED) expect(it.limit).toBe(1);
    expect(EVENT_KINDS).toContain('cinder_buy');
  });
  it('buys up to the limit and spends exactly the price; the server replays it', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app, withCinders(1_000));
    const shop = await find(app, p, 'cinder_shop'), item = cinderStock(shop)[0]!;
    for (let i = 0; i < item.limit; i++) p.sim.do((e, s) => e.cinderBuy(s, shop, item.id));
    expect(cinderBalance(p.sim.save)).toBe(1_000 - item.limit * item.price);
    expect(() => p.sim.do((e, s) => e.cinderBuy(s, shop, item.id))).toThrow(/sold_out/);
    expect(p.sim.save.currencies.diamonds).toBe(600);                                                                // never touches gems
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
  it('over the limit: a device that wipes its own purchase counter is rejected by the server\'s record', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app, withCinders(1_000));
    const shop = await find(app, p, 'cinder_shop'), item = cinderStock(shop).at(-1)!;                                // the featured item, limit 1
    p.sim.do((e, s) => e.cinderBuy(s, shop, item.id));
    expect((await claim(app, p)).body.rejected).toBeNull();
    p.sim.save = { ...p.sim.save, quests: { ...p.sim.save.quests, counters: { ...p.sim.save.quests.counters, [`${EV.cinderShop}${shop.id}:${item.id}`]: 0 } } };
    p.sim.do((e, s) => e.cinderBuy(s, shop, item.id));
    const r = await claim(app, p);
    expect(r.body.rejected).toMatchObject({ kind: 'cinder_buy' });
    expect(getCounter(await auth(app, p), `${EV.cinderShop}${shop.id}:${item.id}`)).toBe(1);
  });
  it('double-spend: Cinders spent once cannot be spent again (device-edited balance, replayed batch)', async () => {
    const app = makeApp(MON); allOn(app);
    const p0 = await player(app); const shop = await find(app, p0, 'cinder_shop'); const it = cinderStock(shop).find((x) => x.limit >= 2)!;
    const p = await player(app, withCinders(it.price));                                                              // enough for exactly one
    p.sim.do((e, s) => e.cinderBuy(s, shop, it.id));
    expect(() => p.sim.do((e, s) => e.cinderBuy(s, shop, it.id))).toThrow(/not_enough_cinders/);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect((await claim(app, p)).body.skipped).toBe(1);                                                              // the same batch again: no second purchase
    p.sim.save = withCinders(it.price)(p.sim.save);                                                                  // the device gives itself the Cinders back
    p.sim.do((e, s) => e.cinderBuy(s, shop, it.id));
    const r = await claim(app, p);
    expect(r.body.rejected).toMatchObject({ kind: 'cinder_buy' });
    expect(cinderBalance(await auth(app, p))).toBe(0);
  });
  it('a forged purchase (item not in this rotation, extra input, forged grants) is rejected', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app, withCinders(1_000));
    const shop = await find(app, p, 'cinder_shop'), stock = cinderStock(shop).map((x) => x.id);
    const missing = [...CINDER_POOL, ...CINDER_FEATURED].find((x) => !stock.includes(x.id))!;
    expect(() => p.sim.do((e, s) => e.cinderBuy(s, shop, missing.id))).toThrow(/no_such_item/);
    p.sim.do((e, s) => e.cinderBuy(s, shop, stock[0]!));
    const t = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    const asMissing = JSON.parse(JSON.stringify(t)) as EconomyTxn[]; (asMissing[0]!.input as any).item = missing.id;
    expect((await claim(app, p, asMissing)).body.rejected?.reason).toMatch(/no_such_item|result_mismatch/);
    const extra = JSON.parse(JSON.stringify(t)) as EconomyTxn[]; (extra[0]!.input as any).payWith = 'gems';
    expect((await claim(app, p, extra)).body.rejected?.reason).toBe('invalid_input');
    const rich = JSON.parse(JSON.stringify(t)) as EconomyTxn[]; rich[0]!.deltas.diamonds += 500;
    expect((await claim(app, p, rich)).body.rejected?.reason).toBe('result_mismatch');
    const cheap = JSON.parse(JSON.stringify(t)) as EconomyTxn[]; (cheap[0]!.result as any).price = 0;
    expect((await claim(app, p, cheap)).body.rejected?.reason).toBe('result_mismatch');
    const fakeShop = { ...shop, config: { rotation: (shop.config.rotation ?? 0) + 1 } };                                 // claim the other featured item
    const p2 = await player(app, withCinders(1_000));
    p2.sim.do((e, s) => e.cinderBuy(s, fakeShop, cinderStock(fakeShop).at(-1)!.id));
    expect((await claim(app, p2)).body.rejected?.reason).toBe('event_mismatch');
    expect(cinderBalance(await auth(app, p2))).toBe(1_000);
  });
  it('outside the rotation: last week\'s rotation is closed in the app, and a widened window or stale claim is refused', async () => {
    const app = makeApp(MON); allOn(app); const p = await player(app, withCinders(1_000));
    const shop = await find(app, p, 'cinder_shop'), item = cinderStock(shop)[0]!;
    app.clock.t = NEXT_MON; p.sim.at(NEXT_MON);
    expect(() => p.sim.do((e, s) => e.cinderBuy(s, shop, item.id))).toThrow(/event_closed/);
    p.sim.do((e, s) => e.cinderBuy(s, { ...shop, end: shop.end + 7 * DAY_MS }, item.id));
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_mismatch');
    const q = await player(app, withCinders(1_000));
    app.clock.t = MON; q.sim.at(MON); const cur = await find(app, q, 'cinder_shop');
    q.sim.at(shop.end - 60_000); q.sim.do((e, s) => e.cinderBuy(s, cur, item.id));                                    // the device was wound back into last week
    app.clock.t = NEXT_MON;
    expect((await claim(app, q)).body.rejected?.reason).toBe('event_stale');
  });
  it('a device clock set forward into the next rotation does not open it', async () => {
    const app = makeApp(NEXT_MON); allOn(app); const p0 = await player(app); const next = await find(app, p0, 'cinder_shop');
    app.clock.t = MON; const p = await player(app, withCinders(1_000));
    p.sim.at(NEXT_MON); p.sim.do((e, s) => e.cinderBuy(s, next, cinderStock(next)[0]!.id));
    expect((await claim(app, p)).body.rejected?.reason).toBe('clock_ahead');
    expect(cinderBalance(await auth(app, p))).toBe(1_000);
  });
  it('the pure rules agree: gate, switch, balance', () => {
    const e: EventInstance = { id: 'cshop:9', type: 'cinder_shop', start: MON - DAY_MS, end: MON + DAY_MS, config: { rotation: 9 }, live: true, cinders: true };
    const s = new Sim('acc_pure2', MON).save, rng = mulberry32(1), id = cinderStock(e)[0]!.id;
    expect(cinderBuy(s, e, id, MON, rng)).toMatchObject({ ok: false, reason: 'not_enough_cinders' });
    expect(cinderBuy(withCinders(500)(s), { ...e, cinders: false }, id, MON, rng)).toMatchObject({ ok: false, reason: 'shop_rewards_off' });
    expect(cinderBuy(withCinders(500)(s), { ...e, live: false }, id, MON, rng)).toMatchObject({ ok: false, reason: 'event_rewards_off' });
    expect(cinderBuy(withCinders(500)(s), e, id, MON, rng).ok).toBe(true);
    expect(claimCalendar(s, { id: 'calendar', type: 'login_calendar', start: 0, end: Number.MAX_SAFE_INTEGER, config: {}, live: true, cinders: false }, MON, rng)).toMatchObject({ ok: true, cinders: 0 });
    expect(getCounter(s, ITEM.wheelToken)).toBe(0);
  });
});
