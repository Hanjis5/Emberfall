import type { EnemyDef, Effect, Element, HeroDef, HeroInstance, Rarity, Skill, Stats } from '../src/core/types';
import type { SquadMember } from '../src/engine/types';

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const stats = (o: Partial<Stats> = {}): Stats => ({ hp: 1000, atk: 100, def: 50, spd: 100, critRate: 0, critDmg: 1.5, res: 0, acc: 0, ...o });
const art = { seed: 1, palette: ['#000', '#111', '#222'] as [string, string, string], silhouette: 'hood' as const, eyes: 'glow' as const, motif: 'x', weapon: 'sword' as const };
export const basic = (mult = 1): Skill => ({ id: 'basic', name: 'Hit', desc: '', cooldown: 0, target: 'enemy', effects: [{ kind: 'damage', mult }] });
export const skill = (id: string, cooldown: number, target: Skill['target'], effects: Effect[], extra: Partial<Skill> = {}): Skill =>
  ({ id, name: id, desc: '', cooldown, target, effects, ...extra });

export function hero(id: string, o: { element?: Element; rarity?: Rarity; s?: Partial<Stats>; skills?: Skill[] } = {}): HeroDef {
  return { id, name: id, title: '', faction: 'cinder_throne', element: o.element ?? 'umbra', role: 'striker', rarity: o.rarity ?? 'common',
    base: stats(o.s), skills: o.skills ?? [basic()], art, lore: '' };
}
export function enemy(id: string, o: { element?: Element; s?: Partial<Stats>; skills?: Skill[]; boss?: boolean } = {}): EnemyDef {
  return { id, name: id, element: o.element ?? 'umbra', role: 'striker', base: stats(o.s), skills: o.skills ?? [basic()], boss: o.boss, art };
}
export const inst = (uid: string, defId: string, level = 1, stars = 1): HeroInstance =>
  ({ uid, defId, level, stars, xp: 0, ascension: 0, equipment: {}, acquiredAt: 0 });
export const member = (def: HeroDef, level = 1, stars = 1): SquadMember => ({ def, inst: inst('u_' + def.id, def.id, level, stars) });
