// Boss Rush (events batch 2, part 3), pure rules shared by the app and the Worker.
// A server-scheduled weekend event: one squad fights a fixed ladder of bosses back to back in ONE battle (each boss is a wave),
// so HP, deaths, cooldowns and buffs/debuffs carry over from stage to stage; nothing is healed or reset between stages.
// The fight is auto-resolved by the shared seeded engine. The server issues the seed, locks the squad (from its own state),
// replays the fight and records the result; the client never reports a score. Milestone rewards are ordinary ledgered
// transactions (`bossrush_claim`), window placement rewards are server mail claimed through `mail_claim`.
import type { EnemyDef, PlayerSave, Reward, RewardItem } from '../core/types';
import { mulberry32 } from '../core/rng';
import { createBattle, getResult, stepTurn } from './battle';
import { BOSS_ROTATION, trialsUnlocked } from './modes';
import { applyReward, addCounter, getCounter, type ApplyOpts } from './rewards';
import { cindersOn, eventOpen, EV, type EventInstance } from './events';
import { tierCutoff, type LbTier } from './leaderboard';
import type { Grant } from './types';
import type { EnemySpec, SquadMember } from './types';

// ---------------------------------------------------------------- the ladder
/** One stage: a chapter boss on its own, at a stage level, with an HP multiplier (it fights alone, with no adds). */
export interface BossRushStage { bossId: string; level: number; hpMult: number; atkMult: number }
/** PROPOSED. Seven stages, the seven chapter bosses in chapter order, each tougher than the last. */
export const BOSS_RUSH_STAGES: BossRushStage[] = [
  { bossId: BOSS_ROTATION[0]!, level: 12, hpMult: 3.0, atkMult: 0.8 },
  { bossId: BOSS_ROTATION[1]!, level: 16, hpMult: 3.2, atkMult: 0.85 },
  { bossId: BOSS_ROTATION[2]!, level: 20, hpMult: 3.4, atkMult: 0.9 },
  { bossId: BOSS_ROTATION[3]!, level: 25, hpMult: 3.6, atkMult: 0.95 },
  { bossId: BOSS_ROTATION[4]!, level: 30, hpMult: 3.8, atkMult: 1.0 },
  { bossId: BOSS_ROTATION[5]!, level: 36, hpMult: 4.0, atkMult: 1.05 },
  { bossId: BOSS_ROTATION[6]!, level: 43, hpMult: 4.2, atkMult: 1.1 },
];
export const BOSS_RUSH = {
  /** Free attempts per UTC day; there are no paid refills and attempts cannot be bought with gems. */
  attemptsPerDay: 3,
  /** Unit turns for the whole ladder before the run ends (the stages cleared by then still count). */
  maxTurns: 400,
  /** A server-issued seed must be finished within this long; runs cannot start in the last SEED_TTL of a window. */
  seedTtlMs: 30 * 60_000,
  /** Score = stages cleared x 1,000 + a speed bonus of up to 999: (par x stages cleared - unit turns used to clear them) x 10, par 15 unit turns a stage. */
  stageScore: 1000, parTurnsPerStage: 15, bonusPerTurn: 10, maxBonus: 999,
} as const;
export const BOSS_RUSH_STAGE_COUNT = BOSS_RUSH_STAGES.length;
/** Opens with the daily boss trial (Chapter 2's boss down), checked against the server's own record. */
export const bossRushUnlocked = (save: PlayerSave): boolean => trialsUnlocked(save);

export function bossRushStageDef(boss: EnemyDef, st: BossRushStage): EnemyDef {
  return { ...boss, boss: true, base: { ...boss.base, hp: boss.base.hp * st.hpMult, atk: boss.base.atk * st.atkMult } };
}
export function bossRushWaves(getEnemy: (id: string) => EnemyDef | undefined): EnemySpec[][] {
  return BOSS_RUSH_STAGES.map((st) => {
    const boss = getEnemy(st.bossId);
    if (!boss) throw new Error(`boss rush: missing boss ${st.bossId}`);
    return [{ def: bossRushStageDef(boss, st), level: st.level }];
  });
}

