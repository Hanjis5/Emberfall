// Pure game-side helpers for campaign / battle: squads, bonds, elite stages, unlock rules, sweeping.
import type { Chapter, EnemyDef, GearItem, HeroDef, PlayerSave, Reward, RewardItem, Stage } from '../../../core/types';
import type { BondDef as Bond, ContentPack } from '../../../core/content';
import { heroGear } from '../../../engine/rewards';
import { computeStats, statsPower } from '../../../engine/stats';
import type { SquadMember, StatBonus } from '../../../engine/types';

// ---------------------------------------------------------------- bonds
export function activeBondsFor(squadDefIds: string[], list: Bond[]): Bond[] {
  return list.filter((b) => b.heroIds.every((id) => squadDefIds.includes(id)));
}
/** Bond percents -> StatBonus (hp/atk/def/spd fractional, critRate/res additive fractions). */
export function bondStatBonus(active: Bond[]): StatBonus {
  const out: StatBonus = {};
  for (const b of active) for (const [k, v] of Object.entries(b.bonus)) {
    const key = k as keyof StatBonus;
    out[key] = (out[key] ?? 0) + (v as number) / 100;
  }
  return out;
}
export function bondLabel(b: Bond): string {
  const names: Record<string, string> = { hp: 'HP', atk: 'ATK', def: 'DEF', spd: 'SPD', critRate: 'Crit', res: 'RES' };
  return Object.entries(b.bonus).map(([k, v]) => `+${v}% ${names[k] ?? k}`).join(' ');
}

export const heroGetter = (c: ContentPack) => (id: string): HeroDef | undefined => c.heroes.find((h) => h.id === id);
export const enemyGetter = (c: ContentPack) => (id: string): EnemyDef | undefined => c.enemies.find((e) => e.id === id);

// ---------------------------------------------------------------- squad
export function squadDefs(save: PlayerSave, getDef: (id: string) => HeroDef | undefined): { inst: PlayerSave['heroes'][number]; def: HeroDef }[] {
  const out: { inst: PlayerSave['heroes'][number]; def: HeroDef }[] = [];
  for (const uid of save.squad.slice(0, 4)) {
    const inst = save.heroes.find((x) => x.uid === uid);
    const def = inst ? getDef(inst.defId) : undefined;
    if (inst && def) out.push({ inst, def });
  }
  return out;
}

export function buildSquad(save: PlayerSave, content: ContentPack): { members: SquadMember[]; bonds: Bond[] } {
  const base = squadDefs(save, heroGetter(content));
  const active = activeBondsFor(base.map((b) => b.def.id), content.bonds);
  const bonus = bondStatBonus(active);
  const members: SquadMember[] = base.map(({ inst, def }) => ({ def, inst, gear: gearOf(save, inst), bonds: bonus }));
  return { members, bonds: active };
}
const gearOf = (save: PlayerSave, inst: PlayerSave['heroes'][number]): GearItem[] => heroGear(save, inst);

export function squadPower(save: PlayerSave, content: ContentPack): number {
  const { members } = buildSquad(save, content);
  return members.reduce((a, m) => a + statsPower(computeStats(m.def, m.inst, m.gear ?? [], m.bonds)), 0);
}

export type PowerTone = 'ok' | 'warn' | 'bad';
export function powerTone(have: number, rec: number): PowerTone {
  if (have >= rec) return 'ok';
  return have >= rec * 0.8 ? 'warn' : 'bad';
}

// ---------------------------------------------------------------- stages
export const ELITE_IDS = ['cinderbeak_the_greedy', 'old_kelpjaw', 'mycelion_underfoot', 'gilded_understudy', 'the_dawnbell', 'pip_hollowbell'];
export const isEliteStage = (s: Stage): boolean => s.id.startsWith('elite_');
export const bossStageOf = (c: Chapter): Stage => c.stages.reduce((m, x) => (x.index > m.index ? x : m));

