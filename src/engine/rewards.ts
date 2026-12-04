// Rewards, economy, gear, progression. All functions are pure/immutable (return new saves).
//
// INVENTORY CONVENTION: PlayerSave has no inventory, so item counts live in `save.quests.counters`:
//   item:summon_scroll_standard, item:summon_scroll_premium, item:shards, item:hero_xp
// Quest metrics are counters too. Every metric increments BOTH `<metric>` (lifetime; story/achievement quests)
// and `daily:<metric>` (daily quests, cleared by dailyReset). claimQuest reads `daily:<metric>` for kind 'daily'.
// Metrics: battles_won, stages_cleared, energy_spent, bosses_defeated, chapter_cleared, hero_level_up, summons_done,
//   gold_spent, gear_equipped.
// clearedStages[stageId] = best star rating 1..3 (3 = no deaths, 2 = one death, 1 = more).
// dailyResetAt = UTC midnight timestamp of the last daily reset. Daily quest ids are expected to start with 'daily'
// (or pass explicit ids to dailyReset).
import type { Chapter, GearItem, GearSlot, HeroDef, HeroInstance, PlayerSave, Quest, Rarity, Reward, RewardItem, Stage, Stats } from '../core/types';
import { applyXp, levelCap, MAX_STARS, xpToNext } from './stats';
import { SHARDS_BY_RARITY, SUMMON_COST, summonMany, type PickHero, type SummonResult, type SummonTier } from './summon';
import type { BattleResult, Grant } from './types';

export const ITEM = {
  scrollStandard: 'item:summon_scroll_standard', scrollPremium: 'item:summon_scroll_premium',
  shards: 'item:shards', heroXp: 'item:hero_xp', dust: 'item:gear_dust', wheelToken: 'item:wheel_token',
} as const;
export const ENERGY_BASE_CAP = 100;
export const ENERGY_CAP_MAX = 160;
export const ENERGY_REGEN_MS = 3 * 60 * 1000;
export const ENERGY_PER_LEVEL_UP = 20;
export const ACCOUNT_MAX_LEVEL = 60;
const ACCOUNT_XP_STEP = 30;
export const REFILL_FULL_ENERGY = 100;
export const REFILL_SMALL_ENERGY = 30;
export const REFILL_SMALL_PRICE = 20;
/** Gem price of the Nth full refill of the day (0-based); the last entry repeats. */
export const REFILL_FULL_PRICES = [50, 75, 100, 150, 200, 300];
/** Free refill windows, local clock hours. */
export const FREE_REFILL_HOURS = [12, 18];
export const FREE_REFILL_ENERGY = 60;
export const ENERGY_REFILLS_KEY = 'daily:energy_refills';
export const FREE_SLOT_KEY = 'energy:free_slot';
export const DAY_MS = 24 * 60 * 60 * 1000;
export const GEAR_SETS = ['ember_forged', 'tidal_veil', 'wild_thorn', 'hollow_mask', 'dawn_vow'] as const;
export const GEAR_SLOTS: GearSlot[] = ['weapon', 'helm', 'chest', 'boots', 'ring', 'amulet'];
export const DEFAULT_DUPLICATE_SHARDS = 20;

// ---------- counters ----------
export const getCounter = (save: PlayerSave, key: string): number => save.quests.counters[key] ?? 0;
export function addCounter(save: PlayerSave, key: string, delta: number): PlayerSave {
  return { ...save, quests: { ...save.quests, counters: { ...save.quests.counters, [key]: Math.max(0, getCounter(save, key) + delta) } } };
}
export function addMetric(save: PlayerSave, metric: string, n = 1): PlayerSave {
  if (n === 0) return save;
  return addCounter(addCounter(save, metric, n), `daily:${metric}`, n);
}
export const getItemCount = getCounter;

function uid(rng: () => number, prefix: string, taken: Set<string>): string {
  let id: string;
  do { id = prefix + Math.floor(rng() * 36 ** 6).toString(36).padStart(6, '0'); } while (taken.has(id));
  return id;
}
const clampI = (v: number) => Math.max(0, Math.floor(v));
const pickOf = <T>(arr: readonly T[], rng: () => number): T => arr[Math.floor(rng() * arr.length) % arr.length]!;

