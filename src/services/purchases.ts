/**
 * Real-money purchase path: PurchaseProvider (store UI) -> ReceiptVerifier (trust) -> EconomyService.grantPurchase (grant).
 *
 *   provider.purchase(sku)            Google Play Billing sheet; returns purchaseToken
 *   verifier.verify(sku, token, acct) SERVER: Play Developer API purchases.products.get / subscriptionsv2.get,
 *                                     check purchaseState, acknowledge/consume, dedupe by orderId, return VerifiedReceipt
 *   economy.grantPurchase(...)        idempotent by receiptId (save.purchases)
 *
 * Local builds use LocalPlaceholderVerifier (NO verification - labelled 'local_placeholder' and refused online).
 */
import type { EconomyService, TxnResult, VerifiedReceipt } from '../core/economy';
import type { PlayerSave } from '../core/types';
import { CONFIG } from '../core/config';
import { systemClock, type Clock } from '../core/clock';
import { PITY, SHARDS_BY_RARITY, SUMMON_COST, SUMMON_RATES, TEN_PULL, type SummonTier } from '../engine/summon';
import { StoreError, findItem, isRealMoney, type ShopItem } from './catalog';
import { NotImplemented } from './save';

// ---- providers ---------------------------------------------------------------
export interface PurchaseResult { ok: boolean; sku: string; receiptId?: string; purchaseToken?: string; error?: string; }
export interface PurchaseProvider {
  readonly name: string;
  purchase(sku: string): Promise<PurchaseResult>;
  /** Re-deliver still-owned purchases (e.g. after reinstall). */
  restore(): Promise<PurchaseResult[]>;
}

/** DEV/LOCAL ONLY: pretends the payment succeeded. Never contacts any payment system and charges nothing. */
export class LocalMockPurchaseProvider implements PurchaseProvider {
  readonly name = 'local-mock (NO REAL CHARGE)';
  private issued: PurchaseResult[] = [];
  private n = 0;
  constructor(private readonly opts: { failSkus?: string[]; now?: () => number } = {}) {}
  async purchase(sku: string): Promise<PurchaseResult> {
    if (!findItem(sku)) return { ok: false, sku, error: 'Unknown SKU' };
    if (this.opts.failSkus?.includes(sku)) return { ok: false, sku, error: 'Simulated payment failure' };
    const id = `${sku}#mock-${(this.opts.now ?? (() => systemClock.now()))()}-${++this.n}`;
    const r = { ok: true, sku, receiptId: id, purchaseToken: id };
    this.issued.push(r);
    return r;
  }
  async restore(): Promise<PurchaseResult[]> { return [...this.issued]; }
}

/** Release default until Google Play Billing is wired: nothing can be bought, nothing is granted. */
export class UnavailablePurchaseProvider implements PurchaseProvider {
  readonly name = 'unavailable (billing not live)';
  async purchase(sku: string): Promise<PurchaseResult> { return { ok: false, sku, error: 'Purchases are not available in this build yet.' }; }
  async restore(): Promise<PurchaseResult[]> { return []; }
}

/**
 * STUB. Integration plan (Capacitor + Google Play Billing Library 7+):
 *  1. Capacitor plugin (custom or community) wrapping BillingClient; expose: initialize(), queryProductDetails(skus),
 *     launchBillingFlow(sku, obfuscatedAccountId = hash(accountId)), queryPurchases(), acknowledge(token), consume(token).
 *  2. Create matching products in Play Console using the SKUs in shopCatalog (consumables: diamonds_*, gold_*;
 *     one-time: starter_bundle; subscription: ember_pass).
 *  3. purchase(sku): queryProductDetails -> launchBillingFlow -> PurchasesUpdatedListener gives purchaseToken.
 *     Return {ok, sku, purchaseToken}; DO NOT grant or acknowledge client-side.
 *  4. The ReceiptVerifier sends the token to the Worker, which verifies with the Play Developer API, acknowledges
 *     (or consumes) it within 3 days, records it in D1 purchases(receipt unique) and returns a VerifiedReceipt.
 *  5. restore(): queryPurchases() for unconsumed/unacknowledged items; each is re-verified, grantPurchase dedupes.
 */
export class GooglePlayBillingProvider implements PurchaseProvider {
  readonly name = 'google-play-billing (not implemented)';
  purchase(_sku: string): Promise<PurchaseResult> { throw new NotImplemented('GooglePlayBillingProvider.purchase'); }
  restore(): Promise<PurchaseResult[]> { throw new NotImplemented('GooglePlayBillingProvider.restore'); }
}

// ---- verification --------------------------------------------------------------
export interface ReceiptVerifier {
  readonly name: string;
  verify(sku: string, purchaseToken: string, accountId: string): Promise<VerifiedReceipt>;
}
export class ReceiptError extends Error { constructor(public readonly code: 'disabled' | 'rejected' | 'network', m: string) { super(m); this.name = 'ReceiptError'; } }

/**
 * LOCAL PLACEHOLDER - performs NO verification. Marks receipts verifiedBy:'local_placeholder'. Enabled only when
 * !CONFIG.onlineEnabled; EconomyService.grantPurchase independently refuses these receipts when online.
 */
export class LocalPlaceholderVerifier implements ReceiptVerifier {
  readonly name = 'local-placeholder (NOT VERIFIED)';
  constructor(private readonly clock: Clock = systemClock, private readonly online: () => boolean = () => CONFIG.onlineEnabled) {}
  async verify(sku: string, purchaseToken: string): Promise<VerifiedReceipt> {
    if (this.online()) throw new ReceiptError('disabled', 'LocalPlaceholderVerifier is disabled in online builds.');
    return { sku, receiptId: purchaseToken, provider: 'local_mock', verifiedBy: 'local_placeholder', at: this.clock.now() };
  }
}

