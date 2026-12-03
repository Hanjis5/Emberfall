/**
 * Admin cheats. Pure `(session, save, ...args) -> save`; each calls requireAdmin(session) first.
 * Local-only caveat: see guard.ts. Real enforcement arrives with the server.
 */
import type { HeroDef, PlayerSave, RewardItem } from '../core/types';
import { systemClock, type Clock } from '../core/clock';
import type { Session } from '../services/auth';
import { buildBundledPack } from '../services/content';
import { createLocalEconomy, type LocalEconomyService } from '../services/economy';
import { createEmptySave } from '../services/save';
import { getDefaultStore, type KeyValueStore } from '../services/storage';
import { requireAdmin } from './guard';
import { addMail } from '../engine/mail';
import { rewardFromSimple, type SimpleReward } from '../services/mail';
import { ADMIN_PROMOS_KEY, hashCode, makePromoEntry, type PromoEntry } from '../services/promo';

// ---- clock + economy wiring ------------------------------------------------------
// Every state change below goes through the EconomyService (adminGrant / adminSetCurrencies / adminPatch), so cheats are
// logged as 'admin' txns in save.ledger. bindAdmin() lets the app inject its real clock/economy; defaults are local.
let adminClock: Clock = systemClock;
let boundEconomy: LocalEconomyService | null = null;
export function bindAdmin(o: { clock?: Clock; economy?: LocalEconomyService }): void {
  if (o.clock) adminClock = o.clock;
  if (o.economy) boundEconomy = o.economy;
}
const economy = (now?: number): LocalEconomyService =>
  now === undefined && boundEconomy ? boundEconomy : createLocalEconomy({ clock: now === undefined ? adminClock : { now: () => now }, content: buildBundledPack() });

// ---- audit log (in-memory) ----------------------------------------------------
export interface AdminLogEntry { at: number; admin: string; action: string; detail?: string; }
export const adminLog: AdminLogEntry[] = [];
export function logAdmin(session: Session, action: string, detail?: string): void {
  adminLog.push({ at: adminClock.now(), admin: session.username, action, detail });
  if (adminLog.length > 500) adminLog.shift();
}
export function clearAdminLog(session: Session): void { requireAdmin(session); adminLog.length = 0; }

// ---- toggles ------------------------------------------------------------------
export interface AdminState { godMode: boolean; speedMultiplier: number; infiniteEnergy: boolean; skipBattles: boolean; }
export const defaultAdminState = (): AdminState => ({ godMode: false, speedMultiplier: 1, infiniteEnergy: false, skipBattles: false });
export const ADMIN_STATE_KEY = 'admin:state';

export function setAdminToggles(session: Session, state: AdminState, patch: Partial<AdminState>): AdminState {
  requireAdmin(session);
  const next = { ...state, ...patch };
  next.speedMultiplier = Math.min(10, Math.max(0.25, Number(next.speedMultiplier) || 1));
  logAdmin(session, 'setAdminToggles', JSON.stringify(patch));
  return next;
}
export async function loadAdminState(session: Session, store: KeyValueStore = getDefaultStore()): Promise<AdminState> {
  requireAdmin(session);
  try {
    const raw = await store.get(ADMIN_STATE_KEY);
    return raw ? { ...defaultAdminState(), ...(JSON.parse(raw) as Partial<AdminState>) } : defaultAdminState();
  } catch { return defaultAdminState(); }
}
export async function saveAdminState(session: Session, state: AdminState, store: KeyValueStore = getDefaultStore()): Promise<void> {
  requireAdmin(session);
  await store.set(ADMIN_STATE_KEY, JSON.stringify(state));
}

// ---- helpers --------------------------------------------------------------------
const amt = (n: number): number => {
  if (!Number.isFinite(n)) throw new RangeError('Amount must be a finite number.');
  return Math.trunc(n);
};
const clamp0 = (n: number) => Math.max(0, n);
const patch = (save: PlayerSave, reason: string, fn: (s: PlayerSave) => PlayerSave, now?: number): PlayerSave => economy(now).adminPatch(save, reason, fn).save;

