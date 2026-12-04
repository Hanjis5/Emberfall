// ECONOMY CONTRACT. Gold, diamonds, shards, scrolls, loot and quest rewards change ONLY through an EconomyService.
// Local implementation runs in-app; the same interface later calls the Worker, which re-runs the pure engine with `txn.seed` and compares `txn.result`.
import type { EventInstance } from '../engine/events';
import type { GearSlot, MailMsg, PlayerSave, Reward, Stage, Quest } from './types';

export type TxnKind = 'stage_clear' | 'quest_claim' | 'summon' | 'purchase' | 'shop_convert' | 'daily_chest' | 'level_up' | 'star_up' | 'ascend' | 'equip' | 'energy' | 'energy_refill' | 'energy_free' | 'mail_claim' | 'promo_redeem' | 'admin' | 'starter' | 'sweep' | 'gear_enhance' | 'gear_salvage' | 'boss_trial' | 'boss_start' | 'boss_settle' | 'shop_visit' | 'ftue_skip' | 'calendar_claim' | 'wheel_collect' | 'wheel_spin' | 'merchant_buy' | 'lantern_claim' | 'cinder_buy' | 'featured_summon' | 'bossrush_claim';
export interface EconomyTxn {
  id: string;            // `${accountId}:${nonce}`
  kind: TxnKind; at: number; nonce: number; seed: number;
  input: unknown;        // everything the server needs to replay
  deltas: { gold: number; diamonds: number };
  result: unknown;       // summary for verification (items granted, heroes pulled, ...)
}
export interface TxnResult { save: PlayerSave; txn: EconomyTxn }