export const bossRushScore = (stagesCleared: number, turnsToClear: number): number =>
  stagesCleared <= 0 ? 0 : stagesCleared * BOSS_RUSH.stageScore + Math.max(0, Math.min(BOSS_RUSH.maxBonus, (BOSS_RUSH.parTurnsPerStage * stagesCleared - turnsToClear) * BOSS_RUSH.bonusPerTurn));

export interface BossRushStageResult { bossId: string; cleared: boolean; turn: number | null }
export interface BossRushResult { stagesCleared: number; turns: number; turnsToClear: number; score: number; victory: boolean; stages: BossRushStageResult[] }

/** Auto-resolves one run (deterministic for a given squad + seed). */
export function runBossRush(squad: SquadMember[], getEnemy: (id: string) => EnemyDef | undefined, seed: number): BossRushResult {
  const b = createBattle(squad, bossRushWaves(getEnemy), { rng: mulberry32(seed), auto: true, maxTurns: BOSS_RUSH.maxTurns });
  const clearedAt: number[] = [];
  let seen = 0, guard = 0;
  const scan = () => { for (; seen < b.events.length; seen++) { const e = b.events[seen]!; if (e.type === 'wave_clear') clearedAt[e.wave] = b.turn; } };
  scan();
  while (b.state === 'running' && guard++ < 200_000) { stepTurn(b); scan(); }
  const r = getResult(b);
  const n = Math.min(r.wavesCleared, BOSS_RUSH_STAGE_COUNT);
  const turnsToClear = n > 0 ? clearedAt[n - 1] ?? b.turn : 0;
  return {
    stagesCleared: n, turns: b.turn, turnsToClear, score: bossRushScore(n, turnsToClear), victory: r.victory,
    stages: BOSS_RUSH_STAGES.map((st, i) => ({ bossId: st.bossId, cleared: i < n, turn: i < n ? clearedAt[i] ?? null : null })),
  };
}

// ---------------------------------------------------------------- milestone rewards (one-time per window, ledgered)
export interface BossRushMilestone { stages: number; reward: RewardItem[]; cinders: number }
/** PROPOSED (docs/ECONOMY-7DAY.md). Paid once per window for reaching N stages in any run of that window. Cinders only while the Cinder switch is on too. */
export const BOSS_RUSH_MILESTONES: BossRushMilestone[] = [
  { stages: 1, reward: [{ kind: 'gold', amount: 4_000 }, { kind: 'dust', amount: 6 }], cinders: 5 },
  { stages: 2, reward: [{ kind: 'gold', amount: 6_000 }, { kind: 'shards', amount: 6 }], cinders: 5 },
  { stages: 3, reward: [{ kind: 'dust', amount: 10 }, { kind: 'shards', amount: 8 }], cinders: 10 },
  { stages: 4, reward: [{ kind: 'gold', amount: 10_000 }, { kind: 'diamonds', amount: 5 }], cinders: 10 },
  { stages: 5, reward: [{ kind: 'dust', amount: 15 }, { kind: 'diamonds', amount: 10 }], cinders: 15 },
  { stages: 6, reward: [{ kind: 'gold', amount: 15_000 }, { kind: 'shards', amount: 15 }], cinders: 15 },
  { stages: 7, reward: [{ kind: 'dust', amount: 25 }, { kind: 'diamonds', amount: 15 }], cinders: 20 },
];
export const bossRushMilestoneKey = (eventId: string, stages: number): string => `${EV.bossRush}${eventId}:${stages}`;
export const bossRushMilestoneClaimed = (save: PlayerSave, eventId: string, stages: number): boolean => getCounter(save, bossRushMilestoneKey(eventId, stages)) > 0;

type Fail = { ok: false; reason: string; save: PlayerSave };
/**
 * Pays one milestone of a window. The engine checks the event, the switch, the window and that it was not claimed before;
 * that the player really reached `stages` in this window is a fact only the server holds (its replayed runs), so the server
 * checks it before replaying this transaction (`milestone_not_reached`), and the app only offers milestones the server reported.
 */
