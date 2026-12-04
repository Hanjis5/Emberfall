// Week-2+ content, all pure: Hard/Nightmare stage variants, gear dungeons and the daily boss trial.
// Variant and dungeon stages are synthesised Stage objects (ids contain ':'), so the normal start/complete/sweep paths work on them.
import type { Chapter, EnemyDef, GearSlot, PlayerSave, Rarity, Reward, RewardItem, Stage } from '../core/types';
import { createBattle, runToEnd } from './battle';
import { addCounter, addMetric, applyReward, dailyReset, getCounter, ITEM, spendEnergy, energyCap, regenEnergy, DAY_MS, type ApplyOpts } from './rewards';
import { stageEnemyPower } from './stage';
import { enemyLevelFor, recommendedPowerFor } from '../data/story/curve';
import type { SquadMember } from './types';

export type Difficulty = 'normal' | 'hard' | 'nightmare';
export type Variant = Exclude<Difficulty, 'normal'>;
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { normal: 'Normal', hard: 'Hard', nightmare: 'Nightmare' };
const SUFFIX: Record<Variant, string> = { hard: 'h', nightmare: 'n' };

// ---------------------------------------------------------------- Hard / Nightmare
const VARIANT = {
  hard: { energy: 1.5, shift: 14, gold: 1.5, xp: 1.5, shards: [3, 8], dust: [4, 10], gems: [2, 6], repeatShards: [2, 4], repeatDust: [3, 6], gearRarity: ['rare', 'rare'] as Rarity[] },
  nightmare: { energy: 2, shift: 28, gold: 2, xp: 2, shards: [6, 15], dust: [8, 20], gems: [3, 10], repeatShards: [4, 8], repeatDust: [6, 12], gearRarity: ['rare', 'ultra_rare'] as Rarity[] },
} as const;
const GEAR_SLOTS_ORDER: GearSlot[] = ['weapon', 'helm', 'chest', 'boots', 'ring', 'amulet'];

export const variantId = (baseId: string, d: Variant): string => `${baseId}:${SUFFIX[d]}`;
export function parseStageId(id: string): { baseId: string; difficulty: Difficulty } {
  const m = /^(c\d+s\d+):([hn])$/.exec(id);
  return m ? { baseId: m[1]!, difficulty: m[2] === 'h' ? 'hard' : 'nightmare' } : { baseId: id, difficulty: 'normal' };
}
const scale = (r: Reward, k: Partial<Record<RewardItem['kind'], number>>): RewardItem[] =>
  r.items.filter(i => i.kind === 'gold' || i.kind === 'hero_xp').map(i => ('amount' in i && k[i.kind] ? { ...i, amount: Math.round((i.amount * k[i.kind]!) / 10) * 10 } as RewardItem : i));

export function variantStage(base: Stage, d: Variant): Stage {
  const v = VARIANT[d], boss = base.index === 10, bi = boss ? 1 : 0;
  // Hard plays like the normal stage 14 places further on, Nightmare 28 further, so every mode shares one difficulty curve.
  const nEq = (base.chapter - 1) * 10 + base.index - 1 + v.shift;
  const firstClear: RewardItem[] = [
    ...scale(base.firstClear, { gold: v.gold, hero_xp: v.xp }),
    { kind: 'shards', amount: v.shards[bi]! }, { kind: 'dust', amount: v.dust[bi]! }, { kind: 'diamonds', amount: v.gems[bi]! },
  ];
  if (boss) firstClear.push({ kind: 'summon_scroll', tier: d === 'nightmare' ? 'premium' : 'standard', amount: 1 });
  const repeat: RewardItem[] = [
    ...scale(base.repeat, { gold: v.gold, hero_xp: v.xp }),
    { kind: 'shards', amount: v.repeatShards[bi]! }, { kind: 'dust', amount: v.repeatDust[bi]! },
  ];
  if (base.index === 5 || boss) repeat.push({ kind: 'gear', slot: GEAR_SLOTS_ORDER[(base.chapter + base.index) % 6]!, rarity: v.gearRarity[bi]! });
  return {
    ...base, id: variantId(base.id, d), name: `${base.name} (${DIFFICULTY_LABEL[d]})`, energy: Math.round(base.energy * v.energy),
    enemyLevel: enemyLevelFor(nEq), recommendedPower: recommendedPowerFor(nEq, boss),
    firstClear: { items: firstClear }, repeat: { items: repeat }, story: undefined,
  };
}
/** Hard needs the normal stage cleared; Nightmare needs Hard cleared. */
export function variantUnlocked(save: PlayerSave, baseId: string, d: Variant): boolean {
  const cleared = (id: string) => (save.progress.clearedStages[id] ?? 0) > 0;
  return d === 'hard' ? cleared(baseId) : cleared(variantId(baseId, 'hard'));
}

