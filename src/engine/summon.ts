// Gacha. Pity counters are shared across tiers (PlayerSave.summon has a single pair); thresholds depend on the tier used.
import type { HeroDef, Rarity } from '../core/types';

export type SummonTier = 'standard' | 'premium';
export interface PityState { pityRare: number; pityUltra: number; totalSummons: number }
export interface SummonResult { def: HeroDef; rarity: Rarity; isNew: boolean; shards: number; pity: boolean }

export const RARITY_ORDER: Rarity[] = ['common', 'uncommon', 'rare', 'ultra_rare'];
export const SUMMON_RATES: Record<SummonTier, Record<Rarity, number>> = {
  premium: { common: 0.43, uncommon: 0.35, rare: 0.2, ultra_rare: 0.02 },
  standard: { common: 0.66, uncommon: 0.3, rare: 0.04, ultra_rare: 0 },
};
export const PITY: Record<SummonTier, { rare: number; ultra: number; softStart: number }> = {
  premium: { rare: 10, ultra: 80, softStart: 60 },
  standard: { rare: 0, ultra: 0, softStart: 0 }, // gold pulls have no pity and never feed the premium counters
};
export const SUMMON_COST = {
  premium: { diamonds: 300, scrolls: 1 },
  standard: { gold: 80000, scrolls: 1 },
} as const;
export const SHARDS_BY_RARITY: Record<Rarity, number> = { common: 10, uncommon: 20, rare: 50, ultra_rare: 150 };
export const TEN_PULL = 10;

/** Ultra rate for the next pull given pulls since last ultra (pity counter before this pull). */
export function ultraRate(tier: SummonTier, pityUltra: number): number {
  const base = SUMMON_RATES[tier].ultra_rare, p = PITY[tier];
  const n = pityUltra + 1;
  if (n >= p.ultra) return 1;
  if (n < p.softStart) return base;
  return Math.min(1, base + ((n - p.softStart + 1) / (p.ultra - p.softStart + 1)) * (1 - base));
}

function rollRarity(tier: SummonTier, state: PityState, rng: () => number, minRarity: Rarity | null): { rarity: Rarity; pity: boolean } {
  const rates = SUMMON_RATES[tier], p = PITY[tier];
  const gold = tier === 'standard';
  const u = gold ? 0 : ultraRate(tier, state.pityUltra);
  const rareGuard = !gold && state.pityRare + 1 >= p.rare;
  const r = rng();
  if (u >= 1) return { rarity: 'ultra_rare', pity: true };
  const ultraWins = r < u;
  if (ultraWins) return { rarity: 'ultra_rare', pity: u > rates.ultra_rare };
  // renormalise remaining mass over the other rarities
  let order: Rarity[] = ['common', 'uncommon', 'rare'];
  const forceRare = rareGuard || minRarity === 'rare';
  if (forceRare) order = ['rare'];
  const weights = order.map(o => rates[o]);
  const total = weights.reduce((a, c) => a + c, 0);
  let x = ((r - u) / (1 - u)) * total;
  for (let i = 0; i < order.length; i++) { x -= weights[i]!; if (x < 0) return { rarity: order[i]!, pity: forceRare }; }
  return { rarity: order[order.length - 1]!, pity: forceRare };
}

/** Chooses the hero once the rarity is rolled. The default picks uniformly within the rarity; the featured banner swaps in its 50/50 rule for Ultras. */
export type PickHero = (pool: HeroDef[], rarity: Rarity, rng: () => number) => HeroDef;
export function pickHero(pool: HeroDef[], rarity: Rarity, rng: () => number): HeroDef {
  for (let i = RARITY_ORDER.indexOf(rarity); i >= 0; i--) {
    const c = pool.filter(h => h.rarity === RARITY_ORDER[i]);
    if (c.length) return c[Math.floor(rng() * c.length)]!;
  }
  if (!pool.length) throw new Error('Empty hero pool');
  return pool[Math.floor(rng() * pool.length)]!;
}

function pull(state: PityState, tier: SummonTier, pool: HeroDef[], rng: () => number, owned: Set<string>, minRarity: Rarity | null, pick: PickHero = pickHero): { res: SummonResult; state: PityState } {
  const { rarity, pity } = rollRarity(tier, state, rng, minRarity);
  const def = pick(pool, rarity, rng);
  const isNew = !owned.has(def.id);
  owned.add(def.id);
  const got = def.rarity;
  const next: PityState = tier === 'standard' ? { ...state, totalSummons: state.totalSummons + 1 } : {
    pityRare: RARITY_ORDER.indexOf(got) >= 2 ? 0 : state.pityRare + 1,
    pityUltra: got === 'ultra_rare' ? 0 : state.pityUltra + 1,
    totalSummons: state.totalSummons + 1,
  };
  return { res: { def, rarity: got, isNew, shards: isNew ? 0 : SHARDS_BY_RARITY[got], pity }, state: next };
}

export function summonOnce(state: PityState, tier: SummonTier, heroPool: HeroDef[], rng: () => number, ownedDefIds: Iterable<string> = []) {
  const r = pull(state, tier, heroPool, rng, new Set(ownedDefIds), null);
  return { results: [r.res], state: r.state, shardsGained: r.res.shards };
}

/** Pulls `count` times; every full block of 10 premium pulls guarantees at least one rare+ (gold pulls: mostly Common/Uncommon, no ultra). Duplicates convert to shards. */
/** `pick` (optional) replaces the hero choice only; the rarity roll, pity and the 10-pull Rare+ guarantee are exactly the tier's. */
export function summonMany(state: PityState, tier: SummonTier, count: number, heroPool: HeroDef[], rng: () => number, ownedDefIds: Iterable<string> = [], pick?: PickHero) {
  const owned = new Set(ownedDefIds);
  const results: SummonResult[] = [];
  let s = state, blockHasRare = false;
  for (let i = 0; i < count; i++) {
    const lastOfBlock = (i + 1) % TEN_PULL === 0;
    const r = pull(s, tier, heroPool, rng, owned, tier === 'premium' && lastOfBlock && !blockHasRare ? 'rare' : null, pick);
    s = r.state; results.push(r.res);
    if (RARITY_ORDER.indexOf(r.res.rarity) >= 2) blockHasRare = true;
    if (lastOfBlock) blockHasRare = false;
  }
  return { results, state: s, shardsGained: results.reduce((a, r) => a + r.shards, 0) };
}
