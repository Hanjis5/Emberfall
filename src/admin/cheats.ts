/**
 * Admin cheats. Pure `(session, save, ...args) -> save`; each calls requireAdmin(session) first.
 * Local-only caveat: see guard.ts. Real enforcement arrives with the server.
 */
import type { HeroDef, HeroInstance, PlayerSave } from '../core/types';
import type { Session } from '../services/auth';
import { createEmptySave } from '../services/save';
import { getDefaultStore, type KeyValueStore } from '../services/storage';
import { SCROLL_PREMIUM_KEY, SCROLL_STANDARD_KEY } from '../services/store';
import { requireAdmin } from './guard';

// ---- audit log (in-memory) ----------------------------------------------------
export interface AdminLogEntry { at: number; admin: string; action: string; detail?: string; }
export const adminLog: AdminLogEntry[] = [];
export function logAdmin(session: Session, action: string, detail?: string): void {
  adminLog.push({ at: Date.now(), admin: session.username, action, detail });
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
let uidSeq = 0;

// ---- currencies -----------------------------------------------------------------
export function grantGold(session: Session, save: PlayerSave, amount: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantGold', String(amount));
  return { ...save, currencies: { ...save.currencies, gold: clamp0(save.currencies.gold + amt(amount)) } };
}
export function grantDiamonds(session: Session, save: PlayerSave, amount: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantDiamonds', String(amount));
  return { ...save, currencies: { ...save.currencies, diamonds: clamp0(save.currencies.diamonds + amt(amount)) } };
}
export function setCurrencies(session: Session, save: PlayerSave, v: { gold?: number; diamonds?: number }): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setCurrencies', JSON.stringify(v));
  return { ...save, currencies: {
    gold: v.gold === undefined ? save.currencies.gold : clamp0(amt(v.gold)),
    diamonds: v.diamonds === undefined ? save.currencies.diamonds : clamp0(amt(v.diamonds)),
  } };
}
export function setEnergy(session: Session, save: PlayerSave, value: number, now = Date.now()): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setEnergy', String(value));
  return { ...save, energy: { value: clamp0(amt(value)), updatedAt: now } };
}

// ---- heroes ---------------------------------------------------------------------
function newHero(defId: string, now: number): HeroInstance {
  return { uid: `adm_${now.toString(36)}_${(uidSeq++).toString(36)}`, defId, level: 1, stars: 1, xp: 0, ascension: 0, equipment: {}, acquiredAt: now };
}
export function grantHero(session: Session, save: PlayerSave, defId: string, now = Date.now()): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantHero', defId);
  return { ...save, heroes: [...save.heroes, newHero(defId, now)] };
}
/** Grants every def the player does not already own. */
export function grantAllHeroes(session: Session, save: PlayerSave, defs: Pick<HeroDef, 'id'>[], now = Date.now()): PlayerSave {
  requireAdmin(session);
  const owned = new Set(save.heroes.map((h) => h.defId));
  const add = defs.filter((d) => !owned.has(d.id)).map((d) => newHero(d.id, now));
  logAdmin(session, 'grantAllHeroes', `${add.length} added`);
  return { ...save, heroes: [...save.heroes, ...add] };
}
function patchHero(save: PlayerSave, uid: string, patch: Partial<HeroInstance>): PlayerSave {
  if (!save.heroes.some((h) => h.uid === uid)) throw new RangeError(`No hero with uid ${uid}`);
  return { ...save, heroes: save.heroes.map((h) => (h.uid === uid ? { ...h, ...patch } : h)) };
}
export function setHeroLevel(session: Session, save: PlayerSave, uid: string, level: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setHeroLevel', `${uid}=${level}`);
  return patchHero(save, uid, { level: Math.min(100, Math.max(1, amt(level))) });
}
export function setHeroStars(session: Session, save: PlayerSave, uid: string, stars: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setHeroStars', `${uid}=${stars}`);
  return patchHero(save, uid, { stars: Math.min(6, Math.max(1, amt(stars))) });
}

// ---- progress -------------------------------------------------------------------
export function unlockChapter(session: Session, save: PlayerSave, chapter: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'unlockChapter', String(chapter));
  return { ...save, progress: { ...save.progress, chapterUnlocked: Math.max(save.progress.chapterUnlocked, Math.max(1, amt(chapter))) } };
}
export function clearStage(session: Session, save: PlayerSave, stageId: string, stars = 3): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'clearStage', stageId);
  return { ...save, progress: { ...save.progress, clearedStages: { ...save.progress.clearedStages, [stageId]: Math.max(1, amt(stars)) } } };
}
export function clearAllStages(session: Session, save: PlayerSave, stageIds: string[], stars = 3): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'clearAllStages', `${stageIds.length} stages`);
  const cleared = { ...save.progress.clearedStages };
  for (const id of stageIds) cleared[id] = Math.max(1, amt(stars));
  return { ...save, progress: { ...save.progress, clearedStages: cleared } };
}

// ---- items / quests / summon ----------------------------------------------------
export function grantScrolls(session: Session, save: PlayerSave, tier: 'standard' | 'premium', amount: number): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'grantScrolls', `${tier} ${amount}`);
  const key = tier === 'premium' ? SCROLL_PREMIUM_KEY : SCROLL_STANDARD_KEY;
  const counters = { ...save.quests.counters, [key]: clamp0((save.quests.counters[key] ?? 0) + amt(amount)) };
  return { ...save, quests: { ...save.quests, counters } };
}
/**
 * Forces the daily rollover on next engine check (dailyResetAt=0) and strips given daily quest ids
 * from completed/claimed plus counters prefixed `daily:`.
 */
export function resetDailyQuests(session: Session, save: PlayerSave, dailyQuestIds: string[] = []): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'resetDailyQuests');
  const drop = new Set(dailyQuestIds);
  const counters: Record<string, number> = {};
  for (const [k, v] of Object.entries(save.quests.counters)) if (!k.startsWith('daily:')) counters[k] = v;
  return { ...save, quests: {
    completed: save.quests.completed.filter((q) => !drop.has(q)),
    claimed: save.quests.claimed.filter((q) => !drop.has(q)),
    counters, dailyResetAt: 0,
  } };
}
export function completeQuest(session: Session, save: PlayerSave, questId: string): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'completeQuest', questId);
  if (save.quests.completed.includes(questId)) return save;
  return { ...save, quests: { ...save.quests, completed: [...save.quests.completed, questId] } };
}
export function setPity(session: Session, save: PlayerSave, pity: { rare?: number; ultra?: number }): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'setPity', JSON.stringify(pity));
  return { ...save, summon: { ...save.summon,
    pityRare: pity.rare === undefined ? save.summon.pityRare : clamp0(amt(pity.rare)),
    pityUltra: pity.ultra === undefined ? save.summon.pityUltra : clamp0(amt(pity.ultra)) } };
}

/** Resets progress to a fresh save; keeps account id, display name, creation time and admin flag. */
export function wipeSave(session: Session, save: PlayerSave, now = Date.now()): PlayerSave {
  requireAdmin(session);
  logAdmin(session, 'wipeSave');
  const fresh = createEmptySave(save.accountId, save.displayName, save.createdAt);
  return { ...fresh, lastSeen: now, flags: { ...fresh.flags, isAdmin: save.flags.isAdmin } };
}