// ---------------------------------------------------------------- Trials unlock (gear dungeons + daily boss)
/** Opens when Chapter 2's boss is down (chapter 3 unlocked). */
export const TRIALS_UNLOCK_CHAPTER = 3;
export const trialsUnlocked = (save: PlayerSave): boolean => save.progress.chapterUnlocked >= TRIALS_UNLOCK_CHAPTER;

// ---------------------------------------------------------------- Gear dungeons
export interface GearDungeon { set: string; name: string; blurb: string; enemies: string[]; guardian: string }
export const GEAR_DUNGEONS: GearDungeon[] = [
  { set: 'ember_forged', name: 'The Cinder Forge', blurb: 'Hot work, honest drops. Ember Forged gear: +ATK.', enemies: ['soot_hound', 'ash_crow', 'cinder_husk', 'ashen_titan'], guardian: 'cinderbeak_the_greedy' },
  { set: 'tidal_veil', name: 'The Drowned Armory', blurb: 'Salt-crusted racks of tide-worn plate. Tidal Veil gear: +HP.', enemies: ['coral_knight', 'brinebound_sailor', 'gull_harrier', 'tidepool_mimic'], guardian: 'old_kelpjaw' },
  { set: 'wild_thorn', name: 'Thornwake Hollow', blurb: 'Armour that grew rather than was made. Wild Thorn gear: +DEF.', enemies: ['thistle_archer', 'bramble_stalker', 'antler_wraith', 'fungal_witch'], guardian: 'mycelion_underfoot' },
  { set: 'hollow_mask', name: 'The Masquerade Wardrobe', blurb: 'Every hook holds a borrowed face. Hollow Mask gear: +Crit rate.', enemies: ['masked_duelist', 'cutpurse_shade', 'whisper_courtier', 'clockwork_cherub'], guardian: 'gilded_understudy' },
  { set: 'dawn_vow', name: 'The Gilded Reliquary', blurb: 'Vows polished until they shine. Dawn Vow gear: +RES.', enemies: ['sunwarden_lancer', 'candle_choir', 'ember_scribe', 'mirror_penitent'], guardian: 'the_dawnbell' },
];
export const DUNGEON_TIERS = 5;
const DG = {
  energy: [12, 14, 16, 18, 20], equiv: [14, 20, 27, 34, 41],
  gold: [2000, 3500, 5000, 7000, 9500], dust: [8, 12, 16, 22, 30], gems: [3, 3, 3, 5, 10],
  rarity: ['uncommon', 'rare', 'rare', 'rare', 'ultra_rare'] as Rarity[], xp: [600, 800, 1000, 1300, 1700],
};
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
export const dungeonId = (set: string, tier: number): string => `dg:${set}:${tier}`;
export function parseDungeonId(id: string): { set: string; tier: number } | null {
  const m = /^dg:([a-z_]+):([1-5])$/.exec(id);
  return m && GEAR_DUNGEONS.some(d => d.set === m[1]) ? { set: m[1]!, tier: Number(m[2]) } : null;
}
export function dungeonStage(set: string, tier: number): Stage | undefined {
  const d = GEAR_DUNGEONS.find(x => x.set === set);
  if (!d || tier < 1 || tier > DUNGEON_TIERS) return undefined;
  const [a, b, c, e] = d.enemies as [string, string, string, string], t = tier - 1;
  const waves = [[[a, b], [a, c]], [[a, b, c], [b, c]], [[a, b], [b, c, e], [a, c]], [[a, b, c], [b, c, e], [a, b, e]], [[a, b, c], [b, c, e], [d.guardian]]][t]!;
  const drop: RewardItem[] = [{ kind: 'gold', amount: DG.gold[t]! }, { kind: 'hero_xp', amount: DG.xp[t]! }, { kind: 'dust', amount: DG.dust[t]! }, { kind: 'gear_set', set, rarity: DG.rarity[t]! }];
  return {
    id: dungeonId(set, tier), chapter: 1, index: 20 + tier, name: `${d.name} ${ROMAN[t]}`, energy: DG.energy[t]!, waves,
    firstClear: { items: [...drop, { kind: 'diamonds', amount: DG.gems[t]! }, ...(tier === DUNGEON_TIERS ? [{ kind: 'summon_scroll', tier: 'premium', amount: 1 } as RewardItem] : [])] },
    repeat: { items: drop }, recommendedPower: recommendedPowerFor(DG.equiv[t]!, false), enemyLevel: enemyLevelFor(DG.equiv[t]!),
    story: [d.blurb],
  };
}
export const allDungeonStages = (): Stage[] => GEAR_DUNGEONS.flatMap(d => Array.from({ length: DUNGEON_TIERS }, (_, i) => dungeonStage(d.set, i + 1)!));
export function dungeonUnlocked(save: PlayerSave, set: string, tier: number): boolean {
  return trialsUnlocked(save) && (tier <= 1 || (save.progress.clearedStages[dungeonId(set, tier - 1)] ?? 0) > 0);
}

