// Pure helpers for the battle screen (no DOM) so they can be unit-tested.
import type { Role, Skill, StatusId, Target } from '../../../core/types';
import { effSpd } from '../../../engine/battle';
import type { Battle, BattleResult } from '../../../engine/types';

export type AttackStyle = 'melee' | 'ranged' | 'caster' | 'support';
const MELEE_WEAPONS = new Set(['sword', 'axe', 'dagger', 'spear', 'mace', 'hammer', 'club', 'claw', 'claws', 'blade']);
const RANGED_WEAPONS = new Set(['bow', 'crossbow', 'thrown', 'sling']);
const CASTER_WEAPONS = new Set(['staff', 'wand', 'orb', 'tome', 'lantern', 'rod', 'scepter']);

/** Pure classifier mapping a unit's weapon (heroes) or role (enemies) and action intent to its battle animation style. */
export function attackStyleFor(weapon: string | undefined, role: Role, isSupportAction: boolean): AttackStyle {
  if (isSupportAction) return 'support';
  const w = weapon?.toLowerCase();
  if (w && RANGED_WEAPONS.has(w)) return 'ranged';
  if (w && CASTER_WEAPONS.has(w)) return 'caster';
  if (w && MELEE_WEAPONS.has(w)) return 'melee';
  if (role === 'ranger') return 'ranged';
  if (role === 'mystic') return 'caster';
  if (role === 'support') return 'support';
  return 'melee';
}

export const SPEEDS = [1, 2, 3] as const;
export const nextSpeed = (s: number): number => SPEEDS[(SPEEDS.indexOf(s as 1 | 2 | 3) + 1) % SPEEDS.length] ?? 1;
/** UI speed times the admin multiplier (admin value <= 0 or NaN is treated as 1). */
export function effectiveSpeed(ui: number, adminMult: number): number {
  const a = Number.isFinite(adminMult) && adminMult > 0 ? adminMult : 1;
  return Math.min(20, Math.max(0.25, ui * a));
}

