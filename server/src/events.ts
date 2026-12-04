import { arenaWeek, arenaWeekStart } from '../../src/engine/arena';
import { FEATURED_ROTATION, FEATURED_WINDOW_DAYS, FOREVER, utcDayNo, type EventInstance, type EventType } from '../../src/engine/events';
import { DAY_MS } from '../../src/engine/rewards';
import { BOSS_RUSH, BOSS_RUSH_DAYS, BOSS_RUSH_FROM_DAY, bossRushEventId, isBossRushWeek } from '../../src/engine/bossRush';
import { authenticate } from './auth';
import type { Env } from './env';
import { err, json, now } from './util';

const HOUR = 3_600_000;
/** Wandering Merchant visits: Tuesday, Friday and Sunday, 16:00-20:00 UTC (a few hours, a few times a week). */
const MERCHANT_DOWS = [1, 4, 6], MERCHANT_FROM = 16, MERCHANT_LEN = 4;      // 0 = Monday
export const dowMon0 = (ms: number): number => (utcDayNo(ms) + 3) % 7;

interface Row { id: string; type: EventType; start_ms: number; end_ms: number; config: string; enabled: number }
/** Featured Ultra banner windows: 14 days each, starting on a Monday 00:00 UTC (every other Arena week). Window n runs arena weeks 2n and 2n+1. */
export const featuredWindow = (t: number): number => Math.floor(arenaWeek(t) / 2);
export const featuredWindowStart = (n: number): number => arenaWeekStart(2 * n);
/** PROPOSED: the window starting Monday 2026-12-14 00:00 UTC features FEATURED_ROTATION[0]; each later window the next hero (a 140-day cycle). */
export const FEATURED_FIRST_WINDOW = 1486;
export const featuredHeroIndex = (n: number): number => (((n - FEATURED_FIRST_WINDOW) % FEATURED_ROTATION.length) + FEATURED_ROTATION.length) % FEATURED_ROTATION.length;
const stable = (c: Record<string, number>): string => JSON.stringify(Object.keys(c).sort().map((k) => [k, c[k]]));

/** The recurring schedule as rows. Inserted with INSERT OR IGNORE, so the owner can edit or disable a row in D1 and it stays that way. */
function generated(t: number): Row[] {
  const rows: Row[] = [
    { id: 'calendar', type: 'login_calendar', start_ms: 0, end_ms: FOREVER, config: JSON.stringify({ days: 28 }), enabled: 1 },
    { id: 'wheel', type: 'ember_wheel', start_ms: 0, end_ms: FOREVER, config: JSON.stringify({ dailyTokenCap: 3 }), enabled: 1 },
    { id: 'lantern', type: 'lantern_chest', start_ms: 0, end_ms: FOREVER, config: JSON.stringify({ periodMs: 4 * HOUR, maxCharges: 2 }), enabled: 1 },
  ];
  for (let n = featuredWindow(t) - 1; n <= featuredWindow(t) + 2; n++) {           // featured hero: featuredHeroIndex(window) (the owner can edit `hero` or disable a row in D1)
    const st = featuredWindowStart(n);
    rows.push({ id: `fban:${n}`, type: 'featured_banner', start_ms: st, end_ms: st + FEATURED_WINDOW_DAYS * DAY_MS, config: JSON.stringify({ window: n, hero: featuredHeroIndex(n) }), enabled: 1 });
  }
  for (let w = arenaWeek(t) - 1; w <= arenaWeek(t) + 5; w++) {
    const mon = arenaWeekStart(w);
    rows.push({ id: `cshop:${w}`, type: 'cinder_shop', start_ms: mon, end_ms: mon + 7 * DAY_MS, config: JSON.stringify({ rotation: w }), enabled: 1 });   // Cinder Shop rotation: Monday 00:00 to Monday 00:00 UTC
    rows.push({ id: `weekend:${w}`, type: 'weekend_double', start_ms: mon + 5 * DAY_MS, end_ms: mon + 7 * DAY_MS, config: JSON.stringify({ mult: 2 }), enabled: 1 });   // Saturday 00:00 to Monday 00:00
    if (isBossRushWeek(w)) rows.push({ id: bossRushEventId(w), type: 'boss_rush', start_ms: mon + BOSS_RUSH_FROM_DAY * DAY_MS, end_ms: mon + (BOSS_RUSH_FROM_DAY + BOSS_RUSH_DAYS) * DAY_MS, config: JSON.stringify({ week: w, attempts: BOSS_RUSH.attemptsPerDay }), enabled: 1 });   // Boss Rush: Friday 00:00 to Monday 00:00 UTC, every other week
    for (const d of MERCHANT_DOWS) rows.push({ id: `merchant:${utcDayNo(mon + d * DAY_MS)}`, type: 'wandering_merchant', start_ms: mon + d * DAY_MS + MERCHANT_FROM * HOUR, end_ms: mon + d * DAY_MS + (MERCHANT_FROM + MERCHANT_LEN) * HOUR, config: JSON.stringify({ slots: 4 }), enabled: 1 });
  }
  return rows;
}
export async function ensureSchedule(env: Env): Promise<void> {
  const t = now(env);
  await env.DB.batch(generated(t).map((r) => env.DB.prepare('INSERT OR IGNORE INTO events (id, type, start_ms, end_ms, config, enabled) VALUES (?, ?, ?, ?, ?, ?)').bind(r.id, r.type, r.start_ms, r.end_ms, r.config, r.enabled)));
}
export const rewardsLive = (env: Env): boolean => env.EVENT_REWARDS === '1';
/** Cinders and the Cinder Shop: a separate switch, and only ever on together with EVENT_REWARDS. */
export const shopLive = (env: Env): boolean => rewardsLive(env) && env.EVENT_SHOP_REWARDS === '1';
/** Featured Ultra banner pulls: their own switch (FEATURED_BANNER), and only ever on together with EVENT_REWARDS. While off the banner is listed but every pull is refused (banner_off). */
export const bannerLive = (env: Env): boolean => rewardsLive(env) && env.FEATURED_BANNER === '1';
/** Boss Rush rewards (milestones and placement mail): their own switch (BOSS_RUSH_REWARDS), and only ever on together with EVENT_REWARDS. While off the event is listed and playable but pays nothing. */
export const bossRushLive = (env: Env): boolean => rewardsLive(env) && env.BOSS_RUSH_REWARDS === '1';
/** A featured_banner instance's `live` is the banner switch, a boss_rush instance's the Boss Rush switch; every other event's `live` is EVENT_REWARDS. */
const toInstance = (r: Row, live: boolean, cinders: boolean, banner: boolean, rush: boolean): EventInstance => ({ id: r.id, type: r.type, start: r.start_ms, end: r.end_ms, config: JSON.parse(r.config) as Record<string, number>, live: r.type === 'featured_banner' ? banner : r.type === 'boss_rush' ? rush : live, cinders });
export const rowInstance = (env: Env, r: Row): EventInstance => toInstance(r, rewardsLive(env), shopLive(env), bannerLive(env), bossRushLive(env));
export type { Row as EventRow };