// ---------------------------------------------------------------- Elite challenge (one optional fight per chapter, unlocked by the chapter boss)
export const ELITE_IDS = ['cinderbeak_the_greedy', 'old_kelpjaw', 'mycelion_underfoot', 'gilded_understudy', 'the_dawnbell', 'pip_hollowbell'];
export const eliteStageId = (chapterId: number): string => `elite_${chapterId}`;
export const isEliteId = (id: string): boolean => id.startsWith('elite_');
export const bossStageOf = (c: { stages: Stage[] }): Stage => c.stages.reduce((m, x) => (x.index > m.index ? x : m));
/** Drops come from the elite's own loot table; repeats pay gold, shards and XP. */
export function eliteStageFor(chapterId: number, chapters: Chapter[], enemies: EnemyDef[]): Stage | undefined {
  const ch = chapters.find((c) => c.id === chapterId);
  const eid = ELITE_IDS[chapterId - 1];
  const elite = eid ? enemies.find((e) => e.id === eid) : undefined;
  if (!ch || !elite) return undefined;
  const boss = bossStageOf(ch);
  const adds = (ch.stages.find((s) => s.index === 8) ?? boss).waves[0] ?? [];
  const items = elite.drops?.items ?? [{ kind: 'gold', amount: 3000 } as RewardItem];
  const gold = items.find((i) => i.kind === 'gold');
  const shards = items.find((i) => i.kind === 'shards');
  const repeat: Reward = { items: [
    { kind: 'gold', amount: Math.round(((gold && gold.kind === 'gold' ? gold.amount : 3000) * 0.25) / 10) * 10 },
    { kind: 'shards', amount: shards && shards.kind === 'shards' ? shards.amount : 10 },
    { kind: 'hero_xp', amount: 600 + chapterId * 200 },
  ] };
  return {
    id: eliteStageId(chapterId), chapter: chapterId, index: 11, name: `Elite: ${elite.name}`, energy: 12,
    waves: [[...adds], [elite.id]], firstClear: { items }, repeat,
    recommendedPower: Math.round((boss.recommendedPower * 1.3) / 10) * 10,
    story: [`${elite.name} waits beyond the road, strong enough to be a legend and bored enough to accept visitors.`],
  };
}

