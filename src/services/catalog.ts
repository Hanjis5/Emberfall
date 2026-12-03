/**
 * Shop catalog + read-only helpers (cooldowns, pass status). NO currency mutation here: grants are applied by
 * services/economy.ts (the only mutator). store.ts re-exports this and keeps the legacy applyPurchase/buy API.
 *
 * Receipt ids are stored in `save.purchases[].id` in the form `${sku}#${nonce}`; that prefix is how
 * "first purchase", "one-time" and cooldown checks find prior purchases.
 */
import type { PlayerSave } from '../core/types';

export const SCROLL_STANDARD_KEY = 'item:summon_scroll_standard';
export const SCROLL_PREMIUM_KEY = 'item:summon_scroll_premium';
export const DAY_MS = 24 * 3600 * 1000;
export const EMBER_PASS_DAYS = 30;

export interface Grants { gold?: number; diamonds?: number; scrollStandard?: number; scrollPremium?: number; energy?: number; /** HeroDef id granted once (duplicate converts to shards). */ heroDefId?: string; }
/** Grants after defaults are applied. */
export type FullGrants = Required<Omit<Grants, 'heroDefId'>> & Pick<Grants, 'heroDefId'>;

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
  /** For 'pass_daily' items: the pass SKU that must be active. */
  passSku?: string;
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
  // Gold packs (real money)
  money('gold_20k', 'gold_pack', 'Purse of Gold', '20,000 gold.', 1.99, { gold: 20_000 }),
  money('gold_120k', 'gold_pack', 'Strongbox of Gold', '120,000 gold.', 9.99, { gold: 120_000 }),
  money('gold_700k', 'gold_pack', 'Vault of Gold', '700,000 gold.', 49.99, { gold: 700_000 }),
  // Ember Pass (monthly)
  money('ember_pass', 'pass', 'Ember Pass', `Monthly: 500 diamonds now, plus 100 diamonds and 10,000 gold daily for ${EMBER_PASS_DAYS} days.`,
    4.99, { diamonds: 500 }, { durationDays: EMBER_PASS_DAYS }),
  { sku: 'ember_pass_daily', kind: 'pass_daily', name: 'Ember Pass Daily Reward', desc: 'Claim once per day while the pass is active.',
    grants: { diamonds: 100, gold: 10_000 }, cooldownMs: DAY_MS, passSku: 'ember_pass' },
  // Energy Pass (monthly): small upfront energy, then energy + diamonds every day
  money('energy_pass', 'pass', 'Energy Pass', `Monthly: 100 energy now, plus 60 energy and 50 diamonds daily for ${EMBER_PASS_DAYS} days.`,
    4.99, { energy: 100 }, { durationDays: EMBER_PASS_DAYS }),
  { sku: 'energy_pass_daily', kind: 'pass_daily', name: 'Energy Pass Daily Reward', desc: 'Claim once per day while the pass is active.',
    grants: { energy: 60, diamonds: 50 }, cooldownMs: DAY_MS, passSku: 'energy_pass' },
  // Starter pack (one-time)
  money('starter_bundle', 'bundle', 'Lantern-Bearer Starter Pack', '300 diamonds, 120 energy, 50,000 gold, 5 premium and 10 standard scrolls, and a Rare hero (Zosia Vantblaze). One time only.',
    4.99, { diamonds: 300, energy: 120, gold: 50_000, scrollPremium: 5, scrollStandard: 10, heroDefId: 'ct_zosia_vantblaze' }, { oneTime: true }),
  // Daily free chest
  { sku: 'daily_chest', kind: 'daily_chest', name: 'Daily Hearth Chest', desc: '5,000 gold, 10 diamonds and 20 energy, free every 24 hours.',
    grants: { gold: 5_000, diamonds: 10, energy: 20 }, cooldownMs: DAY_MS },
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
  id: string; sku: string; at: number; grants: FullGrants;
  /** True when this receipt id was already applied; save is returned unchanged. */
  duplicate: boolean; costDiamonds: number;
}

const lastPurchaseAt = (save: PlayerSave, sku: string): number | null => {
  let best: number | null = null;
  for (const p of save.purchases) if (p.id.startsWith(sku + '#') && (best === null || p.at > best)) best = p.at;
  return best;
};
export const owns = (save: PlayerSave, sku: string) => lastPurchaseAt(save, sku) !== null;

export function passActive(save: PlayerSave, passSku: string, now: number): boolean {
  const at = lastPurchaseAt(save, passSku);
  return at !== null && now < at + EMBER_PASS_DAYS * DAY_MS;
}
export const emberPassActive = (save: PlayerSave, now: number): boolean => passActive(save, 'ember_pass', now);
export const energyPassActive = (save: PlayerSave, now: number): boolean => passActive(save, 'energy_pass', now);

/** Milliseconds until a cooldown item is claimable again (0 = ready). */
export function cooldownRemaining(save: PlayerSave, sku: string, now: number): number {
  const item = findItem(sku);
  const last = lastPurchaseAt(save, sku);
  if (!item?.cooldownMs || last === null) return 0;
  return Math.max(0, last + item.cooldownMs - now);
}

