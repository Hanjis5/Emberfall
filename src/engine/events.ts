// Live events (pure): login calendar, weekend double drops, Ember Wheel, Wandering Merchant, Lantern Chest, and the Cinder Shop
// (Cinders: an event-only currency earned from the other events, spent only in the Cinder Shop), and the Featured Ultra banner.
// The server owns the schedule (when each event runs, in server time). These rules are shared so the app and the server replay every
// event claim identically. Rewards are paid only while the instance says `live` (the server's EVENT_REWARDS switch).
import type { HeroDef, PlayerSave, Quest, Rarity, Reward, RewardItem, Stage } from '../core/types';
import { hashSeed, mulberry32 } from '../core/rng';
import { ITEM, addCounter, applyReward, getCounter, performSummon, DAY_MS, type ApplyOpts } from './rewards';
import { pickHero, type PityState, type SummonResult } from './summon';
import type { Grant } from './types';

export type EventType = 'login_calendar' | 'weekend_double' | 'ember_wheel' | 'wandering_merchant' | 'lantern_chest' | 'cinder_shop' | 'featured_banner' | 'boss_rush';
/** `live` is the server's EVENT_REWARDS switch (for a `featured_banner` row: its FEATURED_BANNER switch, for a `boss_rush` row: its BOSS_RUSH_REWARDS switch; both also need EVENT_REWARDS);
 *  `cinders` is its separate EVENT_SHOP_REWARDS switch (Cinders paid, Cinder Shop open). */
export interface EventInstance { id: string; type: EventType; start: number; end: number; config: Record<string, number>; live: boolean; cinders?: boolean }
export const FOREVER = Number.MAX_SAFE_INTEGER;
export const EVENT_KINDS = ['calendar_claim', 'wheel_collect', 'wheel_spin', 'merchant_buy', 'lantern_claim', 'cinder_buy', 'featured_summon', 'bossrush_claim'] as const;
export const eventOpen = (e: Pick<EventInstance, 'start' | 'end'>, now: number): boolean => now >= e.start && now < e.end;
export const utcDayNo = (ms: number): number => Math.floor(ms / DAY_MS);

type Fail = { ok: false; reason: string; save: PlayerSave };
const fail = (save: PlayerSave, reason: string): Fail => ({ ok: false, reason, save });
function gate(save: PlayerSave, e: EventInstance, type: EventType, now: number): Fail | null {
  if (e.type !== type) return fail(save, 'wrong_event');
  if (!e.live) return fail(save, 'event_rewards_off');
  if (!eventOpen(e, now)) return fail(save, 'event_closed');
  return null;
}
const setCounter = (s: PlayerSave, key: string, v: number): PlayerSave => addCounter(s, key, v - getCounter(s, key));
export const EV = { calDay: 'event:cal_day', calLast: 'event:cal_last', wheelDay: 'event:wheel_day', wheelGot: 'event:wheel_got', lanternCharges: 'event:lantern_charges', lanternAt: 'event:lantern_at', merchant: 'event:merch:',
  cinders: 'event:cinders', cinderStageDay: 'event:cinder_stage_day', cinderStageGot: 'event:cinder_stage_got', cinderShop: 'event:cshop:',
  featPityUltra: 'event:feat_pity_ultra', featPityRare: 'event:feat_pity_rare', featGuarantee: 'event:feat_guarantee', bossRush: 'event:brush:' } as const;

// ---------------------------------------------------------------- Cinders (event currency; earned only from event claims, never bought, never converted from gems)
/** PROPOSED amounts (docs/ECONOMY-7DAY.md). Paid only while both switches are on (instance `live` and `cinders`). */
export const CINDERS = { calendar: 10, lantern: 3, wheelSpin: 2, weekendClear: 2, weekendDailyCap: 20 } as const;
export const cindersOn = (e: Pick<EventInstance, 'live' | 'cinders'>): boolean => e.live && e.cinders === true;
export const cinderBalance = (save: PlayerSave): number => getCounter(save, EV.cinders);
const payCinders = (s: PlayerSave, e: EventInstance, n: number): PlayerSave => (cindersOn(e) && n > 0 ? addCounter(s, EV.cinders, n) : s);

