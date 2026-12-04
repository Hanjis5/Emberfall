// Live events (pure): login calendar, weekend double drops, Ember Wheel, Wandering Merchant, Lantern Chest.
// The server owns the schedule (when each event runs, in server time). These rules are shared so the app and the server replay every
// event claim identically. Rewards are paid only while the instance says `live` (the server's EVENT_REWARDS switch).
import type { PlayerSave, Quest, Reward, RewardItem, Stage } from '../core/types';
import { hashSeed, mulberry32 } from '../core/rng';
import { ITEM, addCounter, applyReward, getCounter, DAY_MS, type ApplyOpts } from './rewards';
import type { Grant } from './types';

export type EventType = 'login_calendar' | 'weekend_double' | 'ember_wheel' | 'wandering_merchant' | 'lantern_chest';
export interface EventInstance { id: string; type: EventType; start: number; end: number; config: Record<string, number>; live: boolean }
export const FOREVER = Number.MAX_SAFE_INTEGER;
export const EVENT_KINDS = ['calendar_claim', 'wheel_collect', 'wheel_spin', 'merchant_buy', 'lantern_claim'] as const;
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
export const EV = { calDay: 'event:cal_day', calLast: 'event:cal_last', wheelDay: 'event:wheel_day', wheelGot: 'event:wheel_got', lanternCharges: 'event:lantern_charges', lanternAt: 'event:lantern_at', merchant: 'event:merch:' } as const;

// ---------------------------------------------------------------- 28-day login calendar
export const CALENDAR_DAYS = 28;
export interface CalendarDay { items: RewardItem[]; tokens: number }
const g = (n: number): RewardItem => ({ kind: 'gold', amount: n });
/** One claim per UTC day; the calendar moves one day forward only when you claim. Days 7, 14, 21 and 28 are the big ones. */
export const CALENDAR: CalendarDay[] = Array.from({ length: CALENDAR_DAYS }, (_, i) => {
  const day = i + 1;
  if (day === 28) return { items: [{ kind: 'diamonds', amount: 120 }, { kind: 'summon_scroll', tier: 'premium', amount: 1 }, g(30_000), { kind: 'dust', amount: 40 }], tokens: 3 };
  if (day === 21) return { items: [{ kind: 'diamonds', amount: 70 }, g(20_000), { kind: 'dust', amount: 25 }], tokens: 2 };
  if (day === 14) return { items: [{ kind: 'diamonds', amount: 50 }, g(15_000), { kind: 'dust', amount: 18 }], tokens: 2 };
  if (day === 7) return { items: [{ kind: 'diamonds', amount: 30 }, g(10_000), { kind: 'dust', amount: 12 }], tokens: 1 };
  const items: RewardItem[] = [g(2_000 + (day % 7) * 500)];
  if (day % 7 === 3 || day % 7 === 5) items.push({ kind: 'dust', amount: 3 + (day % 4) });
  if (day % 7 === 6) items.push({ kind: 'energy', amount: 30 });
  return { items, tokens: day % 7 === 3 || day % 7 === 5 ? 1 : 0 };
});
export function claimCalendar(save: PlayerSave, e: EventInstance, now: number, rng: () => number, o: ApplyOpts = {}): (({ ok: true; save: PlayerSave; grants: Grant[]; day: number; tokens: number }) | Fail) {
  const bad = gate(save, e, 'login_calendar', now); if (bad) return bad;
  const today = utcDayNo(now);
  if (getCounter(save, EV.calLast) >= today) return fail(save, 'already_claimed');
  const claimed = getCounter(save, EV.calDay), entry = CALENDAR[claimed % CALENDAR_DAYS]!;
  const r = applyReward(save, { items: entry.items }, rng, { ...o, now });
  let s = setCounter(setCounter(r.save, EV.calDay, claimed + 1), EV.calLast, today);
  if (entry.tokens) s = addCounter(s, ITEM.wheelToken, entry.tokens);
  return { ok: true, save: s, grants: r.grants, day: (claimed % CALENDAR_DAYS) + 1, tokens: entry.tokens };
}
export const calendarClaimedToday = (save: PlayerSave, now: number): boolean => getCounter(save, EV.calLast) >= utcDayNo(now);

