// Pure + tiny DOM helpers shared by the shell and UI Engineer A's screens (login, hearth, heroes, settings, admin).
import type { Chapter, Element, FactionId, HeroDef, HeroInstance, PlayerSave, Quest, Rarity, Role, Stage, Stats } from '../core/types';
import type { Bond } from '../data/bonds';
import type { StatBonus } from '../engine/types';
import { addMetric, dailyReset, getCounter, isQuestComplete, startOfUtcDay } from '../engine/rewards';
import { computeStats, normStat, statsPower } from '../engine/stats';

// ---------- DOM ----------
export const esc = (s: string): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function button(label: string, cls: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = h('button', `ef-btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', () => onClick(b));
  return b;
}

// ---------- formatting ----------
export const fmtNum = (n: number): string => Math.floor(n).toLocaleString('en-US');
/** Compact number for tight spaces (top bar): 123,456 -> 123.4K, 1,234,567 -> 1.2M. Below 100,000 it is the full grouped number. */
export function fmtCompact(n: number): string {
  const v = Math.floor(n);
  const trunc = (x: number, d: number) => +(Math.floor(x * 10 ** d) / 10 ** d).toString();
  if (v < 100_000) return fmtNum(v);
  if (v < 1_000_000) return `${trunc(v / 1_000, 1)}K`;
  if (v < 1_000_000_000) return `${trunc(v / 1_000_000, 1)}M`;
  return `${trunc(v / 1_000_000_000, 1)}B`;
}
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}
export const titleCase = (s: string): string => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// ---------- starter squad ----------
const RARITY_RANK: Record<Rarity, number> = { common: 0, uncommon: 1, rare: 2, ultra_rare: 3 };
export const rarityRank = (r: Rarity): number => RARITY_RANK[r];

/** One hero per slot: warden, striker, mystic-or-ranger, support; commons/uncommons only; varied factions where possible. */
export function pickStarterSquad(pool: HeroDef[], rng: () => number): string[] {
  const eligible = pool.filter((d) => d.rarity === 'common' || d.rarity === 'uncommon');
  const slots: Role[][] = [['warden'], ['striker'], ['mystic', 'ranger'], ['support']];
  const out: HeroDef[] = [];
  for (const [si, roles] of slots.entries()) {
    // The striker slot is a guaranteed Rare so a new player has a strong hero from minute one.
    const from = si === 1 && pool.some((d) => d.rarity === 'rare' && d.role === 'striker') ? pool.filter((d) => d.rarity === 'rare') : eligible;
    let cands = from.filter((d) => roles.includes(d.role) && !out.includes(d));
    const fresh = cands.filter((d) => !out.some((o) => o.faction === d.faction));
    if (fresh.length) cands = fresh;
    if (!cands.length) continue;
    out.push(cands[Math.floor(rng() * cands.length) % cands.length]);
  }
  return out.map((d) => d.id);
}

// ---------- progression helpers ----------
export function nextUnclearedStage(save: PlayerSave, chapters: Chapter[]): Stage | null {
  for (const c of chapters) {
    if (c.id > save.progress.chapterUnlocked) break;
    for (const s of [...c.stages].sort((a, b) => a.index - b.index)) if (!(s.id in save.progress.clearedStages)) return s;
  }
  return null;
}
/** Fully cleared chapters (all stages cleared), 0..chapters.length. */
export function chaptersCleared(save: PlayerSave, chapters: Chapter[]): number {
  let n = 0;
  for (const c of chapters) { if (c.stages.length && c.stages.every((s) => s.id in save.progress.clearedStages)) n++; else break; }
  return n;
}
export const hearthLevel = (save: PlayerSave, chapters: Chapter[]): number => Math.min(6, chaptersCleared(save, chapters));

export function claimableCount(save: PlayerSave, quests: Quest[]): number {
  return quests.filter((q) => isQuestComplete(save, q) && !save.quests.claimed.includes(q.id)).length;
}

export const LAST_LOGIN_KEY = 'stat:last_login_day';
/** Daily reset plus a once-per-UTC-day login_days increment. Returns same object when nothing changed. */
export function applyDailyLogin(save: PlayerSave, now: number, dailyIds: string[]): PlayerSave {
  let s = dailyReset(save, now, dailyIds);
  const today = startOfUtcDay(now);
  if (getCounter(s, LAST_LOGIN_KEY) < today) {
    s = addMetric(s, 'login_days', 1);
    s = { ...s, quests: { ...s.quests, counters: { ...s.quests.counters, [LAST_LOGIN_KEY]: today } } };
  }
  return s;
}

// ---------- bonds ----------
export function activeBonds(bonds: Bond[], squadDefIds: string[]): Bond[] {
  return bonds.filter((b) => b.heroIds.every((id) => squadDefIds.includes(id)));
}
export function bondBonus(active: Bond[]): StatBonus {
  const out: StatBonus = {};
  for (const b of active) for (const [k, v] of Object.entries(b.bonus)) {
    const key = k as keyof StatBonus;
    out[key] = (out[key] ?? 0) + (v as number) / 100;
  }
  return out;
}

// ---------- heroes list filter / sort ----------
export interface HeroFilter { faction?: FactionId; element?: Element; role?: Role; rarity?: Rarity }
export type HeroSort = 'power' | 'level' | 'rarity';
export interface HeroRow { inst: HeroInstance; def: HeroDef; power: number }

export function heroRows(save: PlayerSave, getDef: (id: string) => HeroDef | undefined, bonusFor?: (inst: HeroInstance) => StatBonus | undefined): HeroRow[] {
  const rows: HeroRow[] = [];
  for (const inst of save.heroes) {
    const def = getDef(inst.defId);
    if (!def) continue;
    const gear = Object.values(inst.equipment).map((id) => save.gear.find((g) => g.uid === id)).filter((g): g is NonNullable<typeof g> => !!g);
    rows.push({ inst, def, power: statsPower(computeStats(def, inst, gear, bonusFor?.(inst))) });
  }
  return rows;
}
export function filterSortHeroes(rows: HeroRow[], f: HeroFilter, sort: HeroSort): HeroRow[] {
  const out = rows.filter((r) =>
    (!f.faction || r.def.faction === f.faction) && (!f.element || r.def.element === f.element) &&
    (!f.role || r.def.role === f.role) && (!f.rarity || r.def.rarity === f.rarity));
  const key = (r: HeroRow) => sort === 'power' ? r.power : sort === 'level' ? r.inst.level : rarityRank(r.def.rarity) * 1000 + r.inst.stars;
  return out.sort((a, b) => key(b) - key(a) || b.power - a.power || a.def.name.localeCompare(b.def.name));
}

/** Toggle a hero uid in the squad (max 4). Returns the same array when the squad is full and the uid is absent. */
export function toggleSquad(squad: string[], uid: string, max = 4): string[] {
  if (squad.includes(uid)) return squad.filter((u) => u !== uid);
  return squad.length >= max ? squad : [...squad, uid];
}

// ---------- UI settings (local) ----------
export interface UiSettings { music: number; sfx: number; reducedMotion: boolean }
export const UI_SETTINGS_KEY = 'emberfall:ui-settings';
export const defaultUiSettings = (): UiSettings => ({ music: 60, sfx: 80, reducedMotion: false });
export function loadUiSettings(): UiSettings {
  try {
    const raw = globalThis.localStorage?.getItem(UI_SETTINGS_KEY);
    const p = raw ? (JSON.parse(raw) as Partial<UiSettings> & { volume?: number }) : {};
    const clamp = (v: unknown, d: number): number => Math.min(100, Math.max(0, Number(v ?? d)));
    return { music: clamp(p.music ?? p.volume, 60), sfx: clamp(p.sfx ?? p.volume, 80), reducedMotion: !!p.reducedMotion };
  } catch { return defaultUiSettings(); }
}
export function saveUiSettings(s: UiSettings): void {
  try { globalThis.localStorage?.setItem(UI_SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('ef-reduce-motion', s.reducedMotion);
}

// ---------- auth form validation (mirrors services/auth rules for instant feedback) ----------
export function validateCredentials(username: string, password: string, confirm?: string): string | null {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return 'Username must be 3-20 letters, digits or underscores.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Password needs at least one letter and one digit.';
  if (password.toLowerCase() === username.toLowerCase()) return 'Password must differ from the username.';
  if (confirm !== undefined && confirm !== password) return 'Passwords do not match.';
  return null;
}

// ---------- stat display ----------
export const STAT_LABEL: Record<keyof Stats, string> = { hp: 'HP', atk: 'ATK', def: 'DEF', spd: 'SPD', critRate: 'Crit', critDmg: 'Crit DMG', res: 'RES', acc: 'ACC' };
const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
/** Display a computed Stats value (fractions -> %, critDmg multiplier -> %). */
export function fmtStat(stat: keyof Stats, v: number): string {
  if (stat === 'critRate' || stat === 'res' || stat === 'acc') return pct(v);
  if (stat === 'critDmg') return pct(v);
  return fmtNum(v);
}
/** Display a gear stat value (hp/atk/def < 1 are percents, crit/res/acc are additive fractions). */
export function fmtGearVal(stat: keyof Stats, v: number): string {
  if (stat === 'hp' || stat === 'atk' || stat === 'def') return v < 1 ? `+${pct(v)}` : `+${Math.round(v)}`;
  if (stat === 'spd') return `+${Math.round(v * 10) / 10}`;
  return `+${pct(normStat(stat, v))}`;
}
export const REASON_TEXT: Record<string, string> = {
  not_enough_gold: 'Not enough gold.', not_enough_hero_xp: 'Not enough hero XP.', not_enough_shards: 'Not enough shards.',
  level_cap: 'Already at the level cap.', max_stars: 'Already at maximum stars.', already_ascended: 'Already ascended.',
  level_too_low: 'Reach level 50 first.', no_such_hero: 'Hero not found.', no_such_gear: 'Gear not found.',
};