// ---------------------------------------------------------------- 28-day login calendar
export const CALENDAR_DAYS = 28;
export interface CalendarDay { items: RewardItem[]; tokens: number }
const g = (n: number): RewardItem => ({ kind: 'gold', amount: n });
/** One claim per UTC day; the calendar moves one day forward only when you claim. Days 7, 14, 21 and 28 are the big ones. */
export const CALENDAR: CalendarDay[] = Array.from({ length: CALENDAR_DAYS }, (_, i) => {
  const day = i + 1;
  if (day === 28) return { items: [{ kind: 'diamonds', amount: 100 }, { kind: 'summon_scroll', tier: 'premium', amount: 1 }, g(20_000), { kind: 'dust', amount: 30 }], tokens: 3 };
  if (day === 21) return { items: [{ kind: 'diamonds', amount: 55 }, g(14_000), { kind: 'dust', amount: 20 }], tokens: 2 };
  if (day === 14) return { items: [{ kind: 'diamonds', amount: 40 }, g(10_000), { kind: 'dust', amount: 15 }], tokens: 2 };
  if (day === 7) return { items: [{ kind: 'diamonds', amount: 15 }, g(6_000), { kind: 'dust', amount: 10 }], tokens: 1 };
  const items: RewardItem[] = [g(800 + (day % 7) * 200)];
  if (day % 7 === 3 || day % 7 === 5) items.push({ kind: 'dust', amount: 2 + (day % 3) });
  if (day % 7 === 6) items.push({ kind: 'energy', amount: 30 });
  return { items, tokens: day % 7 === 3 || day % 7 === 5 ? 1 : 0 };
});
export function claimCalendar(save: PlayerSave, e: EventInstance, now: number, rng: () => number, o: ApplyOpts = {}): (({ ok: true; save: PlayerSave; grants: Grant[]; day: number; tokens: number; cinders: number }) | Fail) {
  const bad = gate(save, e, 'login_calendar', now); if (bad) return bad;
  const today = utcDayNo(now);
  if (getCounter(save, EV.calLast) >= today) return fail(save, 'already_claimed');
  const claimed = getCounter(save, EV.calDay), entry = CALENDAR[claimed % CALENDAR_DAYS]!;
  const r = applyReward(save, { items: entry.items }, rng, { ...o, now });
  let s = setCounter(setCounter(r.save, EV.calDay, claimed + 1), EV.calLast, today);
  if (entry.tokens) s = addCounter(s, ITEM.wheelToken, entry.tokens);
  const cinders = cindersOn(e) ? CINDERS.calendar : 0;
  return { ok: true, save: payCinders(s, e, cinders), grants: r.grants, day: (claimed % CALENDAR_DAYS) + 1, tokens: entry.tokens, cinders };
}
export const calendarClaimedToday = (save: PlayerSave, now: number): boolean => getCounter(save, EV.calLast) >= utcDayNo(now);

