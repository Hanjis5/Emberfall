// ECONOMY CONTRACT. Gold, diamonds, shards, scrolls, loot and quest rewards change ONLY through an EconomyService.
// Local implementation runs in-app; the same interface later calls the Worker, which re-runs the pure engine with `txn.seed` and compares `txn.result`.
import type { PlayerSave, Reward, Stage, Quest } from './types';

export type TxnKind = 'stage_clear' | 'quest_claim' | 'summon' | 'purchase' | 'shop_convert' | 'daily_chest' | 'level_up' | 'star_up' | 'ascend' | 'equip' | 'energy' | 'energy_refill' | 'energy_free' | 'admin' | 'starter' | 'sweep';
export interface EconomyTxn {
  id: string;            // `${accountId}:${nonce}`
  kind: TxnKind; at: number; nonce: number; seed: number;
  input: unknown;        // everything the server needs to replay
  deltas: { gold: number; diamonds: number };
  result: unknown;       // summary for verification (items granted, heroes pulled, ...)
}
export interface TxnResult { save: PlayerSave; txn: EconomyTxn }

export interface BattleClaim {   // what the client reports; server replays createBattle(squad snapshot, waves, seed)
  stageId: string; seed: number; squad: string[]; auto: boolean; won: boolean; turns: number; stars: number;
}
export interface EconomyService {
  completeStage(save: PlayerSave, stage: Stage, claim: BattleClaim): TxnResult;
  sweepStage(save: PlayerSave, stage: Stage, times: number): TxnResult;
  claimQuest(save: PlayerSave, quest: Quest): TxnResult;
  summon(save: PlayerSave, tier: 'standard' | 'premium', count: 1 | 10, payWith: 'scroll' | 'currency'): TxnResult;
  convertDiamondsToGold(save: PlayerSave, packId: string): TxnResult;
  claimDailyChest(save: PlayerSave): TxnResult;
  /** Called only after a ReceiptVerifier approves. */
  grantPurchase(save: PlayerSave, sku: string, receipt: VerifiedReceipt): TxnResult;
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
  /** ADMIN ONLY (caller must have passed requireAdmin; server checks role). Absolute set; logged as kind 'admin'. */
  adminSetCurrencies(save: PlayerSave, v: { gold?: number; diamonds?: number }, reason: string): TxnResult;
  /** ADMIN ONLY escape hatch for non-reward state edits (hero level, progress, energy...). Logged; NOT replayable. */
  adminPatch(save: PlayerSave, reason: string, fn: (s: PlayerSave) => PlayerSave): TxnResult;
}
export interface VerifiedReceipt { sku: string; receiptId: string; provider: 'google_play' | 'local_mock'; verifiedBy: 'server' | 'local_placeholder'; at: number }