/** Optional elite fight unlocked after a chapter's boss stage is cleared. Drops come from the elite's own loot table. */
export function eliteStage(chapterId: number, content: ContentPack): Stage | undefined {
  const ch = content.chapters.find((c) => c.id === chapterId);
  const eid = ELITE_IDS[chapterId - 1];
  const elite = eid ? enemyGetter(content)(eid) : undefined;
  if (!ch || !elite) return undefined;
  const boss = bossStageOf(ch);
  const adds = (ch.stages.find((s) => s.index === 8) ?? boss).waves[0] ?? [];
  const items = elite.drops?.items ?? [{ kind: 'gold', amount: 3000 } as RewardItem];
  const gold = items.find((i) => i.kind === 'gold');
  const shards = items.find((i) => i.kind === 'shards');
  const repeat: Reward = { items: [
    { kind: 'gold', amount: Math.round(((gold && gold.kind === 'gold' ? gold.amount : 3000) * 0.4) / 10) * 10 },
    { kind: 'shards', amount: shards && shards.kind === 'shards' ? shards.amount : 10 },
    { kind: 'hero_xp', amount: 600 + chapterId * 200 },
  ] };
  return {
    id: `elite_${chapterId}`, chapter: chapterId, index: 11, name: `Elite: ${elite.name}`, energy: 12,
    waves: [[...adds], [elite.id]], firstClear: { items }, repeat,
    recommendedPower: Math.round((boss.recommendedPower * 1.2) / 10) * 10,
    story: [`${elite.name} waits beyond the road, strong enough to be a legend and bored enough to accept visitors.`],
  };
}
export function findStageById(id: string, content: ContentPack): Stage | undefined {
  for (const c of content.chapters) { const s = c.stages.find((x) => x.id === id); if (s) return s; }
  const m = /^elite_(\d+)$/.exec(id);
  return m ? eliteStage(Number(m[1]), content) : undefined;
}

export function chapterUnlocked(save: PlayerSave, ch: number): boolean { return ch <= save.progress.chapterUnlocked; }
export const stageCleared = (save: PlayerSave, id: string): number => save.progress.clearedStages[id] ?? 0;

export function stageOpen(save: PlayerSave, stage: Stage, chs: Chapter[]): boolean {
  if (!chapterUnlocked(save, stage.chapter)) return false;
  if (isEliteStage(stage)) {
    const ch = chs.find((c) => c.id === stage.chapter);
    return !!ch && stageCleared(save, bossStageOf(ch).id) > 0;
  }
  if (stage.index <= 1 || stage.chapter < save.progress.chapterUnlocked) return true;
  const prev = chs.find((c) => c.id === stage.chapter)?.stages.find((s) => s.index === stage.index - 1);
  return !prev || stageCleared(save, prev.id) > 0;
}

export function chapterProgress(save: PlayerSave, c: Chapter): { cleared: number; total: number; stars: number; maxStars: number } {
  let cleared = 0, stars = 0;
  for (const s of c.stages) { const v = stageCleared(save, s.id); if (v > 0) cleared++; stars += v; }
  return { cleared, total: c.stages.length, stars, maxStars: c.stages.length * 3 };
}

/** Number of chapters with their boss stage cleared (drives the Dusk Map lighting). */
export function chaptersLit(save: PlayerSave, chs: Chapter[]): number {
  let n = 0;
  for (const c of chs) { if (stageCleared(save, bossStageOf(c).id) > 0 || c.id < save.progress.chapterUnlocked) n++; else break; }
  return Math.min(n, chs.length);
}

// ---------------------------------------------------------------- reward merge + sweep
export function mergeItems(items: RewardItem[]): RewardItem[] {
  const out: RewardItem[] = [];
  for (const it of items) {
    const hit = out.find((o) => {
      if (o.kind !== it.kind) return false;
      if (o.kind === 'summon_scroll' && it.kind === 'summon_scroll') return o.tier === it.tier;
      if (o.kind === 'gear' || o.kind === 'hero') return false;
      return true;
    });
    if (hit && 'amount' in hit && 'amount' in it) out[out.indexOf(hit)] = { ...hit, amount: hit.amount + it.amount } as RewardItem;
    else out.push(it);
  }
  return out;
}

// ---------------------------------------------------------------- dialogue
export interface DialogueLine { speaker?: string; text: string }
/** 'Wick: "Hello."' -> {speaker:'Wick', text:'Hello.'}; plain lines are narration. */
export function parseLine(line: string): DialogueLine {
  const m = /^([A-Z][A-Za-z'.\- ]{1,30}?)(?: \([^)]*\))?:\s*(.+)$/.exec(line.trim());
  if (!m) return { text: line };
  return { speaker: m[1], text: m[2].replace(/^"(.*)"$/s, '$1') };
}