/** One player decision in a battle, keyed by how many battle events existed when it happened, so a server can replay it exactly. */
export type BattleOp = { n: number; a?: 0 | 1; s?: number; t?: string };   // a: auto off/on; s,t: manual skill index and target id
export interface BattleClaim {   // what the client reports; the server replays createBattle(squad from its own state, waves, seed) with `ops`
  stageId: string; seed: number; squad: string[]; auto: boolean; won: boolean; turns: number; stars: number;
  ops?: BattleOp[];
}
/** Evidence for a boss fight: the server replays it from its own state and requires the same damage. */
export interface BossProof { seed: number; squad: string[]; ops: BattleOp[]; upTo: number }
export interface EconomyService {
  /** `weekend` is the active weekend-double event instance, when there is one: story stages then also pay their gold and Gear Dust again. */
  completeStage(save: PlayerSave, stage: Stage, claim: BattleClaim, weekend?: EventInstance): TxnResult;
  sweepStage(save: PlayerSave, stage: Stage, times: number): TxnResult;
  claimQuest(save: PlayerSave, quest: Quest): TxnResult;
  summon(save: PlayerSave, tier: 'standard' | 'premium', count: 1 | 10, payWith: 'scroll' | 'currency'): TxnResult;
  convertDiamondsToGold(save: PlayerSave, packId: string): TxnResult;
  claimDailyChest(save: PlayerSave): TxnResult;
  /** Called only after a ReceiptVerifier approves. */
  grantPurchase(save: PlayerSave, sku: string, receipt: VerifiedReceipt): TxnResult;
  /** Gold + gear dust -> +1 gear level. Throws EconomyError('gear_max_level'|'not_enough_gold'|'not_enough_dust'|'no_such_gear'). */
  enhanceGear(save: PlayerSave, gearUid: string): TxnResult;
  /** Breaks an unworn piece of gear into dust. */
  salvageGear(save: PlayerSave, gearUid: string): TxnResult;
  /** One auto-resolved attempt at today's boss with the saved squad: damage decides the reward tier. Throws EconomyError('trials_locked'|'no_attempts'|'not_enough_energy'|'empty_squad'). */
  bossTrial(save: PlayerSave): TxnResult;
  /** Spends today's next boss attempt (free first, then energy) before a live fight. Throws like bossTrial. result: { bossId }. */
  bossStart(save: PlayerSave): TxnResult;
  /** Pays the damage tier for a fight begun with bossStart; the damage is reported by the client (clamped), so online play must verify it server-side. Throws EconomyError('no_open_attempt'). */
  bossSettle(save: PlayerSave, damage: number, proof?: BossProof): TxnResult;
  /** Puts a piece of gear on a hero (taking it off whoever wore it). kind 'equip'. Throws EconomyError(reason). */
  equipGear(save: PlayerSave, heroUid: string, gearUid: string): TxnResult;
  unequipGear(save: PlayerSave, heroUid: string, slot: GearSlot): TxnResult;
  /** Opening the shop counts toward the 'visit the shop' quests; a transaction so a server replays the same quest state. */
  visitShop(save: PlayerSave): TxnResult;
  // ---- live events: every claim is a transaction carrying the event instance the server scheduled; the server checks it against its schedule and the time.
  claimCalendar(save: PlayerSave, event: EventInstance): TxnResult;
  collectWheelTokens(save: PlayerSave, event: EventInstance): TxnResult;
  spinWheel(save: PlayerSave, event: EventInstance): TxnResult;
  merchantBuy(save: PlayerSave, event: EventInstance, slot: number): TxnResult;
  claimLantern(save: PlayerSave, event: EventInstance): TxnResult;
  /** Cinder Shop purchase (Cinders only, per-rotation limits). */
  cinderBuy(save: PlayerSave, event: EventInstance, item: string): TxnResult;
  /** Featured Ultra banner pull: premium odds and cost, its own pity, 50/50 on Ultras with a guarantee after a lost 50/50. */
  featuredSummon(save: PlayerSave, event: EventInstance, hero: string, count: 1 | 10, payWith: 'scroll' | 'currency'): TxnResult;
  /** Boss Rush milestone (one-time per window). The server pays it only if its own replayed runs of this window reached `stages`. */
  claimBossRushMilestone(save: PlayerSave, event: EventInstance, stages: number): TxnResult;
  /** The tutorial's Skip button. A transaction because skipping changes what the first summon gives. */
  skipTutorial(save: PlayerSave): TxnResult;
  spendOnHero(save: PlayerSave, action: { kind: 'level_up' | 'star_up' | 'ascend'; heroUid: string; levels?: number }): TxnResult;
  adminGrant(save: PlayerSave, reward: Reward, reason: string): TxnResult;
  // --- additions (architecture engineer) ---
  /** Spends energy for a stage attempt (kind 'energy'); throws EconomyError('chapter_locked'|'not_enough_energy'). Call before battle. */
  startStage(save: PlayerSave, stage: Stage): TxnResult;
  /** Ember Pass daily reward (free; needs active pass). */
  claimPassDaily(save: PlayerSave, sku?: string): TxnResult;
  /** Gems -> energy. `full` price rises with each full refill today; `small` is flat. Throws EconomyError('insufficient_diamonds'). */
  buyEnergy(save: PlayerSave, pack: 'full' | 'small'): TxnResult;
  /** Free noon/evening energy window (local time via tzOffsetMin). Throws EconomyError('not_ready'). Placeholder for a future rewarded-ad refill: same txn shape, kind 'energy_free'. */
  claimFreeEnergy(save: PlayerSave, tzOffsetMin: number): TxnResult;
  /** Claims one inbox reward (free reward only). Throws EconomyError('unknown_mail'|'already_claimed'|'expired'|'no_reward'). */
  claimMail(save: PlayerSave, mailId: string): TxnResult;
  /** Claims every claimable inbox reward. */
  claimAllMail(save: PlayerSave): TxnResult;
  /** Records one promo redemption and delivers its reward as an inbox message (never straight into the account). Throws EconomyError('promo_used'). The caller has already validated code, dates and total cap. */
  redeemPromo(save: PlayerSave, promo: PromoGrant): TxnResult;
  /** ADMIN ONLY (caller must have passed requireAdmin; server checks role). Absolute set; logged as kind 'admin'. */
  adminSetCurrencies(save: PlayerSave, v: { gold?: number; diamonds?: number }, reason: string): TxnResult;
  /** ADMIN ONLY escape hatch for non-reward state edits (hero level, progress, energy...). Logged; NOT replayable. */
  adminPatch(save: PlayerSave, reason: string, fn: (s: PlayerSave) => PlayerSave): TxnResult;
}
export interface VerifiedReceipt { sku: string; receiptId: string; provider: 'google_play' | 'local_mock'; verifiedBy: 'server' | 'local_placeholder'; at: number }

/** What a validated promo code turns into: one inbox message. */
export interface PromoGrant { id: string; title: string; body: string; reward: Reward; mailExpiresInDays?: number }
export type { MailMsg };