// ---------- gear ----------
const RARITY_SCALE: Record<Rarity, number> = { common: 1, uncommon: 1.4, rare: 2, ultra_rare: 3 };
const SUB_COUNT: Record<Rarity, number> = { common: 1, uncommon: 2, rare: 3, ultra_rare: 4 };
// base values per stat at common rarity. hp/atk/def < 1 => percent.
const FLAT: Partial<Record<keyof Stats, number>> = { hp: 200, atk: 30, def: 25, spd: 5, critRate: 0.04, critDmg: 0.08, res: 0.06, acc: 0.06 };
const PCT: Partial<Record<keyof Stats, number>> = { hp: 0.05, atk: 0.05, def: 0.05 };
type Roll = { stat: keyof Stats; pct?: boolean };
const MAIN_OPTIONS: Record<GearSlot, Roll[]> = {
  weapon: [{ stat: 'atk' }], helm: [{ stat: 'hp' }], chest: [{ stat: 'def' }], boots: [{ stat: 'spd' }],
  ring: [{ stat: 'critRate' }, { stat: 'acc' }, { stat: 'atk', pct: true }],
  amulet: [{ stat: 'critDmg' }, { stat: 'res' }, { stat: 'hp', pct: true }],
};
const SUB_OPTIONS: Roll[] = [
  { stat: 'hp' }, { stat: 'atk' }, { stat: 'def' }, { stat: 'spd' }, { stat: 'hp', pct: true }, { stat: 'atk', pct: true },
  { stat: 'def', pct: true }, { stat: 'critRate' }, { stat: 'critDmg' }, { stat: 'res' }, { stat: 'acc' },
];
function rollValue(r: Roll, rarity: Rarity, rng: () => number, mainBoost: number): number {
  const base = (r.pct ? PCT[r.stat] : FLAT[r.stat]) ?? 1;
  const v = base * RARITY_SCALE[rarity] * mainBoost * (0.8 + rng() * 0.4);
  return r.stat === 'hp' || r.stat === 'atk' || r.stat === 'def' || r.stat === 'spd' ? (r.pct ? Math.round(v * 1000) / 1000 : Math.max(1, Math.round(v))) : Math.round(v * 1000) / 1000;
}
export function rollGear(slot: GearSlot, rarity: Rarity, rng: () => number, uidOverride?: string, setOverride?: string): GearItem {
  const mainRoll = pickOf(MAIN_OPTIONS[slot], rng);
  const main = { stat: mainRoll.stat, value: rollValue(mainRoll, rarity, rng, 2) };
  const subs: GearItem['subs'] = [];
  const used = new Set<string>([mainRoll.stat + (mainRoll.pct ? '%' : '')]);
  for (let i = 0; i < SUB_COUNT[rarity]; i++) {
    const opts = SUB_OPTIONS.filter(o => !used.has(o.stat + (o.pct ? '%' : '')));
    const o = pickOf(opts, rng);
    used.add(o.stat + (o.pct ? '%' : ''));
    subs.push({ stat: o.stat, value: rollValue(o, rarity, rng, 1) });
  }
  return { uid: uidOverride ?? uid(rng, 'g_', new Set()), slot, rarity, level: 1, set: setOverride ?? pickOf(GEAR_SETS, rng), main, subs };
}

// ---------- apply reward ----------
export interface ApplyOpts { now?: number; heroRarity?: (defId: string) => Rarity | undefined }

