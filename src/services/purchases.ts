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

/** The slice of @capgo/native-purchases (8.x, Google Play Billing Library) this app uses. Structural, so tests fake it. */
export interface NativePurchasesLike {
  configure?(o: { autoFinishTransactions?: boolean }): Promise<void>;
  isBillingSupported(): Promise<{ isBillingSupported: boolean }>;
  purchaseProduct(o: { productIdentifier: string; productType?: string; appAccountToken?: string; isConsumable?: boolean; autoAcknowledgePurchases?: boolean }): Promise<NativeTransaction>;
  getPurchases(o?: { productType?: string }): Promise<{ purchases: NativeTransaction[] }>;
}
export interface NativeTransaction { transactionId?: string; productIdentifier?: string; purchaseToken?: string; orderId?: string; purchaseState?: string; isAcknowledged?: boolean }

async function loadNativePurchases(): Promise<NativePurchasesLike> {
  const m = await import('@capgo/native-purchases');
  return m.NativePurchases as unknown as NativePurchasesLike;
}
const sha256Hex = async (text: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Google Play Billing through @capgo/native-purchases (BILLING_MODE 'play', native app, online build only).
 *  - Products in Play Console use the catalog SKUs as product ids, all as one-time ("inapp") products.
 *  - The purchase is NOT acknowledged or consumed on the device (autoFinishTransactions / autoAcknowledgePurchases off): the Worker
 *    verifies it with the Play Developer API, grants it in the server ledger, then consumes (or, for the one-time starter pack, acknowledges) it.
 *  - Play's obfuscatedAccountId is sha256(cloud account id); the server checks it.
 *  - restore() lists purchases Play still holds unacknowledged (an interrupted purchase, app killed, offline): each is sent to the server again.
 */
export class GooglePlayBillingProvider implements PurchaseProvider {
  readonly name = 'google-play-billing';
  private ready: Promise<NativePurchasesLike> | null = null;
  constructor(private readonly getAccountId: () => string | null, private readonly load: () => Promise<NativePurchasesLike> = loadNativePurchases) {}
  private plugin(): Promise<NativePurchasesLike> {
    this.ready ??= this.load().then(async (p) => {
      await p.configure?.({ autoFinishTransactions: false });
      if (!(await p.isBillingSupported()).isBillingSupported) throw new Error('Google Play Billing is not available on this device.');
      return p;
    }).catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }
  async purchase(sku: string): Promise<PurchaseResult> {
    const item = findItem(sku);
    if (!item || !isRealMoney(item)) return { ok: false, sku, error: 'Unknown SKU' };
    const acct = this.getAccountId();
    if (!acct) return { ok: false, sku, error: 'Sign in to your online account to buy.' };
    try {
      const p = await this.plugin();
      const t = await p.purchaseProduct({ productIdentifier: sku, productType: 'inapp', appAccountToken: await sha256Hex(acct), isConsumable: false, autoAcknowledgePurchases: false });
      if (!t.purchaseToken) return { ok: false, sku, error: 'Google Play did not return a purchase token.' };
      if (t.purchaseState !== undefined && t.purchaseState !== '1') return { ok: false, sku, error: 'The payment is pending. Your item arrives once Google Play confirms it.' };
      return { ok: true, sku, purchaseToken: t.purchaseToken, receiptId: t.orderId };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      return { ok: false, sku, error: /cancel/i.test(m) ? 'Purchase cancelled.' : m };
    }
  }
  async restore(): Promise<PurchaseResult[]> {
    const p = await this.plugin();
    const { purchases } = await p.getPurchases({ productType: 'inapp' });
    return purchases.filter((t) => t.purchaseToken && t.productIdentifier && !t.isAcknowledged && (t.purchaseState === undefined || t.purchaseState === '1'))
      .map((t) => ({ ok: true, sku: t.productIdentifier!, purchaseToken: t.purchaseToken!, receiptId: t.orderId }));
  }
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

/**
 * A verifier whose server also GRANTS the purchase (Play billing): the Worker writes the purchase into its own ledger and answers with its
 * state, which the client adopts. The client never runs grantPurchase itself for these (that would pay twice and fail server replay).
 */
export interface ServerGrantingVerifier extends ReceiptVerifier {
  readonly grantsOnServer: true;
  verifyAndGrant(sku: string, purchaseToken: string, local: PlayerSave): Promise<{ receipt: VerifiedReceipt; save: PlayerSave; txn: TxnResult['txn'] | null; duplicate: boolean }>;
}
export const grantsOnServer = (v: ReceiptVerifier): v is ServerGrantingVerifier => (v as Partial<ServerGrantingVerifier>).grantsOnServer === true;
/** What CloudService offers for server-granted purchases (kept narrow so this file does not depend on the cloud client). */
export interface PurchaseCloud { verifyPurchase(local: PlayerSave, sku: string, purchaseToken: string): Promise<{ receipt: VerifiedReceipt; save: PlayerSave; txn: TxnResult['txn'] | null; duplicate: boolean }> }
export class PlayServerVerifier implements ServerGrantingVerifier {
  readonly name = 'server (google play)';
  readonly verifiedBy = 'server' as const;
  readonly grantsOnServer = true as const;
  constructor(private readonly cloud: PurchaseCloud) {}
  verify(): Promise<VerifiedReceipt> { throw new ReceiptError('disabled', 'Play purchases are granted by the server: use verifyAndGrant.'); }
  async verifyAndGrant(sku: string, purchaseToken: string, local: PlayerSave) {
    try { return await this.cloud.verifyPurchase(local, sku, purchaseToken); }
    catch (e) { if (e instanceof ReceiptError) throw e; throw new ReceiptError((e as { status?: number }).status ? 'rejected' : 'network', e instanceof Error ? e.message : String(e)); }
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
  if (grantsOnServer(verifier)) {
    const g = await verifier.verifyAndGrant(sku, token, save);
    const txn = g.txn ?? { id: `${save.accountId}:noop`, kind: 'purchase' as const, at: g.receipt.at, nonce: g.save.rngNonce, seed: 0, input: null, deltas: { gold: 0, diamonds: 0 }, result: { duplicate: true, receiptId: g.receipt.receiptId } };
    return { save: g.save, txn, receipt: g.receipt, duplicate: g.duplicate };
  }
  const receipt = await verifier.verify(sku, token, save.accountId);
  const r = economy.grantPurchase(save, sku, receipt);
  return { ...r, receipt, duplicate: (r.txn.result as { duplicate?: boolean } | null)?.duplicate === true };
}

/** Play billing: re-sends purchases Play still holds unfinished (interrupted flows) to the server. Returns the last state to adopt, or null. */
export async function recoverPurchases(provider: PurchaseProvider, verifier: ReceiptVerifier, save: PlayerSave): Promise<PlayerSave | null> {
  if (!grantsOnServer(verifier)) return null;
  let cur: PlayerSave | null = null;
  for (const p of await provider.restore().catch(() => [] as PurchaseResult[])) {
    if (!p.purchaseToken) continue;
    try { cur = (await verifier.verifyAndGrant(p.sku, p.purchaseToken, cur ?? save)).save; } catch { /* pending, refused or offline: Play keeps it; tried again next time */ }
  }
  return cur;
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
