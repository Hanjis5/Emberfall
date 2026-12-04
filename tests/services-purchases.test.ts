import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { PITY, SHARDS_BY_RARITY, SUMMON_COST, SUMMON_RATES, TEN_PULL } from '../src/engine/summon';
import { buildBundledPack } from '../src/services/content';
import { createLocalEconomy } from '../src/services/economy';
import { LocalMockPurchaseProvider, LocalPlaceholderVerifier, ReceiptError, RemoteReceiptVerifier, SUMMON_ODDS_DISCLOSURE, buyDiamonds, grantVerified, type ReceiptVerifier } from '../src/services/purchases';
import { EconomyError } from '../src/services/economy';
import { makeSave } from './services-fixtures';

const eco = () => createLocalEconomy({ clock: new FakeClock(100), content: buildBundledPack() });

describe('buyDiamonds', () => {
  it('provider -> verifier -> economy; idempotent by receiptId', async () => {
    const provider = new LocalMockPurchaseProvider(), verifier = new LocalPlaceholderVerifier(new FakeClock(100), () => false);
    const e = eco();
    const s0 = makeSave('a', { currencies: { gold: 0, diamonds: 0 } });
    const r = await buyDiamonds(provider, verifier, e, s0, 'diamonds_80');
    expect(r.save.currencies.diamonds).toBe(160);
    expect(r.receipt.verifiedBy).toBe('local_placeholder');
    expect(r.duplicate).toBe(false);
    // re-verifying the same token (e.g. restore after reinstall) must not grant twice
    const again = await grantVerified(verifier, e, r.save, 'diamonds_80', r.receipt.receiptId);
    expect(again.duplicate).toBe(true);
    expect(again.save.currencies.diamonds).toBe(160);
    // a second real purchase has a new token and is granted (no first-purchase double)
    const second = await buyDiamonds(provider, verifier, e, r.save, 'diamonds_80');
    expect(second.save.currencies.diamonds).toBe(160 + 80);
  });
  it('rejects free items, unknown skus, failed payments', async () => {
    const v = new LocalPlaceholderVerifier(new FakeClock(1), () => false);
    await expect(buyDiamonds(new LocalMockPurchaseProvider(), v, eco(), makeSave(), 'daily_chest')).rejects.toThrow();
    await expect(buyDiamonds(new LocalMockPurchaseProvider(), v, eco(), makeSave(), 'nope')).rejects.toThrow();
    await expect(buyDiamonds(new LocalMockPurchaseProvider({ failSkus: ['diamonds_80'] }), v, eco(), makeSave(), 'diamonds_80')).rejects.toThrow();
  });
  it('placeholder verifier is disabled online', async () => {
    await expect(new LocalPlaceholderVerifier(new FakeClock(1), () => true).verify('diamonds_80', 't')).rejects.toBeInstanceOf(ReceiptError);
  });
  it('remote verifier posts to /v1/purchases/verify and maps failures', async () => {
    const calls: unknown[] = [];
    const ok = new RemoteReceiptVerifier({ post: async (p, b) => { calls.push([p, b]); return { sku: 'diamonds_80', receiptId: 'GPA.1', provider: 'google_play', verifiedBy: 'server', at: 1 } as never; } });
    const r = await ok.verify('diamonds_80', 'tok', 'acc_1');
    expect(calls).toEqual([['/v1/purchases/verify', { sku: 'diamonds_80', purchaseToken: 'tok', accountId: 'acc_1' }]]);
    const granted = eco().grantPurchase(makeSave('acc_1', { currencies: { gold: 0, diamonds: 0 } }), 'diamonds_80', r);
    expect(granted.save.currencies.diamonds).toBe(160);
    const bad = new RemoteReceiptVerifier({ post: async () => { throw Object.assign(new Error('x'), { status: 402 }); } });
    await expect(bad.verify('diamonds_80', 't', 'a')).rejects.toMatchObject({ code: 'rejected' });
  });
  it('verifier mismatch is rejected', () => {
    const rc = { sku: 'diamonds_500', receiptId: 'r', provider: 'google_play' as const, verifiedBy: 'server' as const, at: 1 };
    expect(() => eco().grantPurchase(makeSave(), 'diamonds_80', rc)).toThrow(EconomyError);
  });
});
const _v: ReceiptVerifier | null = null; void _v;

describe('SUMMON_ODDS_DISCLOSURE', () => {
  it('equals the engine constants', () => {
    for (const t of SUMMON_ODDS_DISCLOSURE.tiers) {
      for (const r of t.rates) expect(r.ratePct / 100).toBeCloseTo(SUMMON_RATES[t.tier][r.rarity as 'common'], 6);
      expect(t.rates.reduce((a, r) => a + r.ratePct, 0)).toBeCloseTo(100, 6);
      expect(t.pity).toEqual({ rareGuaranteedWithin: PITY[t.tier].rare, ultraGuaranteedWithin: PITY[t.tier].ultra, ultraSoftPityStarts: PITY[t.tier].softStart });
      expect(t.cost.amount).toBe(t.tier === 'premium' ? SUMMON_COST.premium.diamonds : SUMMON_COST.standard.gold);
      if (t.tier === 'premium') expect(t.rules.join(' ')).toContain(String(PITY[t.tier].ultra));
      else expect(t.rules.join(' ')).toContain('no pity');
    }
    expect(SUMMON_ODDS_DISCLOSURE.tenPullGuarantee).toContain(String(TEN_PULL));
    expect(SUMMON_ODDS_DISCLOSURE.duplicateShards).toEqual(SHARDS_BY_RARITY);
    expect(SUMMON_ODDS_DISCLOSURE.tiers.map((t) => t.tier)).toEqual(['premium', 'standard']);
  });
});