export function applyReward(save: PlayerSave, reward: Reward, rng: () => number, opts: ApplyOpts = {}): { save: PlayerSave; grants: Grant[] } {
  let s = save;
  const grants: Grant[] = [];
  const taken = new Set<string>([...s.heroes.map(h => h.uid), ...s.gear.map(g => g.uid)]);
  for (const it of reward.items) {
    switch (it.kind) {
      case 'gold': s = { ...s, currencies: { ...s.currencies, gold: s.currencies.gold + clampI(it.amount) } }; grants.push({ item: it }); break;
      case 'diamonds': s = { ...s, currencies: { ...s.currencies, diamonds: s.currencies.diamonds + clampI(it.amount) } }; grants.push({ item: it }); break;
      case 'energy': s = addEnergy(s, it.amount, opts.now ?? s.lastSeen); grants.push({ item: it }); break;
      case 'hero_xp': s = addCounter(s, ITEM.heroXp, clampI(it.amount)); grants.push({ item: it }); break;
      case 'shards': s = addCounter(s, ITEM.shards, clampI(it.amount)); grants.push({ item: it }); break;
      case 'summon_scroll':
        s = addCounter(s, it.tier === 'premium' ? ITEM.scrollPremium : ITEM.scrollStandard, clampI(it.amount)); grants.push({ item: it }); break;
      case 'gear': {
        const g = rollGear(it.slot, it.rarity, rng, uid(rng, 'g_', taken)); taken.add(g.uid);
        s = { ...s, gear: [...s.gear, g] }; grants.push({ item: it, gear: g }); break;
      }
      case 'dust': s = addCounter(s, ITEM.dust, clampI(it.amount)); grants.push({ item: it }); break;
      case 'gear_set': {
        const g = rollGear(pickOf(GEAR_SLOTS, rng), it.rarity, rng, uid(rng, 'g_', taken), it.set); taken.add(g.uid);
        s = { ...s, gear: [...s.gear, g] }; grants.push({ item: it, gear: g }); break;
      }
      case 'hero': {
        if (s.heroes.some(h => h.defId === it.defId)) {
          const sh = SHARDS_BY_RARITY[opts.heroRarity?.(it.defId) ?? 'common'] ?? DEFAULT_DUPLICATE_SHARDS;
          s = addCounter(s, ITEM.shards, opts.heroRarity?.(it.defId) ? sh : DEFAULT_DUPLICATE_SHARDS);
          grants.push({ item: it, duplicateShards: opts.heroRarity?.(it.defId) ? sh : DEFAULT_DUPLICATE_SHARDS });
        } else {
          const inst = newHeroInstance(it.defId, uid(rng, 'h_', taken), opts.now ?? s.lastSeen); taken.add(inst.uid);
          s = { ...s, heroes: [...s.heroes, inst], squad: s.squad.length < 4 ? [...s.squad, inst.uid] : s.squad };
          grants.push({ item: it, heroUid: inst.uid });
        }
        break;
      }
    }
  }
  return { save: s, grants };
}

export function newHeroInstance(defId: string, uidStr: string, now: number): HeroInstance {
  return { uid: uidStr, defId, level: 1, stars: 1, xp: 0, ascension: 0, equipment: {}, acquiredAt: now };
}

// ---------- energy ----------
export type Energy = { value: number; updatedAt: number };

/** Account level comes from lifetime energy spent (counter `energy_spent`), so it needs no extra save field. */
export function accountLevel(save: PlayerSave): { level: number; spent: number; nextAt: number | null } {
  const spent = getCounter(save, 'energy_spent');
  const at = (l: number) => (ACCOUNT_XP_STEP * (l - 1) * l) / 2;
  let level = 1;
  while (level < ACCOUNT_MAX_LEVEL && spent >= at(level + 1)) level++;
  return { level, spent, nextAt: level >= ACCOUNT_MAX_LEVEL ? null : at(level + 1) };
}
export const energyCapForLevel = (level: number) => Math.min(ENERGY_CAP_MAX, ENERGY_BASE_CAP + level - 1);
export const energyCap = (save: PlayerSave) => energyCapForLevel(accountLevel(save).level);

