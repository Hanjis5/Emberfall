import { describe, expect, it } from 'vitest';
import { GooglePlayBillingProvider, LocalMockPurchaseProvider, StoreError, applyPurchase, buy, shopCatalog, emberPassActive, SCROLL_PREMIUM_KEY, DAY_MS } from '../src/services/store';
import { makeSave } from './services-fixtures';

describe('store', () => {
  it('catalog has required SKUs', () => {
    const skus = shopCatalog.map((i) => i.sku);
    for (const s of ['diamonds_80', 'diamonds_500', 'diamonds_1200', 'diamonds_2500', 'diamonds_6500', 'ember_pass', 'starter_bundle', 'daily_chest', 'convert_50'])
      expect(skus).toContain(s);
    expect(new Set(skus).size).toBe(skus.length);
  });

  it('diamond pack: first purchase doubles base, later gives base+bonus; idempotent per receipt', () => {
    const s0 = makeSave('a', { currencies: { gold: 0, diamonds: 0 } });
    const r1 = applyPurchase(s0, 'diamonds_500', 100, 'diamonds_500#r1');
    expect(r1.save.currencies.diamonds).toBe(500 + 500 + 40);
    const dup = applyPurchase(r1.save, 'diamonds_500', 200, 'diamonds_500#r1');
    expect(dup.receipt.duplicate).toBe(true);
    expect(dup.save).toBe(r1.save);
    const r2 = applyPurchase(r1.save, 'diamonds_500', 300, 'diamonds_500#r2');
    expect(r2.save.currencies.diamonds).toBe(1040 + 540);
    expect(r2.save.purchases).toHaveLength(2);
    expect(s0.currencies.diamonds).toBe(0); // input not mutated
  });

  it('starter bundle is one-time and grants scrolls', () => {
    const a = applyPurchase(makeSave(), 'starter_bundle', 1);
    expect(a.save.quests.counters[SCROLL_PREMIUM_KEY]).toBe(5);
    expect(() => applyPurchase(a.save, 'starter_bundle', 2)).toThrow(StoreError);
  });

  it('daily chest has a 24h cooldown', () => {
    const a = applyPurchase(makeSave(), 'daily_chest', 1000);
    expect(a.save.currencies.gold).toBe(100 + 5000);
    expect(() => applyPurchase(a.save, 'daily_chest', 1000 + DAY_MS - 1)).toThrow(/cooldown/);
    expect(applyPurchase(a.save, 'daily_chest', 1000 + DAY_MS).save.currencies.gold).toBe(100 + 10_000);
  });

  it('conversion spends diamonds; insufficient fails', () => {
    const a = applyPurchase(makeSave('a', { currencies: { gold: 0, diamonds: 60 } }), 'convert_50', 1);
    expect(a.save.currencies).toEqual({ gold: 10_000, diamonds: 10 });
    expect(() => applyPurchase(a.save, 'convert_50', 2)).toThrow(StoreError);
  });

  it('ember pass enables daily claims for 30 days', () => {
    const s0 = makeSave();
    expect(() => applyPurchase(s0, 'ember_pass_daily', 1)).toThrow(StoreError);
    const p = applyPurchase(s0, 'ember_pass', 1).save;
    expect(emberPassActive(p, 2)).toBe(true);
    expect(applyPurchase(p, 'ember_pass_daily', 2).save.currencies.diamonds).toBeGreaterThan(p.currencies.diamonds);
    expect(emberPassActive(p, 1 + 31 * DAY_MS)).toBe(false);
  });

  it('mock provider flow works; Google Play stub throws; unknown sku rejected', async () => {
    const prov = new LocalMockPurchaseProvider();
    const { save, receipt } = await buy(prov, makeSave(), 'diamonds_80', 5);
    expect(receipt.sku).toBe('diamonds_80');
    expect(save.currencies.diamonds).toBe(100 + 160);
    expect(await prov.restore()).toHaveLength(1);
    await expect(buy(new LocalMockPurchaseProvider({ failSkus: ['diamonds_80'] }), makeSave(), 'diamonds_80', 5)).rejects.toThrow();
    expect(await new GooglePlayBillingProvider(() => null, async () => { throw new Error('no plugin'); }).purchase('diamonds_80')).toMatchObject({ ok: false });
    expect(() => applyPurchase(makeSave(), 'nope', 1)).toThrow(StoreError);
  });
});

describe('shop value vs free income', () => {
  it('passes stay worth less than 5x their price and a month of both stays under free monthly gems', async () => {
    const { findItem, EMBER_PASS_DAYS } = await import('../src/services/catalog');
    const ember = findItem('ember_pass_daily')!.grants.diamonds! * EMBER_PASS_DAYS + findItem('ember_pass')!.grants.diamonds!;
    const energy = findItem('energy_pass_daily')!.grants.diamonds! * EMBER_PASS_DAYS;
    expect(ember).toBeLessThanOrEqual(3000);
    expect(energy).toBeLessThanOrEqual(1000);
  });
});
