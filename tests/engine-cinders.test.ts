// Cinders and the Cinder Shop: app-side engine + service rules (the server tests cover the claim path).
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { mulberry32 } from '../src/core/rng';
import { addCounter, getCounter, newSave } from '../src/engine/rewards';
import { CINDERS, CINDER_FEATURED, EV, cinderBalance, cinderStock, claimLantern, type EventInstance } from '../src/engine/events';
import { protectedView } from '../src/engine/ledgerGuard';
import { buildBundledPack } from '../src/services/content';
import { createLocalEconomy, replayTxnDetailed } from '../src/services/economy';
import { simulate } from './econ-sim';

const content = buildBundledPack();
const T = Date.UTC(2026, 11, 8, 12);
const mk = () => createLocalEconomy({ clock: new FakeClock(T), content });
const fresh = () => newSave('acc_cin', 'C', T, content.heroes.slice(0, 4).map((h) => h.id));
const shop = (over: Partial<EventInstance> = {}): EventInstance => ({ id: 'cshop:2900', type: 'cinder_shop', start: T - 86_400_000, end: T + 86_400_000, config: { rotation: 2900 }, live: true, cinders: true, ...over });

describe('Cinder Shop (service + replay)', () => {
  it('a purchase is a ledgered cinder_buy that replays to the same result, spending Cinders only', () => {
    const s = addCounter(fresh(), EV.cinders, 300), item = cinderStock(shop())[0]!;
    const r = mk().cinderBuy(s, shop(), item.id);
    expect(r.txn.kind).toBe('cinder_buy'); expect(r.txn.input).toEqual({ event: shop(), item: item.id });
    expect(cinderBalance(r.save)).toBe(300 - item.price); expect(r.save.currencies.diamonds).toBe(s.currencies.diamonds);
    expect(replayTxnDetailed(s, r.txn, content).match).toBe(true);
  });
  it('refuses with the shop switch off, outside the rotation, and with too few Cinders', () => {
    const s = addCounter(fresh(), EV.cinders, 300), id = cinderStock(shop())[0]!.id;
    expect(() => mk().cinderBuy(s, shop({ cinders: false }), id)).toThrow(/shop_rewards_off/);
    expect(() => mk().cinderBuy(s, shop({ end: T }), id)).toThrow(/event_closed/);
    expect(() => mk().cinderBuy(fresh(), shop(), id)).toThrow(/not_enough_cinders/);
  });
  it('Cinders are only paid with the switch on, and are part of the protected save view', () => {
    const lan: EventInstance = { id: 'lantern', type: 'lantern_chest', start: 0, end: Number.MAX_SAFE_INTEGER, config: {}, live: true };
    const off = claimLantern(fresh(), lan, T, mulberry32(1)), on = claimLantern(fresh(), { ...lan, cinders: true }, T, mulberry32(1));
    expect(off.ok && getCounter(off.save, EV.cinders)).toBe(0); expect(on.ok && getCounter(on.save, EV.cinders)).toBe(CINDERS.lantern);
    expect(JSON.stringify(protectedView(addCounter(fresh(), EV.cinders, 5)))).not.toBe(JSON.stringify(protectedView(fresh())));
  });
  it('the featured slot is the only gem / Premium Scroll source and alternates by rotation', () => {
    expect(cinderStock(shop()).at(-1)!.id).toBe(CINDER_FEATURED[0]!.id);
    expect(cinderStock(shop({ id: 'cshop:2901', config: { rotation: 2901 } })).at(-1)!.id).toBe(CINDER_FEATURED[1]!.id);
  });
  it('the sim with the shop on keeps the regular week-one shop gems to the single featured item', () => {
    const r = simulate(100, 7, { sessions: [8, 13, 19, 23], events: true, shop: 'gems' });
    expect(r.bySource['event:shop'] ?? 0).toBeLessThanOrEqual(CINDER_FEATURED[0]!.items.reduce((t, i) => t + (i.kind === 'diamonds' ? i.amount : 0), 0));
    expect(r.cinders.earned).toBeGreaterThan(0);
  });
});
