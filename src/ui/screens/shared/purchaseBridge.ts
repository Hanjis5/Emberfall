// Late-bound access to services/purchases.ts (owned by the Architecture Engineer). import.meta.glob keeps this
// compiling while the module does not exist yet; everything degrades to safe fallbacks.
import { PITY, SUMMON_RATES } from '../../../engine/summon';
import { RARITY_LABEL } from '../../../art/frames';
import type { Rarity } from '../../../core/types';
import type { PlayerSave } from '../../../core/types';
import type { EconomyService, TxnResult } from '../../../core/economy';

const mods = import.meta.glob('../../../services/purchases.ts', { eager: true }) as Record<string, Record<string, unknown>>;
const mod: Record<string, unknown> | undefined = Object.values(mods)[0];

export interface OddsRow { rarity: Rarity; label: string; pct: string }
export interface OddsTier { name: string; rows: OddsRow[]; pity: string[] }
export interface OddsDoc { tiers: OddsTier[]; notes: string[] }

/** Fallback built from the engine constants (kept identical to what SUMMON_RATES / PITY say). */
export function fallbackOdds(): OddsDoc {
  const tier = (key: 'premium' | 'standard', name: string): OddsTier => ({
    name,
    rows: (['common', 'uncommon', 'rare', 'ultra_rare'] as Rarity[]).map((r) => ({ rarity: r, label: RARITY_LABEL[r], pct: `${+(SUMMON_RATES[key][r] * 100).toFixed(2)}%` })),
    pity: key === 'standard'
      ? ['Gold summons have no pity and never give Ultra Rare heroes.']
      : [
        `A Rare or better hero is guaranteed within ${PITY[key].rare} pulls.`,
        `An Ultra Rare hero is guaranteed within ${PITY[key].ultra} pulls; the chance rises from pull ${PITY[key].softStart}.`,
        'Every 10-pull guarantees at least one Rare or better.',
      ],
  });
  return { tiers: [tier('premium', 'Premium Rift'), tier('standard', 'Standard Rift')], notes: ['Duplicate heroes convert into shards.', 'Gold summons do not use or change pity.'] };
}

/** Normalises SUMMON_ODDS_DISCLOSURE (shape-tolerant) into something renderable. */
export function oddsDoc(): OddsDoc & { fromService: boolean } {
  const raw = mod?.SUMMON_ODDS_DISCLOSURE as unknown;
  const fb = fallbackOdds();
  if (!raw || typeof raw !== 'object') return { ...fb, fromService: false };
  const o = raw as Record<string, unknown>;
  const tiersRaw = (Array.isArray(o.tiers) ? o.tiers : Object.entries(o.tiers ?? o).map(([k, v]) => ({ name: k, ...(v as object) }))) as Record<string, unknown>[];
  const tiers: OddsTier[] = [];
  for (const t of tiersRaw) {
    const ratesRaw = (t.rates ?? t.odds ?? t.rarities) as unknown;
    if (!ratesRaw || typeof ratesRaw !== 'object') continue;
    const entries: [string, number][] = Array.isArray(ratesRaw)
      ? (ratesRaw as Record<string, unknown>[]).map((r) => [String(r.rarity ?? r.name), r.ratePct !== undefined ? Number(r.ratePct) / 100 : Number(r.rate ?? r.pct ?? r.chance)])
      : Object.entries(ratesRaw as Record<string, number>).map(([k, v]) => [k, Number(v)]);
    const rows = entries.filter(([k]) => k in RARITY_LABEL).map(([k, v]) => ({ rarity: k as Rarity, label: RARITY_LABEL[k as Rarity], pct: `${+((v <= 1 ? v * 100 : v)).toFixed(2)}%` }));
    const pityRaw = t.rules ?? (typeof t.pity === 'object' && !Array.isArray(t.pity) ? [] : t.pity) ?? [];
    const pity = Array.isArray(pityRaw) ? pityRaw.map(String) : [typeof pityRaw === 'string' ? pityRaw : JSON.stringify(pityRaw)];
    if (rows.length) tiers.push({ name: String(t.title ?? t.label ?? t.name ?? 'Rift').replace(/^./, (c) => c.toUpperCase()), rows, pity });
  }
  const notesRaw = o.notes ?? o.rules ?? [];
  const notes = [...(typeof o.tenPullGuarantee === 'string' ? [o.tenPullGuarantee] : []), ...(Array.isArray(notesRaw) ? notesRaw.map(String) : [])];
  return tiers.length ? { tiers, notes, fromService: true } : { ...fb, fromService: false };
}

export interface PurchaseApi {
  available: boolean;
  testMode: boolean;
  buy(ctxLike: unknown, save: PlayerSave, sku: string): Promise<TxnResult>;
}

/** buyDiamonds(provider, verifier, economy, save, sku) from services/purchases.ts, with provider/verifier taken from ctx services. */
export function purchaseApi(ctx: unknown, economy: EconomyService, now: () => number): PurchaseApi {
  const c = ctx as { services?: Record<string, unknown>; gameServices?: Record<string, unknown> };
  const gs = (c.gameServices ?? c.services ?? {}) as Record<string, unknown>;
  const provider = gs.purchaseProvider ?? gs.provider;
  const verifier = gs.receiptVerifier ?? gs.verifier;
  const buyFn = mod?.buyDiamonds as undefined | ((p: unknown, v: unknown, e: EconomyService, s: PlayerSave, sku: string) => Promise<TxnResult>);
  const available = !!(buyFn && provider && verifier);
  const vName = String((verifier as { kind?: string; name?: string } | undefined)?.kind ?? (verifier as { name?: string } | undefined)?.name ?? '');
  const testMode = !available || /local|placeholder|mock|test/i.test(vName) || (verifier as { verifiedBy?: string } | undefined)?.verifiedBy !== 'server';
  // Fallback while services/purchases.ts is absent: local placeholder receipt (economy refuses it when online).
  const local = async (save: PlayerSave, sku: string): Promise<TxnResult> =>
    economy.grantPurchase(save, sku, { sku, receiptId: `${sku}#mock-${now()}-${save.rngNonce ?? 0}`, provider: 'local_mock', verifiedBy: 'local_placeholder', at: now() });
  return { available, testMode, buy: (_c, save, sku) => (buyFn && available ? buyFn(provider, verifier, economy, save, sku) : local(save, sku)) };
}