// ---- currencies -----------------------------------------------------------------
export function grantGold(session: Session, save: PlayerSave, amount: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantGold', String(amount));
  return economy().adminSetCurrencies(save, { gold: clamp0(save.currencies.gold + amt(amount)) }, 'grantGold').save;
}
export function grantDiamonds(session: Session, save: PlayerSave, amount: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantDiamonds', String(amount));
  return economy().adminSetCurrencies(save, { diamonds: clamp0(save.currencies.diamonds + amt(amount)) }, 'grantDiamonds').save;
}
export function setCurrencies(session: Session, save: PlayerSave, v: { gold?: number; diamonds?: number }): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setCurrencies', JSON.stringify(v));
  return economy().adminSetCurrencies(save, { gold: v.gold === undefined ? undefined : amt(v.gold), diamonds: v.diamonds === undefined ? undefined : amt(v.diamonds) }, 'setCurrencies').save;
}
export function setEnergy(session: Session, save: PlayerSave, value: number, now?: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setEnergy', String(value));
  const at = now ?? adminClock.now();
  return patch(save, 'setEnergy', (s) => ({ ...s, energy: { value: clamp0(amt(value)), updatedAt: at } }), now);
}

// ---- heroes ---------------------------------------------------------------------
export function grantHero(session: Session, save: PlayerSave, defId: string, now?: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantHero', defId);
  return economy(now).adminGrant(save, { items: [{ kind: 'hero', defId }] }, 'grantHero').save;
}
/** Grants every def the player does not already own. */
export function grantAllHeroes(session: Session, save: PlayerSave, defs: Pick<HeroDef, 'id'>[], now?: number): PlayerSave {
  requireAdmin(session);
  const owned = new Set(save.heroes.map((h) => h.defId));
  const items: RewardItem[] = defs.filter((d) => !owned.has(d.id)).map((d) => ({ kind: 'hero', defId: d.id }));
  logAdmin(session, 'grantAllHeroes', `${items.length} added`);
  return economy(now).adminGrant(save, { items }, 'grantAllHeroes').save;
}
function patchHero(save: PlayerSave, uid: string, p: Partial<PlayerSave['heroes'][number]>, reason: string): PlayerSave {
  if (!save.heroes.some((h) => h.uid === uid)) throw new RangeError(`No hero with uid ${uid}`);
  return patch(save, reason, (s) => ({ ...s, heroes: s.heroes.map((h) => (h.uid === uid ? { ...h, ...p } : h)) }));
}
export function setHeroLevel(session: Session, save: PlayerSave, uid: string, level: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setHeroLevel', `${uid}=${level}`);
  return patchHero(save, uid, { level: Math.min(100, Math.max(1, amt(level))) }, 'setHeroLevel');
}
export function setHeroStars(session: Session, save: PlayerSave, uid: string, stars: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setHeroStars', `${uid}=${stars}`);
  return patchHero(save, uid, { stars: Math.min(6, Math.max(1, amt(stars))) }, 'setHeroStars');
}

// ---- progress -------------------------------------------------------------------
export function unlockChapter(session: Session, save: PlayerSave, chapter: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'unlockChapter', String(chapter));
  return patch(save, 'unlockChapter', (s) => ({ ...s, progress: { ...s.progress, chapterUnlocked: Math.max(s.progress.chapterUnlocked, Math.max(1, amt(chapter))) } }));
}
export function clearStage(session: Session, save: PlayerSave, stageId: string, stars = 3): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'clearStage', stageId);
  return patch(save, 'clearStage', (s) => ({ ...s, progress: { ...s.progress, clearedStages: { ...s.progress.clearedStages, [stageId]: Math.max(1, amt(stars)) } } }));
}
export function clearAllStages(session: Session, save: PlayerSave, stageIds: string[], stars = 3): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'clearAllStages', `${stageIds.length} stages`);
  return patch(save, 'clearAllStages', (s) => {
    const cleared = { ...s.progress.clearedStages };
    for (const id of stageIds) cleared[id] = Math.max(1, amt(stars));
    return { ...s, progress: { ...s.progress, clearedStages: cleared } };
  });
}

// ---- items / quests / summon ----------------------------------------------------
export function grantScrolls(session: Session, save: PlayerSave, tier: 'standard' | 'premium', amount: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantScrolls', `${tier} ${amount}`);
  const n = amt(amount);
  if (n > 0) return economy().adminGrant(save, { items: [{ kind: 'summon_scroll', tier, amount: n }] }, 'grantScrolls').save;
  const key = tier === 'premium' ? 'item:summon_scroll_premium' : 'item:summon_scroll_standard';
  return patch(save, 'grantScrolls', (s) => ({ ...s, quests: { ...s.quests, counters: { ...s.quests.counters, [key]: clamp0((s.quests.counters[key] ?? 0) + n) } } }));
}
/**
 * Forces the daily rollover on next engine check (dailyResetAt=0) and strips given daily quest ids
 * from completed/claimed plus counters prefixed `daily:`.
 */