/** Free regen only runs below the cap; amounts above the cap (from refills/rewards) are kept and never decay. */
export function regenEnergy(energy: Energy, now: number, cap: number = ENERGY_BASE_CAP): Energy {
  if (energy.value >= cap) return { value: energy.value, updatedAt: now };
  if (now <= energy.updatedAt) return energy;
  const ticks = Math.floor((now - energy.updatedAt) / ENERGY_REGEN_MS);
  const value = Math.min(cap, energy.value + ticks);
  return { value, updatedAt: value >= cap ? now : energy.updatedAt + ticks * ENERGY_REGEN_MS };
}
export function spendEnergy(energy: Energy, cost: number, now: number, cap: number = ENERGY_BASE_CAP): { ok: boolean; energy: Energy } {
  const e = regenEnergy(energy, now, cap);
  if (e.value < cost) return { ok: false, energy: e };
  return { ok: true, energy: { value: e.value - cost, updatedAt: e.value >= cap ? now : e.updatedAt } };
}
export function msToNextEnergy(energy: Energy, now: number, cap: number = ENERGY_BASE_CAP): number {
  const e = regenEnergy(energy, now, cap);
  return e.value >= cap ? 0 : ENERGY_REGEN_MS - (now - e.updatedAt);
}
/** Adds energy (may exceed the cap). */
export function addEnergy(save: PlayerSave, amount: number, now: number): PlayerSave {
  const cap = energyCap(save);
  const e = regenEnergy(save.energy, now, cap);
  const value = e.value + Math.max(0, Math.trunc(amount));
  return { ...save, energy: { value, updatedAt: value >= cap ? now : e.updatedAt } };
}

export const fullRefillPrice = (refillsToday: number) => REFILL_FULL_PRICES[Math.min(Math.max(0, refillsToday), REFILL_FULL_PRICES.length - 1)]!;
/** Buys energy with diamonds. `full` price rises with each full refill since the last daily reset; `small` is flat. */
export function buyEnergyRefill(save: PlayerSave, pack: 'full' | 'small', now: number): (Ok & { price: number; gained: number }) | Fail {
  const s0 = dailyReset(save, now);
  const price = pack === 'full' ? fullRefillPrice(getCounter(s0, ENERGY_REFILLS_KEY)) : REFILL_SMALL_PRICE;
  if (s0.currencies.diamonds < price) return { ok: false, reason: 'insufficient_diamonds', save };
  const gained = pack === 'full' ? REFILL_FULL_ENERGY : REFILL_SMALL_ENERGY;
  let s: PlayerSave = { ...s0, currencies: { ...s0.currencies, diamonds: s0.currencies.diamonds - price } };
  if (pack === 'full') s = addCounter(s, ENERGY_REFILLS_KEY, 1);
  return { ok: true, save: addEnergy(s, gained, now), price, gained };
}

const clampTz = (tz: number) => Math.max(-840, Math.min(840, Math.trunc(tz) || 0));
const freeSlotAt = (now: number, tz: number): { slot: number; open: boolean; day: number } => {
  const local = now + clampTz(tz) * 60000;
  const day = Math.floor(local / DAY_MS), hour = (local - day * DAY_MS) / 3600000;
  const idx = FREE_REFILL_HOURS.filter(h => hour >= h).length - 1;
  return { slot: day * FREE_REFILL_HOURS.length + idx, open: idx >= 0, day };
};
/** Milliseconds until the next free refill can be claimed (0 = claim now). A missed window does not stack. */
export function msToFreeRefill(save: PlayerSave, now: number, tz = 0): number {
  const last = getCounter(save, FREE_SLOT_KEY);
  const cur = freeSlotAt(now, tz);
  if (cur.open && cur.slot > last) return 0;
  const n = FREE_REFILL_HOURS.length, next = Math.max(last + 1, cur.day * n);
  return Math.max(0, Math.floor(next / n) * DAY_MS + FREE_REFILL_HOURS[next % n]! * 3600000 - clampTz(tz) * 60000 - now);
}
export function claimFreeEnergy(save: PlayerSave, now: number, tz = 0): (Ok & { gained: number }) | Fail {
  if (msToFreeRefill(save, now, tz) > 0) return { ok: false, reason: 'not_ready', save };
  const s = { ...save, quests: { ...save.quests, counters: { ...save.quests.counters, [FREE_SLOT_KEY]: freeSlotAt(now, tz).slot } } };
  return { ok: true, save: addEnergy(s, FREE_REFILL_ENERGY, now), gained: FREE_REFILL_ENERGY };
}

// ---------- hero progression ----------
const heroIdx = (s: PlayerSave, uidStr: string) => s.heroes.findIndex(h => h.uid === uidStr);
function withHero(s: PlayerSave, i: number, h: HeroInstance): PlayerSave { return { ...s, heroes: s.heroes.map((x, j) => (j === i ? h : x)) }; }
export type Fail = { ok: false; reason: string; save: PlayerSave };
export type Ok = { ok: true; save: PlayerSave };