// ---------------------------------------------------------------- Ember Wheel (tokens only, no gems, no real money)
export const WHEEL_DAILY_TOKEN_CAP = 3;
export interface WheelSlice { id: string; label: string; weight: number; items: RewardItem[] }
/** Weights add up to 1000, so the odds shown on screen are weight / 10 percent. */
export const WHEEL_SLICES: WheelSlice[] = [
  { id: 'gold4k', label: '4,000 gold', weight: 312, items: [g(4_000)] },
  { id: 'gold8k', label: '8,000 gold', weight: 150, items: [g(8_000)] },
  { id: 'dust10', label: '10 Gear Dust', weight: 180, items: [{ kind: 'dust', amount: 10 }] },
  { id: 'dust25', label: '25 Gear Dust', weight: 90, items: [{ kind: 'dust', amount: 25 }] },
  { id: 'shards10', label: '10 Echo Shards', weight: 120, items: [{ kind: 'shards', amount: 10 }] },
  { id: 'scroll', label: 'Standard Scroll', weight: 80, items: [{ kind: 'summon_scroll', tier: 'standard', amount: 1 }] },
  { id: 'energy30', label: '30 Energy', weight: 40, items: [{ kind: 'energy', amount: 30 }] },
  { id: 'gems10', label: '10 Gems', weight: 22, items: [{ kind: 'diamonds', amount: 10 }] },
  { id: 'gems30', label: '30 Gems', weight: 6, items: [{ kind: 'diamonds', amount: 30 }] },
];
export const WHEEL_TOTAL = WHEEL_SLICES.reduce((t, s) => t + s.weight, 0);
export const wheelOddsPct = (s: WheelSlice): number => (s.weight / WHEEL_TOTAL) * 100;
export function pickSlice(rng: () => number): WheelSlice {
  let r = rng() * WHEEL_TOTAL;
  for (const s of WHEEL_SLICES) { if (r < s.weight) return s; r -= s.weight; }
  return WHEEL_SLICES[WHEEL_SLICES.length - 1]!;
}
export const wheelTokens = (save: PlayerSave): number => getCounter(save, ITEM.wheelToken);
/** Tokens come from daily quests: one for each daily quest claimed today, up to 3 a day. Collecting is idempotent per day. */
export function collectWheelTokens(save: PlayerSave, e: EventInstance, now: number, dailyIds: string[]): ({ ok: true; save: PlayerSave; gained: number }) | Fail {
  const bad = gate(save, e, 'ember_wheel', now); if (bad) return bad;
  const today = utcDayNo(now);
  const allowance = Math.min(WHEEL_DAILY_TOKEN_CAP, save.quests.claimed.filter((id) => dailyIds.includes(id)).length);
  const got = getCounter(save, EV.wheelDay) === today ? getCounter(save, EV.wheelGot) : 0;
  const gain = allowance - got;
  if (gain <= 0) return fail(save, 'nothing_to_collect');
  return { ok: true, save: addCounter(setCounter(setCounter(save, EV.wheelDay, today), EV.wheelGot, allowance), ITEM.wheelToken, gain), gained: gain };
}
/** One spin costs one wheel token. There is no other way to pay. */
export function spinWheel(save: PlayerSave, e: EventInstance, now: number, rng: () => number, o: ApplyOpts = {}): ({ ok: true; save: PlayerSave; slice: WheelSlice; grants: Grant[]; cinders: number }) | Fail {
  const bad = gate(save, e, 'ember_wheel', now); if (bad) return bad;
  if (wheelTokens(save) < 1) return fail(save, 'no_token');
  const slice = pickSlice(rng);
  const r = applyReward(addCounter(save, ITEM.wheelToken, -1), { items: slice.items }, rng, { ...o, now });
  const cinders = cindersOn(e) ? CINDERS.wheelSpin : 0;
  return { ok: true, save: payCinders(r.save, e, cinders), slice, grants: r.grants, cinders };
}

