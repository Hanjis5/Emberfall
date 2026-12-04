import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import type { VerifiedReceipt } from '../src/core/economy';
import type { PlayerSave } from '../src/core/types';
import { chooseBilling } from '../src/services/bootstrap';
import { createLocalEconomy } from '../src/services/economy';
import { GooglePlayBillingProvider, LocalMockPurchaseProvider, LocalPlaceholderVerifier, PlayServerVerifier, UnavailablePurchaseProvider, buyDiamonds, recoverPurchases, type NativePurchasesLike, type NativeTransaction, type PurchaseCloud } from '../src/services/purchases';
import { createEmptySave } from '../src/services/save';
import { buildBundledPack } from '../src/services/content';
import type { CloudService } from '../src/services/remote/cloud';

const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
function fakeNative(over: Partial<NativePurchasesLike> = {}) {
  const calls: unknown[] = [];
  const held: NativeTransaction[] = [];
  const p: NativePurchasesLike = {
    async configure(o) { calls.push(['configure', o]); },
    async isBillingSupported() { return { isBillingSupported: true }; },
    async purchaseProduct(o) { calls.push(['purchase', o]); const t = { productIdentifier: o.productIdentifier, purchaseToken: `tok-${o.productIdentifier}`, orderId: 'GPA.1', purchaseState: '1', isAcknowledged: false }; held.push(t); return t; },
    async getPurchases() { return { purchases: held }; },
    ...over,
  };
  return { p, calls, held };
}

describe('billing selection', () => {
  const base = { online: true, native: true, testBuild: false, cloud: {} as CloudService, api: null, clock: new FakeClock(0) };
  it('mock is the default: mock provider in test builds, nothing purchasable in release builds', () => {
    expect(chooseBilling({ ...base, mode: 'mock', testBuild: true }).purchaseProvider).toBeInstanceOf(LocalMockPurchaseProvider);
    expect(chooseBilling({ ...base, mode: 'mock' }).purchaseProvider).toBeInstanceOf(UnavailablePurchaseProvider);
    expect(chooseBilling({ ...base, mode: 'mock', online: false, cloud: null }).verifier).toBeInstanceOf(LocalPlaceholderVerifier);
  });
  it('play needs native + online + cloud; otherwise it falls back to the mock choice', () => {
    const play = chooseBilling({ ...base, mode: 'play' });
    expect(play.purchaseProvider).toBeInstanceOf(GooglePlayBillingProvider);
    expect(play.verifier).toBeInstanceOf(PlayServerVerifier);
    expect(chooseBilling({ ...base, mode: 'play', native: false }).purchaseProvider).toBeInstanceOf(UnavailablePurchaseProvider);
    expect(chooseBilling({ ...base, mode: 'play', online: false, cloud: null }).purchaseProvider).toBeInstanceOf(UnavailablePurchaseProvider);
  });
});

describe('GooglePlayBillingProvider (fake plugin)', () => {
  it('buys as an unacknowledged inapp purchase tagged with sha256(account id)', async () => {
    const { p, calls } = fakeNative();
    const prov = new GooglePlayBillingProvider(() => 'acc_cloud', async () => p);
    const r = await prov.purchase('diamonds_500');
    expect(r).toEqual({ ok: true, sku: 'diamonds_500', purchaseToken: 'tok-diamonds_500', receiptId: 'GPA.1' });
    expect(calls).toContainEqual(['configure', { autoFinishTransactions: false }]);
    expect(calls).toContainEqual(['purchase', { productIdentifier: 'diamonds_500', productType: 'inapp', appAccountToken: await sha('acc_cloud'), isConsumable: false, autoAcknowledgePurchases: false }]);
  });
  it('refuses unknown skus, signed-out players, pending payments and cancellations', async () => {
    const { p } = fakeNative();
    expect((await new GooglePlayBillingProvider(() => 'a', async () => p).purchase('nope')).ok).toBe(false);
    expect((await new GooglePlayBillingProvider(() => null, async () => p).purchase('diamonds_80')).error).toMatch(/Sign in/);
    const pending = fakeNative({ async purchaseProduct() { return { purchaseToken: 'x', purchaseState: '2' }; } });
    expect((await new GooglePlayBillingProvider(() => 'a', async () => pending.p).purchase('diamonds_80')).error).toMatch(/pending/);
    const cancel = fakeNative({ async purchaseProduct() { throw new Error('USER_CANCELED'); } });
    expect((await new GooglePlayBillingProvider(() => 'a', async () => cancel.p).purchase('diamonds_80')).error).toBe('Purchase cancelled.');
  });
});

describe('server-granted purchases', () => {
  const content = buildBundledPack();
  const receipt = (sku: string): VerifiedReceipt => ({ sku, receiptId: 'GPA.1', provider: 'google_play', verifiedBy: 'server', at: 5 });
  it('buyDiamonds adopts the server state and never grants locally', async () => {
    const save = createEmptySave('acc_local', 'P');
    const served: PlayerSave = { ...save, rngNonce: save.rngNonce + 1, currencies: { ...save.currencies, diamonds: save.currencies.diamonds + 1000 } };
    const calls: unknown[] = [];
    const cloud: PurchaseCloud = { async verifyPurchase(local, sku, token) { calls.push([local.accountId, sku, token]); return { receipt: receipt(sku), save: served, txn: null, duplicate: false }; } };
    const { p } = fakeNative();
    const econ = createLocalEconomy({ clock: new FakeClock(5), content });
    const out = await buyDiamonds(new GooglePlayBillingProvider(() => 'acc_cloud', async () => p), new PlayServerVerifier(cloud), econ, save, 'diamonds_1200');
    expect(out.save).toBe(served);
    expect(out.receipt.verifiedBy).toBe('server');
    expect(calls).toEqual([['acc_local', 'diamonds_1200', 'tok-diamonds_1200']]);
  });
  it('recoverPurchases re-sends what Play still holds unacknowledged', async () => {
    const { p, held } = fakeNative();
    held.push({ productIdentifier: 'gold_20k', purchaseToken: 'tok-old', purchaseState: '1', isAcknowledged: false }, { productIdentifier: 'diamonds_80', purchaseToken: 'tok-done', purchaseState: '1', isAcknowledged: true });
    const sent: string[] = [];
    const save = createEmptySave('acc_local', 'P');
    const cloud: PurchaseCloud = { async verifyPurchase(_l, sku, token) { sent.push(token); return { receipt: receipt(sku), save: { ...save, rngNonce: 9 }, txn: null, duplicate: false }; } };
    const out = await recoverPurchases(new GooglePlayBillingProvider(() => 'a', async () => p), new PlayServerVerifier(cloud), save);
    expect(sent).toEqual(['tok-old']);
    expect(out?.rngNonce).toBe(9);
    expect(await recoverPurchases(new LocalMockPurchaseProvider(), new LocalPlaceholderVerifier(new FakeClock(0), () => false), save)).toBeNull();
  });
});
