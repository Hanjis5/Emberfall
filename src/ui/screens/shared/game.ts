// Pure game-side helpers for campaign / battle: squads, bonds, elite stages, unlock rules, sweeping.
import type { Chapter, EnemyDef, GearItem, HeroDef, PlayerSave, Reward, RewardItem, Stage } from '../../../core/types';
import type { BondDef as Bond, ContentPack } from '../../../core/content';
import { heroGear } from '../../../engine/rewards';
import { activeBondsFor, bondStatBonus } from '../../../engine/squad';
import { ELITE_IDS, bossStageOf, eliteStageFor, findAnyStage, isEliteId, modeStageOpen } from '../../../engine/modes';
import { computeStats, statsPower } from '../../../engine/stats';
import type { SquadMember, StatBonus } from '../../../engine/types';

// ---------------------------------------------------------------- bonds
export { activeBondsFor, bondStatBonus };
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
export { ELITE_IDS, bossStageOf };
export const isEliteStage = (s: Stage): boolean => isEliteId(s.id);
export const eliteStage = (chapterId: number, content: ContentPack): Stage | undefined => eliteStageFor(chapterId, content.chapters, content.enemies);
export const findStageById = (id: string, content: ContentPack): Stage | undefined => findAnyStage(id, content.chapters, content.enemies);

export function chapterUnlocked(save: PlayerSave, ch: number): boolean { return ch <= save.progress.chapterUnlocked; }
export const stageCleared = (save: PlayerSave, id: string): number => save.progress.clearedStages[id] ?? 0;

export function stageOpen(save: PlayerSave, stage: Stage, chs: Chapter[]): boolean {
  const mode = modeStageOpen(save, stage);
  if (mode !== null) return mode;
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