// ---------------------------------------------------------------- Daily boss trial
export const BOSS_STAT_REF = 'grandmother_bramblethorn';
export const BOSS_ROTATION = ['old_marrow', 'brackish_veil', 'grandmother_bramblethorn', 'duchess_absent_faces', 'high_luminant_aurelian', 'hollow_regent', 'pip_hollowbell'];
export const BOSS_TRIAL = { hpMult: 400, atkMult: 0.5, level: 24, maxTurns: 100, freeAttempts: 1, maxAttempts: 3, extraAttemptEnergy: 25 };
export interface BossTier { name: string; damage: number; reward: RewardItem[] }
/** Rewards are paid as the difference to the best tier already paid today, so a better second attempt pays only the extra. */
export const BOSS_TIERS: BossTier[] = [
  { name: 'Bronze', damage: 2_000, reward: [{ kind: 'gold', amount: 4000 }, { kind: 'dust', amount: 6 }] },
  { name: 'Silver', damage: 5_000, reward: [{ kind: 'gold', amount: 6000 }, { kind: 'dust', amount: 8 }, { kind: 'shards', amount: 6 }] },
  { name: 'Gold', damage: 11_000, reward: [{ kind: 'gold', amount: 8000 }, { kind: 'dust', amount: 12 }, { kind: 'shards', amount: 8 }, { kind: 'diamonds', amount: 3 }] },
  { name: 'Platinum', damage: 20_000, reward: [{ kind: 'dust', amount: 16 }, { kind: 'shards', amount: 10 }, { kind: 'diamonds', amount: 5 }, { kind: 'summon_scroll', tier: 'standard', amount: 1 }] },
  { name: 'Mythic', damage: 32_000, reward: [{ kind: 'dust', amount: 24 }, { kind: 'shards', amount: 14 }, { kind: 'diamonds', amount: 7 }, { kind: 'gear', slot: 'ring', rarity: 'rare' }] },
];
export const bossOfDay = (now: number): string => BOSS_ROTATION[Math.floor(now / DAY_MS) % BOSS_ROTATION.length]!;
export const bossTierFor = (damage: number): number => BOSS_TIERS.filter(t => damage >= t.damage).length; // 0 = none
export const BOSS_ATTEMPTS_KEY = 'daily:boss_attempts', BOSS_PAID_KEY = 'daily:boss_tier', BOSS_SETTLED_KEY = 'daily:boss_settled';
/** Largest damage a single attempt can report; anything above is clamped when settling. */
export const BOSS_DAMAGE_CAP = 200_000;
export const bossStageId = (bossId: string): string => `boss:${bossId}`;
export const parseBossId = (id: string): string | null => { const m = /^boss:(.+)$/.exec(id); return m && BOSS_ROTATION.includes(m[1]!) ? m[1]! : null; };
/** The boss keeps its skills, element and look but fights on a common stat profile (`ref`), so tiers mean the same thing every day of the week. */
export const bossTrialDef = (boss: EnemyDef, ref: EnemyDef): EnemyDef => ({ ...boss, base: { ...ref.base, hp: ref.base.hp * BOSS_TRIAL.hpMult, atk: ref.base.atk * BOSS_TRIAL.atkMult } });
/** Total damage dealt to the boss so far, from the battle event log. */
export const bossDamage = (events: { type: string; targetId?: string; amount?: number }[]): number => events.reduce((tot, e) => (e.type === 'damage' && e.targetId?.startsWith('w') ? tot + (e.amount ?? 0) : tot), 0);
export function bossStage(bossId: string, bossName: string): Stage {
  const ch = Math.min(6, BOSS_ROTATION.indexOf(bossId) + 1 || 1);
  return { id: bossStageId(bossId), chapter: ch, index: 30, name: `Boss Trial: ${bossName}`, energy: 0, waves: [[bossId]], firstClear: { items: [] }, repeat: { items: [] },
    recommendedPower: 0, enemyLevel: BOSS_TRIAL.level, story: [] };
}
export const bossAttemptsLeft = (save: PlayerSave): number => Math.max(0, BOSS_TRIAL.maxAttempts - getCounter(save, BOSS_ATTEMPTS_KEY));
export const bossAttemptCost = (save: PlayerSave): number => (getCounter(save, BOSS_ATTEMPTS_KEY) < BOSS_TRIAL.freeAttempts ? 0 : BOSS_TRIAL.extraAttemptEnergy);