export function grantXpToSquad(save: PlayerSave, xp: number): { save: PlayerSave; levelUps: { uid: string; from: number; to: number }[] } {
  const levelUps: { uid: string; from: number; to: number }[] = [];
  let gained = 0;
  const heroes = save.heroes.map(h => {
    if (!save.squad.includes(h.uid)) return h;
    const r = applyXp(h, xp);
    if (r.levelsGained > 0) { levelUps.push({ uid: h.uid, from: h.level, to: r.inst.level }); gained += r.levelsGained; }
    return r.inst;
  });
  return { save: addMetric({ ...save, heroes }, 'hero_level_up', gained), levelUps };
}

export function levelUpCost(level: number): { gold: number; heroXp: number } {
  const xp = xpToNext(level);
  return { gold: Math.round(xp * 0.5), heroXp: xp };
}
export function levelUpHero(save: PlayerSave, heroUid: string): Ok | Fail {
  const i = heroIdx(save, heroUid), h = save.heroes[i];
  if (!h) return { ok: false, reason: 'no_such_hero', save };
  if (h.level >= levelCap(h.ascension)) return { ok: false, reason: 'level_cap', save };
  const c = levelUpCost(h.level);
  if (save.currencies.gold < c.gold) return { ok: false, reason: 'not_enough_gold', save };
  if (getCounter(save, ITEM.heroXp) < c.heroXp) return { ok: false, reason: 'not_enough_hero_xp', save };
  let s: PlayerSave = { ...save, currencies: { ...save.currencies, gold: save.currencies.gold - c.gold } };
  s = addCounter(s, ITEM.heroXp, -c.heroXp);
  s = withHero(s, i, { ...h, level: h.level + 1, xp: 0 });
  return { ok: true, save: addMetric(addMetric(s, 'gold_spent', c.gold), 'hero_level_up', 1) };
}

export const STAR_COSTS: Record<number, number> = { 1: 20, 2: 40, 3: 80, 4: 140, 5: 240 }; // shards to go from key -> key+1
export function starUpHero(save: PlayerSave, heroUid: string): Ok | Fail {
  const i = heroIdx(save, heroUid), h = save.heroes[i];
  if (!h) return { ok: false, reason: 'no_such_hero', save };
  if (h.stars >= MAX_STARS) return { ok: false, reason: 'max_stars', save };
  const cost = STAR_COSTS[h.stars] ?? 999;
  if (getCounter(save, ITEM.shards) < cost) return { ok: false, reason: 'not_enough_shards', save };
  return { ok: true, save: withHero(addCounter(save, ITEM.shards, -cost), i, { ...h, stars: h.stars + 1 }) };
}

export const ASCEND_COST_GOLD = 20000;
export function ascendHero(save: PlayerSave, heroUid: string): Ok | Fail {
  const i = heroIdx(save, heroUid), h = save.heroes[i];
  if (!h) return { ok: false, reason: 'no_such_hero', save };
  if (h.ascension > 0) return { ok: false, reason: 'already_ascended', save };
  if (h.level < 50) return { ok: false, reason: 'level_too_low', save };
  if (save.currencies.gold < ASCEND_COST_GOLD) return { ok: false, reason: 'not_enough_gold', save };
  const s = { ...save, currencies: { ...save.currencies, gold: save.currencies.gold - ASCEND_COST_GOLD } };
  return { ok: true, save: addMetric(withHero(s, i, { ...h, ascension: 1 }), 'gold_spent', ASCEND_COST_GOLD) };
}