export function resetDailyQuests(session: Session, save: PlayerSave, dailyQuestIds: string[] = []): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'resetDailyQuests');
  const drop = new Set(dailyQuestIds);
  return patch(save, 'resetDailyQuests', (s) => {
    const counters: Record<string, number> = {};
    for (const [k, v] of Object.entries(s.quests.counters)) if (!k.startsWith('daily:')) counters[k] = v;
    return { ...s, quests: { completed: s.quests.completed.filter((q) => !drop.has(q)), claimed: s.quests.claimed.filter((q) => !drop.has(q)), counters, dailyResetAt: 0 } };
  });
}
export function completeQuest(session: Session, save: PlayerSave, questId: string): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'completeQuest', questId);
  if (save.quests.completed.includes(questId)) return save;
  return patch(save, 'completeQuest', (s) => ({ ...s, quests: { ...s.quests, completed: [...s.quests.completed, questId] } }));
}
export function setPity(session: Session, save: PlayerSave, pity: { rare?: number; ultra?: number }): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setPity', JSON.stringify(pity));
  return patch(save, 'setPity', (s) => ({ ...s, summon: { ...s.summon,
    pityRare: pity.rare === undefined ? s.summon.pityRare : clamp0(amt(pity.rare)),
    pityUltra: pity.ultra === undefined ? s.summon.pityUltra : clamp0(amt(pity.ultra)) } }));
}

/** Resets progress to a fresh save; keeps account id, display name, creation time and admin flag. */
export function wipeSave(session: Session, save: PlayerSave, now: number = adminClock.now()): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'wipeSave');
  const fresh = createEmptySave(save.accountId, save.displayName, save.createdAt);
  return patch(save, 'wipeSave', (s) => ({ ...fresh, lastSeen: now, flags: { ...fresh.flags, isAdmin: s.flags.isAdmin }, identities: s.identities }));
}

// ---- mail and promo codes ---------------------------------------------------------
/** Puts a test message in this account's inbox (logged as an 'admin' txn). */
export function sendTestMail(session: Session, save: PlayerSave, m: { title: string; body: string; reward?: SimpleReward; expiresInHours?: number }, now: number = adminClock.now()): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'sendTestMail', m.title);
  const reward = rewardFromSimple(m.reward);
  const msg = { id: `admin_${now}_${save.rngNonce}`, title: m.title || 'Test mail', body: m.body, sentAt: now, source: 'admin' as const,
    ...(reward ? { reward } : {}), ...(m.expiresInHours ? { expiresAt: now + m.expiresInHours * 3_600_000 } : {}) };
  return patch(save, 'sendTestMail', (s) => addMail(s, msg), now);
}
/** Creates a promo code in this device's debug list (stored hashed; the plain code is shown once and never saved). */
export async function createPromoCode(session: Session, o: { code: string; reward: SimpleReward; startsAt: string; endsAt: string; maxUses?: number; title?: string; body?: string }, store: KeyValueStore = getDefaultStore()): Promise<PromoEntry> {
  requireAdmin(session);
  if (!rewardFromSimple(o.reward)) throw new RangeError('Give the code a reward.');
  if (!Number.isFinite(Date.parse(o.startsAt)) || !Number.isFinite(Date.parse(o.endsAt))) throw new RangeError('Start and end must be valid dates.');
  const id = `admin_${(await hashCode(o.code)).slice(0, 10)}`;
  const entry = await makePromoEntry({ id, code: o.code, title: o.title || 'Promo reward', body: o.body || 'Thanks for playing!', reward: o.reward, startsAt: o.startsAt, endsAt: o.endsAt, maxUses: o.maxUses });
  const list = JSON.parse((await store.get(ADMIN_PROMOS_KEY)) ?? '[]') as PromoEntry[];
  await store.set(ADMIN_PROMOS_KEY, JSON.stringify([...list.filter((e) => e.id !== id), entry]));
  logAdmin(session, 'createPromoCode', id);
  return entry;
}