// ---------------------------------------------------------------- Wandering Merchant (gold or Gear Dust only)
export const MERCHANT_SLOTS = 4;
export interface MerchantItem { id: string; label: string; items: RewardItem[]; price: { gold?: number; dust?: number }; was: { gold?: number; dust?: number }; weight: number }
const price = (list: { gold?: number; dust?: number }, pct = 60): { gold?: number; dust?: number } => ({ ...(list.gold ? { gold: Math.round((list.gold * pct) / 100 / 50) * 50 } : {}), ...(list.dust ? { dust: Math.round((list.dust * pct) / 100) } : {}) });
const entry = (id: string, label: string, items: RewardItem[], was: { gold?: number; dust?: number }, weight: number): MerchantItem => ({ id, label, items, was, price: price(was), weight });
export const MERCHANT_POOL: MerchantItem[] = [
  entry('scroll', 'Standard Scroll', [{ kind: 'summon_scroll', tier: 'standard', amount: 1 }], { gold: 30_000 }, 3),
  entry('shards', '10 Echo Shards', [{ kind: 'shards', amount: 10 }], { gold: 20_000 }, 3),
  entry('dust_pack', '20 Gear Dust', [{ kind: 'dust', amount: 20 }], { gold: 25_000 }, 3),
  entry('energy', '40 Energy', [{ kind: 'energy', amount: 40 }], { dust: 25 }, 2),
  entry('gear_rare', 'Rare gear (weapon)', [{ kind: 'gear', slot: 'weapon', rarity: 'rare' }], { dust: 60 }, 1),
  entry('gear_rare2', 'Rare gear (amulet)', [{ kind: 'gear', slot: 'amulet', rarity: 'rare' }], { dust: 60 }, 1),
  entry('gear_unc', 'Uncommon gear (chest)', [{ kind: 'gear', slot: 'chest', rarity: 'uncommon' }], { gold: 40_000 }, 2),
  entry('xp', '3,000 Hero XP', [{ kind: 'hero_xp', amount: 3_000 }], { gold: 24_000 }, 2),
];
/** The stock a player sees for one visit. Seeded by (their economy id, the visit), so reopening or re-syncing never changes it. */
export function merchantStock(economyId: string, eventId: string): MerchantItem[] {
  const rng = mulberry32(hashSeed('merchant', economyId, eventId));
  const left = [...MERCHANT_POOL], out: MerchantItem[] = [];
  while (out.length < MERCHANT_SLOTS && left.length) {
    let r = rng() * left.reduce((t, x) => t + x.weight, 0), i = 0;
    for (; i < left.length - 1; i++) { if (r < left[i]!.weight) break; r -= left[i]!.weight; }
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}
export const merchantKey = (eventId: string, slot: number): string => `${EV.merchant}${eventId}:${slot}`;
export const merchantBought = (save: PlayerSave, eventId: string, slot: number): boolean => getCounter(save, merchantKey(eventId, slot)) > 0;
export function merchantBuy(save: PlayerSave, e: EventInstance, slot: number, now: number, rng: () => number, o: ApplyOpts = {}): ({ ok: true; save: PlayerSave; item: MerchantItem; grants: Grant[] }) | Fail {
  const bad = gate(save, e, 'wandering_merchant', now); if (bad) return bad;
  const item = merchantStock(save.economyId ?? save.accountId, e.id)[slot];
  if (!Number.isInteger(slot) || !item) return fail(save, 'no_such_slot');
  if (merchantBought(save, e.id, slot)) return fail(save, 'sold_out');
  const { gold = 0, dust = 0 } = item.price;
  if (save.currencies.gold < gold) return fail(save, 'not_enough_gold');
  if (getCounter(save, ITEM.dust) < dust) return fail(save, 'not_enough_dust');
  let s: PlayerSave = { ...save, currencies: { ...save.currencies, gold: save.currencies.gold - gold } };
  if (dust) s = addCounter(s, ITEM.dust, -dust);
  const r = applyReward(s, { items: item.items }, rng, { ...o, now });
  return { ok: true, save: addCounter(r.save, merchantKey(e.id, slot), 1), item, grants: r.grants };
}

// ---------------------------------------------------------------- Lantern Chest (free, every 4 hours, up to 2 charges)
export const LANTERN_PERIOD_MS = 4 * 60 * 60 * 1000;
export const LANTERN_MAX = 2;
export function lanternState(save: PlayerSave, e: EventInstance, now: number): { charges: number; at: number } {
  const period = e.config.periodMs ?? LANTERN_PERIOD_MS, max = e.config.maxCharges ?? LANTERN_MAX;
  const c = getCounter(save, EV.lanternCharges), at = getCounter(save, EV.lanternAt);
  if (at === 0) return { charges: max, at: now };                          // the first visit finds the chest full
  const gained = Math.max(0, Math.floor((now - at) / period)), charges = Math.min(max, c + gained);
  return { charges, at: charges >= max ? now : at + gained * period };
}
export const lanternNextMs = (save: PlayerSave, e: EventInstance, now: number): number => {
  const st = lanternState(save, e, now), period = e.config.periodMs ?? LANTERN_PERIOD_MS;
  return st.charges >= (e.config.maxCharges ?? LANTERN_MAX) ? 0 : Math.max(0, st.at + period - now);
};
/** gold 1,000-3,000, Gear Dust 3-6, and now and then (3%) 3 gems. */
export function claimLantern(save: PlayerSave, e: EventInstance, now: number, rng: () => number, o: ApplyOpts = {}): ({ ok: true; save: PlayerSave; grants: Grant[]; charges: number; cinders: number }) | Fail {
  const bad = gate(save, e, 'lantern_chest', now); if (bad) return bad;
  const st = lanternState(save, e, now);
  if (st.charges < 1) return fail(save, 'not_ready');
  const max = e.config.maxCharges ?? LANTERN_MAX;
  const items: RewardItem[] = [g(1_000 + Math.floor(rng() * 5) * 500), { kind: 'dust', amount: 3 + Math.floor(rng() * 4) }];
  if (rng() < 0.03) items.push({ kind: 'diamonds', amount: 3 });
  const r = applyReward(save, { items }, rng, { ...o, now });
  const left = st.charges - 1;
  const cinders = cindersOn(e) ? CINDERS.lantern : 0;
  return { ok: true, save: payCinders(setCounter(setCounter(r.save, EV.lanternCharges, left), EV.lanternAt, st.charges >= max ? now : st.at), e, cinders), grants: r.grants, charges: left, cinders };
}

// ---------------------------------------------------------------- weekend double drops (story stages only)
export const isStoryStage = (stage: Pick<Stage, 'id'>): boolean => /^c\d+s\d+$/.test(stage.id);
/** The extra gold and Gear Dust a weekend clear adds: the stage's own gold and dust again (x2 total). Gems, scrolls, shards and gear are never doubled. */
export function weekendBonus(stage: Pick<Stage, 'id'>, grants: Grant[], e: EventInstance, now: number): RewardItem[] {
  if (e.type !== 'weekend_double' || !e.live || !eventOpen(e, now) || !isStoryStage(stage)) return [];
  const extra = Math.max(0, Math.min(3, e.config.mult ?? 2) - 1);
  let gold = 0, dust = 0;
  for (const gr of grants) { if (gr.item.kind === 'gold') gold += gr.item.amount; else if (gr.item.kind === 'dust') dust += gr.item.amount; }
  const out: RewardItem[] = [];
  if (gold * extra > 0) out.push({ kind: 'gold', amount: gold * extra });
  if (dust * extra > 0) out.push({ kind: 'dust', amount: dust * extra });
  return out;
}

/** Cinders for a weekend story clear: CINDERS.weekendClear each, at most CINDERS.weekendDailyCap per UTC day. Only with both switches on. */
export function weekendCinders(save: PlayerSave, stage: Pick<Stage, 'id'>, e: EventInstance, now: number): { save: PlayerSave; cinders: number } {
  if (e.type !== 'weekend_double' || !cindersOn(e) || !eventOpen(e, now) || !isStoryStage(stage)) return { save, cinders: 0 };
  const today = utcDayNo(now), got = getCounter(save, EV.cinderStageDay) === today ? getCounter(save, EV.cinderStageGot) : 0;
  const n = Math.max(0, Math.min(CINDERS.weekendClear, CINDERS.weekendDailyCap - got));
  if (!n) return { save, cinders: 0 };
  return { save: addCounter(setCounter(setCounter(save, EV.cinderStageDay, today), EV.cinderStageGot, got + n), EV.cinders, n), cinders: n };
}

// ---------------------------------------------------------------- Cinder Shop (Cinders only; weekly rotation scheduled by the server)
export interface CinderItem { id: string; label: string; items: RewardItem[]; price: number; limit: number }
/** PROPOSED. Each rotation shows CINDER_SLOTS of these (seeded by the rotation id, the same for everyone) plus one featured item. */
export const CINDER_POOL: CinderItem[] = [
  { id: 'gold_s', label: '8,000 gold', items: [g(8_000)], price: 10, limit: 5 },
  { id: 'gold_l', label: '25,000 gold', items: [g(25_000)], price: 30, limit: 2 },
  { id: 'dust', label: '20 Gear Dust', items: [{ kind: 'dust', amount: 20 }], price: 20, limit: 3 },
  { id: 'shards', label: '10 Echo Shards', items: [{ kind: 'shards', amount: 10 }], price: 25, limit: 3 },
  { id: 'energy', label: '40 Energy', items: [{ kind: 'energy', amount: 40 }], price: 20, limit: 2 },
  { id: 'scroll', label: 'Standard Scroll', items: [{ kind: 'summon_scroll', tier: 'standard', amount: 1 }], price: 40, limit: 1 },
];
/** The featured slot alternates by rotation: gems on even rotations, a Premium Scroll on odd ones. One of each per rotation at most. */
export const CINDER_FEATURED: CinderItem[] = [
  { id: 'gems', label: '20 Gems', items: [{ kind: 'diamonds', amount: 20 }], price: 90, limit: 1 },
  { id: 'premium', label: 'Premium Scroll', items: [{ kind: 'summon_scroll', tier: 'premium', amount: 1 }], price: 200, limit: 1 },
];
export const CINDER_SLOTS = 4;
export function cinderStock(e: Pick<EventInstance, 'id' | 'config'>): CinderItem[] {
  const rng = mulberry32(hashSeed('cinder_shop', e.id)), left = [...CINDER_POOL], out: CinderItem[] = [];
  while (out.length < CINDER_SLOTS && left.length) out.push(left.splice(Math.floor(rng() * left.length) % left.length, 1)[0]!);
  const rot = Math.abs(Math.trunc(e.config.rotation ?? 0));
  return [...out, CINDER_FEATURED[rot % CINDER_FEATURED.length]!];
}
export const cinderKey = (eventId: string, itemId: string): string => `${EV.cinderShop}${eventId}:${itemId}`;
export const cinderBought = (save: PlayerSave, eventId: string, itemId: string): number => getCounter(save, cinderKey(eventId, itemId));
export function cinderBuy(save: PlayerSave, e: EventInstance, itemId: string, now: number, rng: () => number, o: ApplyOpts = {}): ({ ok: true; save: PlayerSave; item: CinderItem; grants: Grant[] }) | Fail {
  const bad = gate(save, e, 'cinder_shop', now); if (bad) return bad;
  if (e.cinders !== true) return fail(save, 'shop_rewards_off');
  const item = typeof itemId === 'string' ? cinderStock(e).find((x) => x.id === itemId) : undefined;
  if (!item) return fail(save, 'no_such_item');
  if (cinderBought(save, e.id, item.id) >= item.limit) return fail(save, 'sold_out');
  if (cinderBalance(save) < item.price) return fail(save, 'not_enough_cinders');
  const r = applyReward(addCounter(save, EV.cinders, -item.price), { items: item.items }, rng, { ...o, now });
  return { ok: true, save: addCounter(r.save, cinderKey(e.id, item.id), 1), item, grants: r.grants };
}

// ---------------------------------------------------------------- Featured Ultra banner (a rate-up banner; a gem sink, never a source)
// Exactly the premium banner's odds and cost (SUMMON_RATES.premium, PITY.premium, SUMMON_COST.premium, the 10-pull Rare+ guarantee).
// The one difference: an Ultra pulled here is the featured hero 50% of the time; losing that 50/50 makes the next Ultra here the featured hero.
// The featured banner has its OWN pity (Ultra pity, Rare+ pity, the guarantee flag) in `event:feat_*` counters: premium pulls never move it,
// featured pulls never move the premium pity, and it carries over from one featured window to the next.
/** The featured hero of each window: `config.hero` indexes this list (the server rotates through it one window at a time; the owner can edit the row). PROPOSED order. */
export const FEATURED_ROTATION = ['ct_ignatia_ashcrown', 'tb_nerith_moonsinger', 'wr_veyra_moonhowl', 'hc_seneschal_ormund_nil', 'do_aurelian_the_unsetting',
  'ct_perpetua_cindermother', 'tb_aldous_lanternkeel', 'wr_grandmother_yggra', 'hc_duchess_mirelle_vesperine', 'do_abbot_percival_whiskerby'] as const;
export const FEATURED_WINDOW_DAYS = 14;
export const FEATURED_WIN_CHANCE = 0.5;
export const featuredHeroId = (e: Pick<EventInstance, 'config'>): string | undefined => {
  const i = e.config.hero;
  return Number.isInteger(i) && i! >= 0 && i! < FEATURED_ROTATION.length ? FEATURED_ROTATION[i!] : undefined;
};
export interface FeaturedPity { pityRare: number; pityUltra: number; guaranteed: boolean }
export const featuredPity = (save: PlayerSave): FeaturedPity => ({ pityRare: getCounter(save, EV.featPityRare), pityUltra: getCounter(save, EV.featPityUltra), guaranteed: getCounter(save, EV.featGuarantee) > 0 });
/** won = the 50/50 went to the featured hero; lost = an off-banner Ultra (the next one is guaranteed); guaranteed = paid out by the guarantee. */
export type FeaturedOutcome = 'won' | 'lost' | 'guaranteed';
/**
 * One featured summon of `count` (1 or 10), paid exactly like a premium summon (Premium Scrolls first, then 300 gems each).
 * `heroId` must be the window's featured hero: a client that names another is refused (`wrong_featured_hero`).
 */
export function featuredSummon(save: PlayerSave, e: EventInstance, heroId: string, count: number, pool: HeroDef[], now: number, rng: () => number):
  ({ ok: true; save: PlayerSave; results: SummonResult[]; outcomes: FeaturedOutcome[]; pity: FeaturedPity }) | Fail {
  if (e.type !== 'featured_banner') return fail(save, 'wrong_event');
  if (!e.live) return fail(save, 'banner_off');
  if (!eventOpen(e, now)) return fail(save, 'event_closed');
  if (count !== 1 && count !== 10) return fail(save, 'invalid_count');
  const feat = featuredHeroId(e), fdef = feat ? pool.find((h) => h.id === feat && h.rarity === 'ultra_rare') : undefined;
  if (!fdef) return fail(save, 'no_featured_hero');
  if (heroId !== fdef.id) return fail(save, 'wrong_featured_hero');
  const others = pool.filter((h) => h.rarity === 'ultra_rare' && h.id !== fdef.id);
  let guaranteed = getCounter(save, EV.featGuarantee) > 0;
  const outcomes: FeaturedOutcome[] = [];
  const pick = (p: HeroDef[], rarity: Rarity, r: () => number): HeroDef => {
    if (rarity !== 'ultra_rare') return pickHero(p, rarity, r);
    if (guaranteed || !others.length) { outcomes.push(guaranteed ? 'guaranteed' : 'won'); guaranteed = false; return fdef; }
    if (r() < FEATURED_WIN_CHANCE) { outcomes.push('won'); return fdef; }
    outcomes.push('lost'); guaranteed = true;
    return others[Math.floor(r() * others.length) % others.length]!;
  };
  const st: PityState = { pityRare: getCounter(save, EV.featPityRare), pityUltra: getCounter(save, EV.featPityUltra), totalSummons: save.summon.totalSummons };
  const r = performSummon({ ...save, summon: st }, 'premium', count, pool, rng, now, pick);
  if (!r.ok) return fail(save, r.reason);
  const after = r.save.summon;
  let s: PlayerSave = { ...r.save, summon: { ...save.summon, totalSummons: after.totalSummons } };        // the premium banner's own pity is untouched
  s = setCounter(setCounter(setCounter(s, EV.featPityRare, after.pityRare), EV.featPityUltra, after.pityUltra), EV.featGuarantee, guaranteed ? 1 : 0);
  return { ok: true, save: s, results: r.results, outcomes, pity: featuredPity(s) };
}

/** Is a claimed daily quest list long enough for tokens? (helper for the UI) */
export const dailyClaimedCount = (save: PlayerSave, quests: Quest[]): number => { const ids = quests.filter((q) => q.kind === 'daily').map((q) => q.id); return save.quests.claimed.filter((id) => ids.includes(id)).length; };
export type { Reward };
