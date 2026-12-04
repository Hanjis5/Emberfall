// SHARED CONTRACT. Changes here need lead approval (affects every team).
import type { LinkedIdentity } from './identity';
import type { EconomyTxn } from './economy';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'ultra_rare';
export type Element = 'ember' | 'tide' | 'gale' | 'verdant' | 'umbra' | 'radiant';
export type Role = 'warden' | 'striker' | 'mystic' | 'ranger' | 'support';
export type FactionId = 'cinder_throne' | 'tidebound' | 'wildroot' | 'hollow_court' | 'dawn_order';

export interface Stats { hp: number; atk: number; def: number; spd: number; critRate: number; critDmg: number; res: number; acc: number; }

export type StatusId = 'burn' | 'poison' | 'bleed' | 'stun' | 'freeze' | 'silence' | 'weaken' | 'atk_up' | 'def_up' | 'spd_up' | 'spd_down' | 'shield' | 'regen' | 'taunt' | 'mark' | 'invulnerable';

export type Target = 'enemy' | 'all_enemies' | 'lowest_hp_enemy' | 'random_enemies' | 'self' | 'ally' | 'all_allies' | 'lowest_hp_ally';

// SCALE CONVENTION: chance, ignoreDef, pct, hpPct, meter.amount are PERCENT INTEGERS (70 = 70%). mult is a plain multiplier (1.5 = 150%).
// status.power: percent integer; for 'shield' it is % of the target's max HP, for dots/buffs a % of the source's atk or the stat.
export type Effect =
  | { kind: 'damage'; mult: number; scale?: 'atk' | 'hp' | 'def'; hits?: number; ignoreDef?: number }
  | { kind: 'heal'; mult: number; scale?: 'atk' | 'hp' }
  | { kind: 'status'; status: StatusId; turns: number; chance: number; power?: number }
  | { kind: 'cleanse' }
  | { kind: 'dispel' }
  | { kind: 'meter'; amount: number }          // turn meter push (+) / pull (-), percent
  | { kind: 'lifesteal'; pct: number }
  | { kind: 'revive'; hpPct: number };

export interface Skill {
  id: string; name: string; desc: string;
  cooldown: number;                 // 0 = basic attack
  target: Target;
  effects: Effect[];
  passive?: boolean;                // passive skills have no target/effects usage except via `passiveTrigger`
  passiveTrigger?: 'battle_start' | 'on_hit' | 'on_kill' | 'on_turn_start' | 'on_ally_death' | 'on_low_hp';
}

export interface HeroArt {            // parameters consumed by src/art procedural portrait generator
  seed: number; palette: [string, string, string]; // primary, secondary, accent (hex)
  silhouette: 'hood' | 'helm' | 'horns' | 'crown' | 'mask' | 'wild' | 'halo' | 'crest';
  eyes: 'glow' | 'slit' | 'round' | 'visor' | 'closed'; motif: string; weapon: 'sword' | 'staff' | 'bow' | 'axe' | 'dagger' | 'orb' | 'spear' | 'tome';
}

export interface HeroDef {
  id: string; name: string; title: string; faction: FactionId; element: Element; role: Role; rarity: Rarity;
  base: Stats; skills: Skill[];     // [0]=basic, [1]=skill, [2]=skill or ultimate, optional [3]=passive
  art: HeroArt; lore: string;
}

export interface HeroInstance { uid: string; defId: string; level: number; stars: number; xp: number; ascension: number; equipment: Partial<Record<GearSlot, string>>; acquiredAt: number; }

export type GearSlot = 'weapon' | 'helm' | 'chest' | 'boots' | 'ring' | 'amulet';
export interface GearItem { uid: string; slot: GearSlot; rarity: Rarity; level: number; set: string; main: { stat: keyof Stats; value: number }; subs: { stat: keyof Stats; value: number }[]; }

export interface Currencies { gold: number; diamonds: number; }
export type RewardItem =
  | { kind: 'gold'; amount: number } | { kind: 'diamonds'; amount: number }
  | { kind: 'energy'; amount: number } | { kind: 'hero_xp'; amount: number } | { kind: 'shards'; amount: number }
  | { kind: 'summon_scroll'; tier: 'standard' | 'premium'; amount: number }
  | { kind: 'gear'; slot: GearSlot; rarity: Rarity } | { kind: 'hero'; defId: string }
  /** Enhancement material from gear dungeons, Hard/Nightmare stages and the daily boss. */
  | { kind: 'dust'; amount: number }
  /** One piece of a given gear set in a random slot. */
  | { kind: 'gear_set'; set: string; rarity: Rarity };
export interface Reward { items: RewardItem[]; }

export interface EnemyDef { id: string; name: string; element: Element; role: Role; base: Stats; skills: Skill[]; boss?: boolean; art: HeroArt; drops?: Reward; }
export interface Stage { id: string; chapter: number; index: number; name: string; energy: number; waves: string[][]; /* EnemyDef ids per wave */ firstClear: Reward; repeat: Reward; recommendedPower: number; /** Enemy level multiplier source (default 1). Scales hp/atk/def like heroes do. */ enemyLevel?: number; story?: string[]; }
export interface Chapter { id: number; name: string; blurb: string; boss: string; stages: Stage[]; }
export interface Quest { id: string; kind: 'daily' | 'story' | 'achievement'; title: string; desc: string; goal: { metric: string; target: number }; reward: Reward; }

/** Inbox message. Rewards are free and are only applied through EconomyService.claimMail. */
export interface MailMsg { id: string; title: string; body: string; reward?: Reward; sentAt: number; expiresAt?: number; source?: 'file' | 'daily_login' | 'promo' | 'admin' | 'server' }
export interface MailState {
  inbox: MailMsg[];
  /** id -> time claimed (reward mail) or read (info mail). Kept after the message is pruned so it is never re-delivered. */
  done: Record<string, number>;
  /** Promo ids this account has redeemed (one use per account). */
  promoUsed: string[];
}

export interface PlayerSave {
  version: number; accountId: string; displayName: string; createdAt: number; lastSeen: number;
  currencies: Currencies; energy: { value: number; updatedAt: number };
  heroes: HeroInstance[]; gear: GearItem[]; squad: string[]; // hero uids, max 4
  progress: { clearedStages: Record<string, number>; chapterUnlocked: number };
  quests: { completed: string[]; claimed: string[]; counters: Record<string, number>; dailyResetAt: number };
  summon: { pityRare: number; pityUltra: number; totalSummons: number };
  purchases: { id: string; at: number; }[]; flags: { isAdmin: boolean; tutorialDone: boolean; ftue?: Ftue };
  /** Set when the save is linked to a cloud account: economy seeds derive from this id (the server-known cloud account id), never from a client-chosen one. */
  economyId?: string;
  /** v2: per-save transaction counter; seeds = txnSeed(accountId, kind, rngNonce). Only the EconomyService increments it. */
  rngNonce: number;
  /** v2: sign-in methods linked to this account (accountId never changes). */
  identities: LinkedIdentity[];
  /** v2: last 50 economy transactions (ring buffer) for support / server sync. */
  ledger: EconomyTxn[];
  /** Inbox (optional for older saves; read through getMail). */
  mail?: MailState;
}

/** First-time player experience progress. Absent on older saves = tutorial finished, everything unlocked. */
export type FtueStep = 'fight' | 'summon' | 'squad' | 'quest' | 'done';
export interface Ftue { step: FtueStep; squadDone?: boolean; skipped?: boolean; rareGiven?: boolean }