// ---------- gear enhancement (gold + dust sink) ----------
export const GEAR_LEVEL_CAP: Record<Rarity, number> = { common: 5, uncommon: 8, rare: 12, ultra_rare: 15 };
const GEAR_RARITY_COST: Record<Rarity, number> = { common: 0.6, uncommon: 0.8, rare: 1, ultra_rare: 1.4 };
export function enhanceCost(g: GearItem): { gold: number; dust: number } {
  const k = GEAR_RARITY_COST[g.rarity];
  return { gold: Math.round((600 * Math.pow(g.level, 1.5) * k) / 50) * 50, dust: Math.ceil((4 + g.level * 2) * k) };
}
export function enhanceGear(save: PlayerSave, gearUid: string): Ok | Fail {
  const i = save.gear.findIndex(x => x.uid === gearUid), g = save.gear[i];
  if (!g) return { ok: false, reason: 'no_such_gear', save };
  if (g.level >= GEAR_LEVEL_CAP[g.rarity]) return { ok: false, reason: 'gear_max_level', save };
  const c = enhanceCost(g);
  if (save.currencies.gold < c.gold) return { ok: false, reason: 'not_enough_gold', save };
  if (getCounter(save, ITEM.dust) < c.dust) return { ok: false, reason: 'not_enough_dust', save };
  let s: PlayerSave = { ...save, currencies: { ...save.currencies, gold: save.currencies.gold - c.gold }, gear: save.gear.map((x, j) => (j === i ? { ...x, level: x.level + 1 } : x)) };
  s = addCounter(s, ITEM.dust, -c.dust);
  return { ok: true, save: addMetric(addMetric(s, 'gold_spent', c.gold), 'gear_enhanced', 1) };
}

export const SALVAGE_DUST: Record<Rarity, number> = { common: 2, uncommon: 5, rare: 12, ultra_rare: 30 };
/** Breaks an unworn piece of gear into dust. */
export function salvageGear(save: PlayerSave, gearUid: string): (Ok & { dust: number }) | Fail {
  const g = save.gear.find(x => x.uid === gearUid);
  if (!g) return { ok: false, reason: 'no_such_gear', save };
  if (save.heroes.some(h => Object.values(h.equipment).includes(gearUid))) return { ok: false, reason: 'gear_equipped', save };
  const dust = SALVAGE_DUST[g.rarity] + Math.floor((g.level - 1) * enhanceCost(g).dust * 0.5);
  return { ok: true, save: addCounter({ ...save, gear: save.gear.filter(x => x.uid !== gearUid) }, ITEM.dust, dust), dust };
}

// ---------- equipment ----------
export function equip(save: PlayerSave, heroUid: string, gearUid: string): Ok | Fail {
  const i = heroIdx(save, heroUid), h = save.heroes[i];
  const g = save.gear.find(x => x.uid === gearUid);
  if (!h) return { ok: false, reason: 'no_such_hero', save };
  if (!g) return { ok: false, reason: 'no_such_gear', save };
  const heroes = save.heroes.map(x => {
    if (x.uid === heroUid) return { ...x, equipment: { ...x.equipment, [g.slot]: g.uid } };
    if (x.equipment[g.slot] === g.uid) { const eq = { ...x.equipment }; delete eq[g.slot]; return { ...x, equipment: eq }; }
    return x;
  });
  return { ok: true, save: addMetric({ ...save, heroes }, 'gear_equipped', 1) };
}
export function unequip(save: PlayerSave, heroUid: string, slot: GearSlot): Ok | Fail {
  const i = heroIdx(save, heroUid), h = save.heroes[i];
  if (!h) return { ok: false, reason: 'no_such_hero', save };
  const eq = { ...h.equipment }; delete eq[slot];
  return { ok: true, save: withHero(save, i, { ...h, equipment: eq }) };
}
export function heroGear(save: PlayerSave, h: HeroInstance): GearItem[] {
  return Object.values(h.equipment).map(id => save.gear.find(g => g.uid === id)).filter((g): g is GearItem => !!g);
}