// ---------------------------------------------------------------- Ember Wheel (tokens only, no gems, no real money)
export const WHEEL_DAILY_TOKEN_CAP = 3;
export interface WheelSlice { id: string; label: string; weight: number; items: RewardItem[] }
/** Weights add up to 1000, so the odds shown on screen are weight / 10 percent. */
export const WHEEL_SLICES: WheelSlice[] = [
  { id: 'gold5k', label: '5,000 gold', weight: 300, items: [g(5_000)] },
  { id: 'gold10k', label: '10,000 gold', weight: 150, items: [g(10_000)] },
  { id: 'dust10', label: '10 Gear Dust', weight: 180, items: [{ kind: 'dust', amount: 10 }] },
  { id: 'dust25', label: '25 Gear Dust', weight: 90, items: [{ kind: 'dust', amount: 25 }] },
  { id: 'shards10', label: '10 Echo Shards', weight: 120, items: [{ kind: 'shards', amount: 10 }] },
  { id: 'scroll', label: 'Standard Scroll', weight: 80, items: [{ kind: 'summon_scroll', tier: 'standard', amount: 1 }] },
  { id: 'energy30', label: '30 Energy', weight: 40, items: [{ kind: 'energy', amount: 30 }] },
  { id: 'gems10', label: '10 Gems', weight: 30, items: [{ kind: 'diamonds', amount: 10 }] },
  { id: 'gems30', label: '30 Gems', weight: 10, items: [{ kind: 'diamonds', amount: 30 }] },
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
export function spinWheel(save: PlayerSave, e: EventInstance, now: number, rng: () => number, o: ApplyOpts = {}): ({ ok: true; save: PlayerSave; slice: WheelSlice; grants: Grant[] }) | Fail {
  const bad = gate(save, e, 'ember_wheel', now); if (bad) return bad;
  if (wheelTokens(save) < 1) return fail(save, 'no_token');
  const slice = pickSlice(rng);
  const r = applyReward(addCounter(save, ITEM.wheelToken, -1), { items: slice.items }, rng, { ...o, now });
  return { ok: true, save: r.save, slice, grants: r.grants };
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
/** gold 3,000-6,000, Gear Dust 4-8, and now and then (5%) 3 gems. */
export function claimLantern(save: PlayerSave, e: EventInstance, now: number, rng: () => number, o: ApplyOpts = {}): ({ ok: true; save: PlayerSave; grants: Grant[]; charges: number }) | Fail {
  const bad = gate(save, e, 'lantern_chest', now); if (bad) return bad;
  const st = lanternState(save, e, now);
  if (st.charges < 1) return fail(save, 'not_ready');
  const max = e.config.maxCharges ?? LANTERN_MAX;
  const items: RewardItem[] = [g(3_000 + Math.floor(rng() * 7) * 500), { kind: 'dust', amount: 4 + Math.floor(rng() * 5) }];
  if (rng() < 0.05) items.push({ kind: 'diamonds', amount: 3 });
  const r = applyReward(save, { items }, rng, { ...o, now });
  const left = st.charges - 1;
  return { ok: true, save: setCounter(setCounter(r.save, EV.lanternCharges, left), EV.lanternAt, st.charges >= max ? now : st.at), grants: r.grants, charges: left };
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

/** Is a claimed daily quest list long enough for tokens? (helper for the UI) */
export const dailyClaimedCount = (save: PlayerSave, quests: Quest[]): number => { const ids = quests.filter((q) => q.kind === 'daily').map((q) => q.id); return save.quests.claimed.filter((id) => ids.includes(id)).length; };
export type { Reward };