export function claimBossRushMilestone(save: PlayerSave, e: EventInstance, stages: number, now: number, rng: () => number, o: ApplyOpts = {}):
  ({ ok: true; save: PlayerSave; grants: Grant[]; stages: number; cinders: number }) | Fail {
  if (e.type !== 'boss_rush') return { ok: false, reason: 'wrong_event', save };
  if (!e.live) return { ok: false, reason: 'event_rewards_off', save };
  if (!eventOpen(e, now)) return { ok: false, reason: 'event_closed', save };
  if (!bossRushUnlocked(save)) return { ok: false, reason: 'boss_rush_locked', save };
  const m = BOSS_RUSH_MILESTONES.find((x) => x.stages === stages);
  if (!Number.isInteger(stages) || !m) return { ok: false, reason: 'no_such_milestone', save };
  if (bossRushMilestoneClaimed(save, e.id, stages)) return { ok: false, reason: 'already_claimed', save };
  const r = applyReward(save, { items: m.reward }, rng, { ...o, now });
  const cinders = cindersOn(e) ? m.cinders : 0;
  let s = addCounter(r.save, bossRushMilestoneKey(e.id, stages), 1);
  if (cinders) s = addCounter(s, EV.cinders, cinders);
  return { ok: true, save: s, grants: r.grants, stages, cinders };
}

// ---------------------------------------------------------------- window placement rewards (mail, claimed through the ledger)
/** PROPOSED. By percent rank of best score among everyone who finished a run in the window. No gems: placement only adds gold, dust, shards. */
export const BOSS_RUSH_LB_TIERS: LbTier[] = [
  { id: 'top1', label: 'Top 1%', topPct: 1, reward: [{ kind: 'gold', amount: 20_000 }, { kind: 'dust', amount: 25 }, { kind: 'shards', amount: 20 }] },
  { id: 'top10', label: 'Top 10%', topPct: 10, reward: [{ kind: 'gold', amount: 14_000 }, { kind: 'dust', amount: 18 }, { kind: 'shards', amount: 14 }] },
  { id: 'top25', label: 'Top 25%', topPct: 25, reward: [{ kind: 'gold', amount: 10_000 }, { kind: 'dust', amount: 12 }, { kind: 'shards', amount: 10 }] },
  { id: 'top50', label: 'Top 50%', topPct: 50, reward: [{ kind: 'gold', amount: 7_000 }, { kind: 'dust', amount: 8 }, { kind: 'shards', amount: 6 }] },
  { id: 'all', label: 'Participant', topPct: 100, reward: [{ kind: 'gold', amount: 4_000 }, { kind: 'dust', amount: 4 }] },
];
export const bossRushTierFor = (rank: number, total: number): LbTier => BOSS_RUSH_LB_TIERS.find((t) => rank <= tierCutoff(t, total)) ?? BOSS_RUSH_LB_TIERS[BOSS_RUSH_LB_TIERS.length - 1]!;
export const BOSS_RUSH_MAIL = 'brush:';
export const bossRushMailId = (week: number, accountId: string): string => `${BOSS_RUSH_MAIL}${week}:${accountId}`;
/** Windows: Friday 00:00 to Monday 00:00 UTC of every even Arena week (every other weekend). Row id `bossrush:<week>`. */
export const BOSS_RUSH_FROM_DAY = 4, BOSS_RUSH_DAYS = 3;
export const isBossRushWeek = (week: number): boolean => week % 2 === 0;
export const bossRushEventId = (week: number): string => `bossrush:${week}`;
/** Boss Rush placement mail must pay exactly one of the published tiers, whatever the server sent. */
export function isBossRushReward(r: Reward | undefined): boolean {
  if (!r) return false;
  const s = JSON.stringify(r.items);
  return BOSS_RUSH_LB_TIERS.some((t) => JSON.stringify(t.reward) === s);
}