// ---------- summon (payment + grant) ----------
export function summonCostFor(tier: SummonTier, count: number) {
  return tier === 'premium' ? { diamonds: SUMMON_COST.premium.diamonds * count } : { gold: SUMMON_COST.standard.gold * count };
}
/** Pays (scrolls first, remainder in currency), pulls, adds new heroes, converts dupes to shards. */
export function performSummon(save: PlayerSave, tier: SummonTier, count: number, heroPool: HeroDef[], rng: () => number, now: number, pick?: PickHero):
  { ok: true; save: PlayerSave; results: SummonResult[] } | Fail {
  const key = tier === 'premium' ? ITEM.scrollPremium : ITEM.scrollStandard;
  const useScrolls = Math.min(getCounter(save, key), count);
  const rest = count - useScrolls;
  const price = tier === 'premium' ? SUMMON_COST.premium.diamonds * rest : SUMMON_COST.standard.gold * rest;
  const have = tier === 'premium' ? save.currencies.diamonds : save.currencies.gold;
  if (have < price) return { ok: false, reason: tier === 'premium' ? 'not_enough_diamonds' : 'not_enough_gold', save };
  let s = addCounter(save, key, -useScrolls);
  s = { ...s, currencies: { ...s.currencies, ...(tier === 'premium' ? { diamonds: s.currencies.diamonds - price } : { gold: s.currencies.gold - price }) } };
  if (tier === 'standard' && price > 0) s = addMetric(s, 'gold_spent', price);
  const out = summonMany(s.summon, tier, count, heroPool, rng, s.heroes.map(h => h.defId), pick);
  const taken = new Set([...s.heroes.map(h => h.uid), ...s.gear.map(g => g.uid)]);
  const heroes = [...s.heroes], squad = [...s.squad];
  for (const r of out.results) if (r.isNew) {
    const inst = newHeroInstance(r.def.id, uid(rng, 'h_', taken), now); taken.add(inst.uid);
    heroes.push(inst); if (squad.length < 4) squad.push(inst.uid);
  }
  s = { ...s, heroes, squad, summon: out.state };
  s = addCounter(s, ITEM.shards, out.shardsGained);
  return { ok: true, save: addMetric(s, 'summons_done', count), results: out.results };
}

// ---------- stages / quests ----------
export const stageXp = (stage: Stage) => stage.energy * 25;

export function startStage(save: PlayerSave, stage: Stage, now: number): (Ok & { levelUp?: { from: number; to: number } }) | Fail {
  if (stage.chapter > save.progress.chapterUnlocked) return { ok: false, reason: 'chapter_locked', save };
  const r = spendEnergy(save.energy, stage.energy, now, energyCap(save));
  if (!r.ok) return { ok: false, reason: 'not_enough_energy', save: { ...save, energy: r.energy } };
  const from = accountLevel(save).level;
  let s = addMetric({ ...save, energy: r.energy }, 'energy_spent', stage.energy);
  const to = accountLevel(s).level;
  if (to > from) s = addEnergy(s, ENERGY_PER_LEVEL_UP * (to - from), now);
  return to > from ? { ok: true, save: s, levelUp: { from, to } } : { ok: true, save: s };
}

export interface CompleteCtx { now?: number; chapter?: Chapter; isFinalStage?: boolean; heroRarity?: ApplyOpts['heroRarity'] }
export function completeStage(save: PlayerSave, stage: Stage, result: BattleResult, rng: () => number, ctx: CompleteCtx = {}):
  { save: PlayerSave; grants: Grant[]; firstClear: boolean; stars: number; levelUps: { uid: string; from: number; to: number }[] } {
  if (!result.victory) return { save, grants: [], firstClear: false, stars: 0, levelUps: [] };
  const first = !(stage.id in save.progress.clearedStages);
  const stars = result.deaths === 0 ? 3 : result.deaths === 1 ? 2 : 1;
  const final = ctx.isFinalStage ?? (ctx.chapter ? ctx.chapter.stages.reduce((m, x) => (x.index > m.index ? x : m)).id === stage.id : false);
  let s: PlayerSave = save;
  const prev = s.progress.clearedStages[stage.id] ?? 0;
  const unlocked = Math.max(s.progress.chapterUnlocked, stage.chapter, final && first ? stage.chapter + 1 : 0);
  s = { ...s, progress: { clearedStages: { ...s.progress.clearedStages, [stage.id]: Math.max(prev, stars) }, chapterUnlocked: unlocked } };
  const r = applyReward(s, first ? stage.firstClear : stage.repeat, rng, { now: ctx.now, heroRarity: ctx.heroRarity });
  s = r.save;
  const xp = grantXpToSquad(s, stageXp(stage));
  s = xp.save;
  s = addMetric(addMetric(s, 'battles_won', 1), 'stages_cleared', 1);
  const side = stage.id.includes(':') || stage.id.startsWith('elite_');
  if (first && !side) s = addMetric(s, 'stages_first_cleared', 1);
  if (result.bossesDefeated && !side) s = addMetric(s, 'bosses_defeated', result.bossesDefeated);
  if (final && first && !side) s = addMetric(s, 'chapter_cleared', 1);
  return { save: s, grants: r.grants, firstClear: first, stars, levelUps: xp.levelUps };
}