/** GET /v1/events: what is on right now (server time), what comes next, and whether event rewards are live. */
export async function getEvents(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  await ensureSchedule(env);
  const t = now(env), live = rewardsLive(env), cinders = shopLive(env), banner = bannerLive(env), rush = bossRushLive(env);
  const active = await env.DB.prepare('SELECT id, type, start_ms, end_ms, config, enabled FROM events WHERE enabled = 1 AND start_ms <= ? AND end_ms > ? ORDER BY start_ms DESC').bind(t, t).all<Row>();
  const next = await env.DB.prepare("SELECT id, type, start_ms, end_ms, config, enabled FROM events WHERE enabled = 1 AND start_ms > ? AND start_ms < ? AND type IN ('weekend_double', 'wandering_merchant', 'cinder_shop') ORDER BY start_ms LIMIT 6").bind(t, t + 7 * DAY_MS).all<Row>();
  const fb = await env.DB.prepare("SELECT id, type, start_ms, end_ms, config, enabled FROM events WHERE enabled = 1 AND start_ms > ? AND start_ms <= ? AND type = 'featured_banner' ORDER BY start_ms LIMIT 1").bind(t, t + FEATURED_WINDOW_DAYS * DAY_MS).all<Row>();   // the next featured hero, for its countdown
  const br = await env.DB.prepare("SELECT id, type, start_ms, end_ms, config, enabled FROM events WHERE enabled = 1 AND start_ms > ? AND start_ms <= ? AND type = 'boss_rush' ORDER BY start_ms LIMIT 1").bind(t, t + 14 * DAY_MS).all<Row>();   // the next Boss Rush weekend, for its countdown
  const inst = (r: Row) => toInstance(r, live, cinders, banner, rush);
  return json({ now: t, events: active.results.map(inst), upcoming: [...next.results, ...fb.results, ...br.results].map(inst), rewardsLive: live, shopLive: cinders, bannerLive: banner, bossRushLive: rush });
}

/** A claim's event must be exactly a row of the schedule, enabled, with the same window and config, and the server's own reward switch. */
export async function verifyEvent(env: Env, ev: unknown, at: number, wantType: EventType): Promise<string | null> {
  const e = ev as Partial<EventInstance> | null;
  if (!e || typeof e.id !== 'string') return 'event_mismatch';
  await ensureSchedule(env);
  const r = await env.DB.prepare('SELECT id, type, start_ms, end_ms, config, enabled FROM events WHERE id = ?').bind(e.id).first<Row>();
  if (!r || !r.enabled || r.type !== wantType) return 'event_mismatch';
  if (e.type !== r.type || e.start !== r.start_ms || e.end !== r.end_ms || !e.config || stable(e.config) !== stable(JSON.parse(r.config) as Record<string, number>)) return 'event_mismatch';
  if (r.type === 'featured_banner') { if (!bannerLive(env) || e.live !== true) return 'banner_off'; }   // FEATURED_BANNER switch (needs EVENT_REWARDS too)
  else if (r.type === 'boss_rush') { if (!bossRushLive(env) || e.live !== true) return 'rewards_off'; }   // BOSS_RUSH_REWARDS switch (needs EVENT_REWARDS too)
  else if (!rewardsLive(env) || e.live !== true) return 'rewards_off';
  const cinders = shopLive(env);                       // Cinders / Cinder Shop switch: the claim's flag must be exactly the server's
  if (e.cinders !== undefined && typeof e.cinders !== 'boolean') return 'event_mismatch';
  if ((e.cinders === true) !== cinders) return cinders ? 'event_mismatch' : 'rewards_off';
  if (at < r.start_ms || at >= r.end_ms) return 'event_closed';
  return null;
}
