// Battle replay for server-side verification (pure). A client claims "I won this stage" or "I did N damage to the boss"; the server
// rebuilds the squad from ITS OWN state, replays the fight from the seed plus the recorded player decisions, and compares.
import type { BattleClaim, BattleOp, BossProof } from '../core/economy';
import type { EnemyDef, HeroDef, PlayerSave, Stage } from '../core/types';
import type { BondDef } from '../core/content';
import { mulberry32 } from '../core/rng';
import { createBattle, getResult, performAction, stepTurn } from './battle';
import { BOSS_DAMAGE_CAP, BOSS_STAT_REF, BOSS_TRIAL, bossDamage, bossTrialDef } from './modes';
import { stageWaves } from './stage';
import { buildSquadMembers } from './squad';
import type { Battle, EnemySpec, SquadMember } from './types';

/** The first op of every battle log: whether it began in Auto. Taken right after createBattle (the engine logs a couple of events at creation). */
export const initialOp = (b: Battle, auto: boolean): BattleOp => ({ n: b.events.length, a: auto ? 1 : 0 });

export interface ReplayContent { heroes: HeroDef[]; enemies: EnemyDef[]; bonds: BondDef[] }
const MAX_OPS = 4000;

/** Replays a battle. Returns null when the log does not fit the fight (a decision in the past, an illegal action, a manual wait with no decision). */
export function replayBattle(squad: SquadMember[], waves: EnemySpec[][], o: { seed: number; maxTurns?: number; stopAt?: number; auto?: boolean }, ops: BattleOp[]): Battle | null {
  if (ops.length > MAX_OPS) return null;
  const b = createBattle(squad, waves, { rng: mulberry32(o.seed), auto: o.auto ?? false, ...(o.maxTurns ? { maxTurns: o.maxTurns } : {}) });
  let i = 0, guard = 0;
  while (b.state === 'running' && guard++ < 200_000) {
    if (o.stopAt !== undefined && b.events.length >= o.stopAt) break;
    while (i < ops.length && ops[i]!.n <= b.events.length) {
      const op = ops[i++]!;
      if (op.n < b.events.length) return null;
      if (op.a !== undefined) b.auto = op.a === 1;
      else { try { performAction(b, Number(op.s), op.t); } catch { return null; } }
    }
    if (b.state !== 'running' || (o.stopAt !== undefined && b.events.length >= o.stopAt)) break;
    if (b.pendingId && !b.auto) return null;
    stepTurn(b);
  }
  if (b.state === 'running' && o.stopAt === undefined) return null;
  return b;
}

const squadOk = (save: PlayerSave, uids: unknown): uids is string[] =>
  Array.isArray(uids) && uids.length >= 1 && uids.length <= 4 && new Set(uids).size === uids.length && uids.every((u) => typeof u === 'string' && save.heroes.some((h) => h.uid === u));

export function membersFor(save: PlayerSave, uids: string[], c: ReplayContent): SquadMember[] {
  const byId = new Map(c.heroes.map((h) => [h.id, h]));
  return buildSquadMembers({ ...save, squad: uids }, (id) => byId.get(id), c.bonds);
}

export type Verdict<T> = ({ ok: true } & T) | { ok: false; reason: string };

/** A stage clear: the server's replay must win with exactly the claimed stars and turns. */
export function verifyStageClaim(save: PlayerSave, stage: Stage, claim: BattleClaim, c: ReplayContent): Verdict<{ squad: string[] }> {
  if (!squadOk(save, claim.squad)) return { ok: false, reason: 'invalid_squad' };
  const members = membersFor(save, claim.squad, c);
  if (members.length !== claim.squad.length) return { ok: false, reason: 'invalid_squad' };
  const enemies = new Map(c.enemies.map((e) => [e.id, e]));
  const b = replayBattle(members, stageWaves(stage, (id) => enemies.get(id)), { seed: claim.seed, auto: claim.ops === undefined }, claim.ops ?? []);
  if (!b) return { ok: false, reason: 'replay_failed' };
  const r = getResult(b);
  if (!r.victory) return { ok: false, reason: 'replay_not_won' };
  const stars = r.deaths === 0 ? 3 : r.deaths === 1 ? 2 : 1;
  if (claim.stars !== stars || claim.turns !== b.turn) return { ok: false, reason: 'replay_mismatch' };
  return { ok: true, squad: claim.squad };
}

/** A boss settle: the replayed damage must equal the claimed damage (both clamped to the cap). */
export function verifyBossProof(save: PlayerSave, bossId: string, damage: number, proof: BossProof | undefined, c: ReplayContent): Verdict<{ squad: string[] }> {
  if (!proof || typeof proof.seed !== 'number' || !Array.isArray(proof.ops) || typeof proof.upTo !== 'number') return { ok: false, reason: 'missing_proof' };
  if (!squadOk(save, proof.squad)) return { ok: false, reason: 'invalid_squad' };
  const boss = c.enemies.find((e) => e.id === bossId), ref = c.enemies.find((e) => e.id === BOSS_STAT_REF);
  if (!boss || !ref) return { ok: false, reason: 'unknown_boss' };
  const members = membersFor(save, proof.squad, c);
  if (members.length !== proof.squad.length) return { ok: false, reason: 'invalid_squad' };
  const b = replayBattle(members, [[{ def: bossTrialDef(boss, ref), level: BOSS_TRIAL.level }]], { seed: proof.seed, maxTurns: BOSS_TRIAL.maxTurns, stopAt: proof.upTo }, proof.ops);
  if (!b) return { ok: false, reason: 'replay_failed' };
  if (Math.min(BOSS_DAMAGE_CAP, bossDamage(b.events)) !== damage) return { ok: false, reason: 'replay_mismatch' };
  return { ok: true, squad: proof.squad };
}
