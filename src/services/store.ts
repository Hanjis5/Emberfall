/**
 * The Shop: catalog, pure purchase application, and purchase providers.
 * LOCAL BUILD: no real money moves. LocalMockPurchaseProvider simulates success so the flow is testable.
 * Real-money grants must be server-verified (receipt validation) before the online release.
 *
 * Receipt ids are stored in `save.purchases[].id` in the form `${sku}#${nonce}`; that prefix is how
 * "first purchase", "one-time" and cooldown checks find prior purchases.
 */
import type { PlayerSave } from '../core/types';
import { NotImplemented } from './save';

export const SCROLL_STANDARD_KEY = 'item:summon_scroll_standard';
export const SCROLL_PREMIUM_KEY = 'item:summon_scroll_premium';
export const DAY_MS = 24 * 3600 * 1000;
export const EMBER_PASS_DAYS = 30;

export interface Grants { gold?: number; diamonds?: number; scrollStandard?: number; scrollPremium?: number; }

export type ShopKind = 'gold_pack' | 'diamond_pack' | 'pass' | 'pass_daily' | 'bundle' | 'daily_chest' | 'convert';

export interface ShopItem {
  sku: string;
  kind: ShopKind;
  name: string;
  desc: string;
  grants: Grants;
  /** Real-money price (display only; the store listing is authoritative on Play). */
  priceUsd?: number;
  displayPrice?: string;
  /** Diamond cost (conversion packs). */
  costDiamonds?: number;
  /** Always-granted bonus diamonds shown as "+N bonus". */
  bonusDiamonds?: number;
  /** First purchase of this SKU grants an extra copy of the base diamonds (i.e. the base amount is doubled). */
  firstPurchaseDouble?: boolean;
  oneTime?: boolean;
  cooldownMs?: number;
  /** Pass days of validity. */
  durationDays?: number;
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const money = (sku: string, kind: ShopKind, name: string, desc: string, price: number, grants: Grants, extra: Partial<ShopItem> = {}): ShopItem =>
  ({ sku, kind, name, desc, grants, priceUsd: price, displayPrice: usd(price), ...extra });
const dia = (sku: string, name: string, price: number, base: number, bonus: number): ShopItem =>
  money(sku, 'diamond_pack', name, bonus ? `${base} diamonds + ${bonus} bonus. First purchase doubles the base!` : `${base} diamonds. First purchase doubles the base!`,
    price, { diamonds: base }, { bonusDiamonds: bonus, firstPurchaseDouble: true });
const conv = (sku: string, cost: number, gold: number): ShopItem =>
  ({ sku, kind: 'convert', name: `${gold.toLocaleString('en-US')} Gold`, desc: `Trade ${cost} diamonds for gold.`, grants: { gold }, costDiamonds: cost });

export const shopCatalog: ShopItem[] = [
  // Diamond packs (real money). Bonus tiers rise with pack size.
  dia('diamonds_80', 'Handful of Embers', 0.99, 80, 0),
  dia('diamonds_500', 'Pouch of Embers', 4.99, 500, 40),
  dia('diamonds_1200', 'Satchel of Embers', 9.99, 1200, 150),
  dia('diamonds_2500', 'Chest of Embers', 19.99, 2500, 400),
  dia('diamonds_6500', 'Hoard of Embers', 49.99, 6500, 1300),
  dia('diamonds_14000', 'Dragon Hoard', 99.99, 14000, 3500),
  // Gold packs (real money)
  money('gold_20k', 'gold_pack', 'Purse of Gold', '20,000 gold.', 1.99, { gold: 20_000 }),
  money('gold_120k', 'gold_pack', 'Strongbox of Gold', '120,000 gold.', 9.99, { gold: 120_000 }),
  money('gold_700k', 'gold_pack', 'Vault of Gold', '700,000 gold.', 49.99, { gold: 700_000 }),
  // Ember Pass (monthly)
  money('ember_pass', 'pass', 'Ember Pass', `Monthly: 500 diamonds now, plus 100 diamonds and 10,000 gold daily for ${EMBER_PASS_DAYS} days.`,
    4.99, { diamonds: 500 }, { durationDays: EMBER_PASS_DAYS }),
  { sku: 'ember_pass_daily', kind: 'pass_daily', name: 'Ember Pass Daily Reward', desc: 'Claim once per day while the pass is active.',
    grants: { diamonds: 100, gold: 10_000 }, cooldownMs: DAY_MS },
  // Starter bundle (one-time)
  money('starter_bundle', 'bundle', 'Lantern-Bearer Starter Bundle', '300 diamonds, 50,000 gold, 5 premium and 10 standard scrolls. One time only.',
    2.99, { diamonds: 300, gold: 50_000, scrollPremium: 5, scrollStandard: 10 }, { oneTime: true }),
  // Daily free chest
  { sku: 'daily_chest', kind: 'daily_chest', name: 'Daily Hearth Chest', desc: '5,000 gold and 10 diamonds, free every 24 hours.',
    grants: { gold: 5_000, diamonds: 10 }, cooldownMs: DAY_MS },
  // Diamonds -> gold
  conv('convert_50', 50, 10_000),
  conv('convert_250', 250, 55_000),
  conv('convert_1000', 1000, 240_000),
];

export const findItem = (sku: string): ShopItem | undefined => shopCatalog.find((i) => i.sku === sku);
export const isRealMoney = (item: ShopItem): boolean => item.priceUsd !== undefined;

export class StoreError extends Error {
  constructor(public readonly code: 'unknown_sku' | 'already_owned' | 'cooldown' | 'insufficient' | 'pass_inactive', message: string, public readonly retryAfterMs?: number) {
    super(message);
    this.name = 'StoreError';
  }
}

export interface Receipt {
  id: string; sku: string; at: number; grants: Required<Grants>;
  /** True when this receipt id was already applied; save is returned unchanged. */
  duplicate: boolean; costDiamonds: number;
}

const lastPurchaseAt = (save: PlayerSave, sku: string): number | null => {
  let best: number | null = null;
  for (const p of save.purchases) if (p.id.startsWith(sku + '#') && (best === null || p.at > best)) best = p.at;
  return best;
};
const owns = (save: PlayerSave, sku: string) => lastPurchaseAt(save, sku) !== null;

export function emberPassActive(save: PlayerSave, now: number): boolean {
  const at = lastPurchaseAt(save, 'ember_pass');
  return at !== null && now < at + EMBER_PASS_DAYS * DAY_MS;
}

/** Milliseconds until a cooldown item is claimable again (0 = ready). */
export function cooldownRemaining(save: PlayerSave, sku: string, now: number): number {
  const item = findItem(sku);
  const last = lastPurchaseAt(save, sku);
  if (!item?.cooldownMs || last === null) return 0;
  return Math.max(0, last + item.cooldownMs - now);
}

/**
 * Pure and idempotent: applying the same receiptId twice returns the same save (duplicate:true).
 * receiptId defaults to `${sku}#${now}`; for provider purchases pass the provider's receipt id.
 */
export function applyPurchase(save: PlayerSave, sku: string, now: number, receiptId?: string): { save: PlayerSave; receipt: Receipt } {
  const item = findItem(sku);
  if (!item) throw new StoreError('unknown_sku', `Unknown SKU ${sku}`);
  const id = receiptId ?? `${sku}#${now}`;
  if (!id.startsWith(sku + '#')) throw new StoreError('unknown_sku', `Receipt id must start with "${sku}#".`);
  const zero: Required<Grants> = { gold: 0, diamonds: 0, scrollStandard: 0, scrollPremium: 0 };
  if (save.purchases.some((p) => p.id === id))
    return { save, receipt: { id, sku, at: now, grants: zero, duplicate: true, costDiamonds: 0 } };

  if (item.oneTime && owns(save, sku)) throw new StoreError('already_owned', `${item.name} can only be bought once.`);
  const wait = cooldownRemaining(save, sku, now);
  if (wait > 0) throw new StoreError('cooldown', `${item.name} is on cooldown.`, wait);
  if (item.kind === 'pass_daily' && !emberPassActive(save, now)) throw new StoreError('pass_inactive', 'Ember Pass is not active.');
  const cost = item.costDiamonds ?? 0;
  if (save.currencies.diamonds < cost) throw new StoreError('insufficient', 'Not enough diamonds.');

  const g: Required<Grants> = { ...zero, ...item.grants };
  g.diamonds += item.bonusDiamonds ?? 0;
  if (item.firstPurchaseDouble && !owns(save, sku)) g.diamonds += item.grants.diamonds ?? 0;

  const counters = { ...save.quests.counters };
  if (g.scrollStandard) counters[SCROLL_STANDARD_KEY] = (counters[SCROLL_STANDARD_KEY] ?? 0) + g.scrollStandard;
  if (g.scrollPremium) counters[SCROLL_PREMIUM_KEY] = (counters[SCROLL_PREMIUM_KEY] ?? 0) + g.scrollPremium;

  const next: PlayerSave = {
    ...save,
    currencies: { gold: save.currencies.gold + g.gold, diamonds: save.currencies.diamonds - cost + g.diamonds },
    quests: { ...save.quests, counters },
    purchases: [...save.purchases, { id, at: now }],
  };
  return { save: next, receipt: { id, sku, at: now, grants: g, duplicate: false, costDiamonds: cost } };
}

// ---- providers ---------------------------------------------------------------
export interface PurchaseResult { ok: boolean; sku: string; receiptId?: string; error?: string; }

export interface PurchaseProvider {
  readonly name: string;
  purchase(sku: string): Promise<PurchaseResult>;
  /** Re-deliver non-consumable / still-owned purchases (e.g. after reinstall). */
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
    const r = { ok: true, sku, receiptId: `${sku}#mock-${(this.opts.now ?? Date.now)()}-${++this.n}` };
    this.issued.push(r);
    return r;
  }
  async restore(): Promise<PurchaseResult[]> { return [...this.issued]; }
}