export function compactNum(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 10_000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

/** Predicted acting order (ids, repeats allowed) using the same turn-meter rules as the engine. */
export function predictQueue(b: Battle, count = 8): string[] {
  const units = [...b.players, ...b.enemies].filter((u) => u.alive).map((u) => ({ id: u.id, meter: u.meter, spd: effSpd(u) }));
  const out: string[] = [];
  for (let i = 0; i < count && units.length; i++) {
    let best = units[0], bt = Infinity;
    for (const u of units) {
      const t = u.meter >= 100 ? 0 : (100 - u.meter) / u.spd;
      if (t < bt - 1e-9) { best = u; bt = t; }
    }
    if (bt > 0) for (const u of units) u.meter += u.spd * bt;
    best.meter = 0;
    out.push(best.id);
  }
  return out;
}

export function describeTarget(t: Target): string {
  switch (t) {
    case 'enemy': return 'One enemy';
    case 'all_enemies': return 'All enemies';
    case 'lowest_hp_enemy': return 'Weakest enemy';
    case 'random_enemies': return 'Random enemies';
    case 'self': return 'Self';
    case 'ally': return 'One ally';
    case 'all_allies': return 'All allies';
    case 'lowest_hp_ally': return 'Weakest ally';
  }
}

export const isAllyTargetSkill = (s: Skill): boolean => s.target === 'ally';

export interface StatusUi { label: string; good: boolean; color: string; path: string }
// 16x16 glyph paths (stroke/fill drawn in `color`).
export const STATUS_UI: Record<StatusId, StatusUi> = {
  burn: { label: 'Burn', good: false, color: '#ff7a2e', path: 'M8 1C9 4 12 6 12 10A4 4 0 0 1 4 10C4 8 5 7 6 6C6 8 7 8 7 8C7 5 8 3 8 1Z' },
  poison: { label: 'Poison', good: false, color: '#8ee05a', path: 'M8 1C11 6 12 8 12 10A4 4 0 0 1 4 10C4 8 5 6 8 1ZM6 10A2 2 0 0 0 8 12' },
  bleed: { label: 'Bleed', good: false, color: '#ff4a5a', path: 'M8 1L12 8A4 4 0 1 1 4 8Z' },
  stun: { label: 'Stun', good: false, color: '#ffe066', path: 'M8 1L9.6 6H15L10.6 9.2L12.2 14.5L8 11.3L3.8 14.5L5.4 9.2L1 6H6.4Z' },
  freeze: { label: 'Freeze', good: false, color: '#9fe8ff', path: 'M8 1V15M2 4.5L14 11.5M2 11.5L14 4.5' },
  silence: { label: 'Silence', good: false, color: '#c9b8ff', path: 'M2 8A6 6 0 1 0 14 8A6 6 0 1 0 2 8ZM3.8 3.8L12.2 12.2' },
  weaken: { label: 'Weaken', good: false, color: '#ff9a8a', path: 'M8 14L3 8H6.5V2H9.5V8H13Z' },
  atk_up: { label: 'ATK Up', good: true, color: '#ffb347', path: 'M8 1L13 7H9.5V15H6.5V7H3Z' },
  def_up: { label: 'DEF Up', good: true, color: '#7fc8ff', path: 'M8 1L14 3V8C14 12 11 14 8 15C5 14 2 12 2 8V3Z' },
  spd_up: { label: 'SPD Up', good: true, color: '#9be0c8', path: 'M2 8L8 2L14 8M2 14L8 8L14 14' },
  spd_down: { label: 'SPD Down', good: false, color: '#8aa0c8', path: 'M2 2L8 8L14 2M2 8L8 14L14 8' },
  shield: { label: 'Shield', good: true, color: '#ffe49a', path: 'M8 1L14 3V8C14 12 11 14 8 15C5 14 2 12 2 8V3ZM8 5V11M5 8H11' },
  regen: { label: 'Regen', good: true, color: '#6fcf7f', path: 'M6 2H10V6H14V10H10V14H6V10H2V6H6Z' },
  taunt: { label: 'Taunt', good: true, color: '#ff8a3d', path: 'M7 2H9L8.6 10H7.4ZM8 12.2A1.3 1.3 0 1 0 8 14.8A1.3 1.3 0 1 0 8 12.2Z' },
  mark: { label: 'Mark', good: false, color: '#ff5f9a', path: 'M8 2A6 6 0 1 0 8 14A6 6 0 1 0 8 2ZM8 0V5M8 11V16M0 8H5M11 8H16' },
  invulnerable: { label: 'Invulnerable', good: true, color: '#fff1b8', path: 'M8 1L14 8L8 15L2 8Z' },
};

export function statusIconHTML(id: StatusId, turns?: number): string {
  const u = STATUS_UI[id];
  const filled = id === 'burn' || id === 'bleed' || id === 'weaken' || id === 'atk_up' || id === 'stun' || id === 'regen' || id === 'taunt' || id === 'invulnerable' || id === 'poison';
  return `<span class="efb-st ${u.good ? 'is-buff' : 'is-debuff'}" title="${u.label}${turns ? ` (${turns})` : ''}"><svg viewBox="0 0 16 16" width="13" height="13"><path d="${u.path}" fill="${filled ? u.color : 'none'}" stroke="${filled ? '#0b0710' : u.color}" stroke-width="${filled ? 1 : 1.8}" stroke-linejoin="round" stroke-linecap="round"/></svg>${turns ? `<i>${turns}</i>` : ''}</span>`;
}

export function starCriteria(r: Pick<BattleResult, 'deaths'>): string[] {
  return [
    `Victory`,
    r.deaths <= 1 ? `At most one hero fell` : `At most one hero fell (missed)`,
    r.deaths === 0 ? `No hero fell` : `No hero fell (missed)`,
  ];
}
