// Engine-local types (core/types.ts is the shared contract and is not modified).
import type { Element, EnemyDef, GearItem, GearSlot, HeroDef, HeroInstance, Role, Skill, Stats, StatusId } from '../core/types';

/** Bonus bundle (e.g. Echo Bonds). hp/atk/def/spd = fractional percent (0.05 = +5%); critRate/critDmg/res/acc = additive fractions. */
export type StatBonus = Partial<Record<keyof Stats, number>>;

/** Anything with base stats and a level (heroes, enemies). */
export interface StatSource { base: Stats }
export interface LevelInfo { level: number; stars?: number; ascension?: number }

export interface SquadMember {
  def: HeroDef;
  inst: HeroInstance;
  gear?: GearItem[];
  bonds?: StatBonus;
}
export interface EnemySpec { def: EnemyDef; level?: number; stars?: number }

export interface BattleOptions {
  rng: () => number;
  /** true (default): player units are auto-controlled. false: manual, stepTurn pauses on player turns. */
  auto?: boolean;
  godMode?: boolean;            // player units cannot die (hp floors at 1)
  speedMultiplier?: number;     // UI hint only, never read by the engine
  maxTurns?: number;            // total unit-turns before stalemate defeat (default 400)
}

export interface StatusInstance {
  id: StatusId; turns: number; power: number;
  /** burn/bleed: damage per tick (precomputed from source atk). shield: remaining absorb. */
  amount: number; sourceId: string;
}

export interface BattleUnit {
  id: string; side: 'player' | 'enemy'; name: string; defId: string;
  element: Element; role: Role; boss: boolean;
  stats: Stats; hp: number; maxHp: number; meter: number;
  skills: Skill[]; cooldowns: number[]; statuses: StatusInstance[];
  alive: boolean; firedLowHp: boolean;
}

export type BattleEvent =
  | { type: 'battle_start'; playerIds: string[] }
  | { type: 'wave_start'; wave: number; totalWaves: number; enemyIds: string[] }
  | { type: 'turn_start'; unitId: string; turn: number }
  | { type: 'turn_skipped'; unitId: string; reason: 'stun' | 'freeze' }
  | { type: 'skill_used'; unitId: string; skillIndex: number; skillId: string; targetIds: string[]; passive: boolean }
  | { type: 'damage'; sourceId: string | null; targetId: string; amount: number; absorbed: number; crit: boolean;
      advantage: 'strong' | 'weak' | 'neutral'; hpAfter: number; blocked: boolean; dot?: StatusId }
  | { type: 'heal'; sourceId: string | null; targetId: string; amount: number; hpAfter: number }
  | { type: 'status_applied'; sourceId: string; targetId: string; status: StatusId; turns: number; power: number }
  | { type: 'status_resisted'; sourceId: string; targetId: string; status: StatusId }
  | { type: 'status_expired'; targetId: string; status: StatusId }
  | { type: 'status_removed'; targetId: string; status: StatusId; reason: 'cleanse' | 'dispel' | 'death' }
  | { type: 'meter'; targetId: string; amount: number; meterAfter: number }
  | { type: 'death'; unitId: string; killerId: string | null }
  | { type: 'revive'; unitId: string; hp: number }
  | { type: 'wave_clear'; wave: number }
  | { type: 'victory'; turns: number }
  | { type: 'defeat'; reason: 'wipe' | 'stalemate' };

export interface BattleResult {
  victory: boolean;
  reason?: 'wipe' | 'stalemate';
  turns: number;
  wavesCleared: number;
  totalWaves: number;
  survivors: string[];          // player unit ids (= hero inst uids)
  deaths: number;               // player deaths
  bossesDefeated: number;
}

export interface Battle {
  players: BattleUnit[];
  enemies: BattleUnit[];        // current wave only
  waves: EnemySpec[][];
  waveIndex: number;
  turn: number;                 // unit turns taken
  state: 'running' | 'victory' | 'defeat';
  defeatReason?: 'wipe' | 'stalemate';
  events: BattleEvent[];        // full log
  auto: boolean;
  godMode: boolean;
  speedMultiplier: number;
  maxTurns: number;
  rng: () => number;
  pendingId: string | null;     // player unit awaiting manual input
  currentId: string | null;
  bossesDefeated: number;
  playerDeaths: number;
  inPassive: boolean;
}

export interface LegalSkill { index: number; skill: Skill; targetIds: string[]; needsTarget: boolean }

export type Grant = { item: RewardItemLike; heroUid?: string; gear?: GearItem; duplicateShards?: number };
export type RewardItemLike = import('../core/types').RewardItem;
export type { GearSlot };