/**
 * STUB. Integration plan (Capacitor + Google Play Billing):
 *  1. Add a Capacitor billing plugin wrapping Play Billing Library 7+ (BillingClient).
 *  2. Create matching in-app products in Play Console using the SKUs in `shopCatalog`
 *     (consumables: diamonds_*, gold_*; non-consumable-ish one-time: starter_bundle; subscription: ember_pass).
 *  3. purchase(sku): launchBillingFlow -> on success get purchaseToken/orderId; send to our backend to
 *     verify with the Play Developer API; backend returns the receipt id `${sku}#${orderId}`; client then
 *     calls applyPurchase(save, sku, now, receiptId). Consume consumables only after the grant is persisted.
 *  4. restore(): queryPurchasesAsync, re-verify, return receipts (applyPurchase dedupes by receipt id).
 *  5. Free items (daily chest, conversions) never go through the provider.
 */
export class GooglePlayBillingProvider implements PurchaseProvider {
  readonly name = 'google-play-billing (not implemented)';
  purchase(_sku: string): Promise<PurchaseResult> { throw new NotImplemented('GooglePlayBillingProvider.purchase'); }
  restore(): Promise<PurchaseResult[]> { throw new NotImplemented('GooglePlayBillingProvider.restore'); }
}

/** Convenience flow: pay (if real-money) via provider, then apply to the save. Caller persists the returned save. */
export async function buy(provider: PurchaseProvider, save: PlayerSave, sku: string, now: number): Promise<{ save: PlayerSave; receipt: Receipt }> {
  const item = findItem(sku);
  if (!item) throw new StoreError('unknown_sku', `Unknown SKU ${sku}`);
  if (!isRealMoney(item)) return applyPurchase(save, sku, now);
  const res = await provider.purchase(sku);
  if (!res.ok || !res.receiptId) throw new StoreError('unknown_sku', res.error ?? 'Purchase failed');
  return applyPurchase(save, sku, now, res.receiptId);
}