/** Minimal slice of ApiClient needed here (keeps purchases.ts free of fetch details). */
export interface JsonPoster { post<T>(path: string, body: unknown): Promise<T> }
/**
 * Contract: POST ${CONFIG.apiBase}/v1/purchases/verify   (Authorization: Bearer <session token>)
 *   body     { sku, purchaseToken, accountId }
 *   200      VerifiedReceipt { sku, receiptId (= Play orderId), provider:'google_play', verifiedBy:'server', at }
 *   402/409  token invalid, refunded, pending, or already bound to another account -> ReceiptError('rejected')
 * Server steps: validate sku vs catalog -> Google Play Developer API -> acknowledge/consume -> INSERT purchases
 * (receipt UNIQUE) -> grant via the same economy rules -> return receipt. Re-sending the same token returns the same receipt.
 */
export class RemoteReceiptVerifier implements ReceiptVerifier {
  readonly name = 'remote (server verified)';
  constructor(private readonly api: JsonPoster) {}
  async verify(sku: string, purchaseToken: string, accountId: string): Promise<VerifiedReceipt> {
    try { return await this.api.post<VerifiedReceipt>('/v1/purchases/verify', { sku, purchaseToken, accountId }); }
    catch (e) { throw new ReceiptError((e as { status?: number }).status ? 'rejected' : 'network', e instanceof Error ? e.message : String(e)); }
  }
}

// ---- flow ----------------------------------------------------------------------
export interface BuyOutcome extends TxnResult { receipt: VerifiedReceipt; duplicate: boolean }
/** provider.purchase -> verifier.verify -> economy.grantPurchase. Idempotent: replaying the same receipt grants nothing. */
export async function buyDiamonds(provider: PurchaseProvider, verifier: ReceiptVerifier, economy: EconomyService, save: PlayerSave, sku: string): Promise<BuyOutcome> {
  const item: ShopItem | undefined = findItem(sku);
  if (!item) throw new StoreError('unknown_sku', `Unknown SKU ${sku}`);
  if (!isRealMoney(item)) throw new StoreError('unknown_sku', `${sku} is not a real-money item`);
  const p = await provider.purchase(sku);
  const token = p.purchaseToken ?? p.receiptId;
  if (!p.ok || !token) throw new StoreError('unknown_sku', p.error ?? 'Purchase failed');
  return grantVerified(verifier, economy, save, sku, token);
}
/** Used by buyDiamonds and by restore flows (provider.restore() tokens). */
export async function grantVerified(verifier: ReceiptVerifier, economy: EconomyService, save: PlayerSave, sku: string, token: string): Promise<BuyOutcome> {
  const receipt = await verifier.verify(sku, token, save.accountId);
  const r = economy.grantPurchase(save, sku, receipt);
  return { ...r, receipt, duplicate: (r.txn.result as { duplicate?: boolean } | null)?.duplicate === true };
}

// ---- odds disclosure (for the UI odds screen; derived from engine constants) ----------------------------------
const TIER_LABEL: Record<SummonTier, string> = { premium: 'Premium Summon', standard: 'Standard Summon' };
const pct = (x: number) => Math.round(x * 10000) / 100;
export interface OddsDisclosure {
  tiers: { tier: SummonTier; label: string; rates: { rarity: string; ratePct: number }[];
    pity: { rareGuaranteedWithin: number; ultraGuaranteedWithin: number; ultraSoftPityStarts: number };
    cost: { currency: 'diamonds' | 'gold'; amount: number; scrolls: number }; rules: string[] }[];
  tenPullGuarantee: string;
  duplicateShards: Record<string, number>;
  notes: string[];
}
export const SUMMON_ODDS_DISCLOSURE: OddsDisclosure = {
  tiers: (['premium', 'standard'] as SummonTier[]).map((tier) => {
    const r = SUMMON_RATES[tier], p = PITY[tier];
    const cost = tier === 'premium' ? { currency: 'diamonds' as const, amount: SUMMON_COST.premium.diamonds, scrolls: SUMMON_COST.premium.scrolls }
      : { currency: 'gold' as const, amount: SUMMON_COST.standard.gold, scrolls: SUMMON_COST.standard.scrolls };
    return { tier, label: TIER_LABEL[tier],
      rates: (['common', 'uncommon', 'rare', 'ultra_rare'] as const).map((k) => ({ rarity: k, ratePct: pct(r[k]) })),
      pity: { rareGuaranteedWithin: p.rare, ultraGuaranteedWithin: p.ultra, ultraSoftPityStarts: p.softStart },
      cost,
      rules: tier === 'standard'
        ? ['Gold summons have no pity and never give Ultra Rare heroes.', 'They do not change the Premium pity counters.']
        : [
          `A Rare or better hero is guaranteed at least once every ${p.rare} summons.`,
          `An Ultra Rare hero is guaranteed within ${p.ultra} summons. From summon ${p.softStart} onward the Ultra Rare chance rises with every summon without one.`,
          'The pity counters reset when you receive a hero of that rarity or better.',
        ] };
  }),
  tenPullGuarantee: `Every set of ${TEN_PULL} Premium summons contains at least one Rare or better hero.`,
  duplicateShards: { ...SHARDS_BY_RARITY },
  notes: ['Rates are per summon before pity. Heroes are chosen uniformly among those of the rarity rolled.', 'Duplicate heroes convert to shards.'],
};