const questCounter = (q: Quest) => (q.kind === 'daily' ? `daily:${q.goal.metric}` : q.goal.metric);
export const questProgress = (save: PlayerSave, q: Quest) => Math.min(q.goal.target, getCounter(save, questCounter(q)));
export const isQuestComplete = (save: PlayerSave, q: Quest) => getCounter(save, questCounter(q)) >= q.goal.target;

/** Marks completed quests in save.quests.completed (idempotent). */
export function syncQuests(save: PlayerSave, quests: Quest[]): PlayerSave {
  const add = quests.filter(q => isQuestComplete(save, q) && !save.quests.completed.includes(q.id)).map(q => q.id);
  return add.length ? { ...save, quests: { ...save.quests, completed: [...save.quests.completed, ...add] } } : save;
}

export function claimQuest(save: PlayerSave, quest: Quest, rng: () => number, opts: ApplyOpts = {}):
  { ok: boolean; reason?: string; save: PlayerSave; grants: Grant[] } {
  if (save.quests.claimed.includes(quest.id)) return { ok: false, reason: 'already_claimed', save, grants: [] };
  if (!isQuestComplete(save, quest)) return { ok: false, reason: 'not_complete', save, grants: [] };
  const r = applyReward(save, quest.reward, rng, opts);
  const q = r.save.quests;
  return { ok: true, grants: r.grants, save: { ...r.save, quests: { ...q,
    completed: q.completed.includes(quest.id) ? q.completed : [...q.completed, quest.id], claimed: [...q.claimed, quest.id] } } };
}

export const startOfUtcDay = (t: number) => Math.floor(t / DAY_MS) * DAY_MS;
/** Resets daily counters and daily quest claim state once per UTC day. Returns the same object if nothing to do. */
export function dailyReset(save: PlayerSave, now: number, dailyQuestIds?: string[]): PlayerSave {
  const day = startOfUtcDay(now);
  if (day <= save.quests.dailyResetAt) return save;
  const isDaily = (id: string) => (dailyQuestIds ? dailyQuestIds.includes(id) : id.startsWith('daily'));
  const counters: Record<string, number> = {};
  for (const [k, v] of Object.entries(save.quests.counters)) if (!k.startsWith('daily:')) counters[k] = v;
  return { ...save, quests: { ...save.quests, counters, completed: save.quests.completed.filter(id => !isDaily(id)),
    claimed: save.quests.claimed.filter(id => !isDaily(id)), dailyResetAt: day } };
}

// ---------- new save ----------
export function newSave(accountId: string, displayName: string, now: number, starterHeroDefIds: string[]): PlayerSave {
  const heroes = starterHeroDefIds.map((defId, i) => newHeroInstance(defId, `h_start${i + 1}`, now));
  return {
    version: 2, accountId, displayName, createdAt: now, lastSeen: now,
    currencies: { gold: 5000, diamonds: 600 }, energy: { value: ENERGY_BASE_CAP, updatedAt: now },
    heroes, gear: [], squad: heroes.slice(0, 4).map(h => h.uid),
    progress: { clearedStages: {}, chapterUnlocked: 1 },
    quests: { completed: [], claimed: [], counters: { [ITEM.scrollPremium]: 2, [ITEM.scrollStandard]: 3, [ITEM.shards]: 0, [ITEM.heroXp]: 1000 }, dailyResetAt: startOfUtcDay(now) },
    summon: { pityRare: 0, pityUltra: 0, totalSummons: 0 },
    purchases: [], flags: { isAdmin: false, tutorialDone: false, ftue: { step: 'fight' } }, rngNonce: 0, identities: [], ledger: [],
  };
}
export type { RewardItem };