/** Auto-resolves one attempt and returns the total damage dealt to the boss (deterministic for a given squad + seed). */
export function runBossTrial(squad: SquadMember[], boss: EnemyDef, ref: EnemyDef, rng: () => number): number {
  const def = bossTrialDef(boss, ref);
  const b = createBattle(squad, [[{ def, level: BOSS_TRIAL.level }]], { rng, auto: true, maxTurns: BOSS_TRIAL.maxTurns });
  runToEnd(b);
  return bossDamage(b.events);
}

export type TrialFail = { ok: false; reason: string; save: PlayerSave };
/** Spends the attempt (energy after the free one) before the fight; call settleBossTrial with the damage afterwards. */
export function startBossTrial(save: PlayerSave, now: number): { ok: true; save: PlayerSave } | TrialFail {
  if (!trialsUnlocked(save)) return { ok: false, reason: 'trials_locked', save };
  const s0 = dailyReset(save, now);
  if (bossAttemptsLeft(s0) <= 0) return { ok: false, reason: 'no_attempts', save };
  const cost = bossAttemptCost(s0);
  let s = s0;
  if (cost > 0) {
    const r = spendEnergy(s.energy, cost, now, energyCap(s));
    if (!r.ok) return { ok: false, reason: 'not_enough_energy', save: { ...s, energy: r.energy } };
    s = addMetric({ ...s, energy: r.energy }, 'energy_spent', cost);
  } else s = { ...s, energy: regenEnergy(s.energy, now, energyCap(s)) };
  return { ok: true, save: addCounter(s, BOSS_ATTEMPTS_KEY, 1) };
}
export function settleBossTrial(save: PlayerSave, damage: number, rng: () => number, opts: ApplyOpts = {}): { save: PlayerSave; tier: number; paidTiers: number[]; grants: ReturnType<typeof applyReward>['grants'] } {
  const tier = bossTierFor(damage), paid = getCounter(save, BOSS_PAID_KEY);
  const paidTiers: number[] = [];
  const items: RewardItem[] = [];
  for (let t = paid; t < tier; t++) { items.push(...BOSS_TIERS[t]!.reward); paidTiers.push(t + 1); }
  let s = save;
  let grants: ReturnType<typeof applyReward>['grants'] = [];
  if (items.length) { const r = applyReward(s, { items }, rng, opts); s = r.save; grants = r.grants; s = addCounter(s, BOSS_PAID_KEY, tier - paid); }
  return { save: addCounter(addMetric(s, 'boss_trials', 1), BOSS_SETTLED_KEY, 1), tier, paidTiers, grants };
}

/** Helper for tests/sim: recommended power sanity from enemy stats. */
export { stageEnemyPower };

/** Resolves any synthesised or chapter stage id (normal, Hard/Nightmare variant, gear dungeon, boss trial; elite when `enemies` is given). */
export function findAnyStage(id: string, chapters: Chapter[], enemies?: EnemyDef[]): Stage | undefined {
  const em = /^elite_(\d+)$/.exec(id);
  if (em) return enemies ? eliteStageFor(Number(em[1]), chapters, enemies) : undefined;
  const bs = parseBossId(id);
  if (bs) return bossStage(bs, bs.split('_').map(w => w[0]!.toUpperCase() + w.slice(1)).join(' '));
  const dg = parseDungeonId(id);
  if (dg) return dungeonStage(dg.set, dg.tier);
  const { baseId, difficulty } = parseStageId(id);
  const base = chapters.flatMap(c => c.stages).find(s => s.id === baseId);
  if (!base) return undefined;
  return difficulty === 'normal' ? base : variantStage(base, difficulty);
}
/** Whether the player may start this stage (variants and dungeons have their own unlock rules). */
export function modeStageOpen(save: PlayerSave, stage: Stage): boolean | null {
  if (parseBossId(stage.id)) return trialsUnlocked(save);
  const dg = parseDungeonId(stage.id);
  if (dg) return dungeonUnlocked(save, dg.set, dg.tier);
  const { baseId, difficulty } = parseStageId(stage.id);
  if (difficulty === 'normal') return null;
  return stage.chapter <= save.progress.chapterUnlocked && variantUnlocked(save, baseId, difficulty);
}
