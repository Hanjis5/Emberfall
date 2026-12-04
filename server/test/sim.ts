// An honest client, in a test: it plays through the real LocalEconomyService and keeps the transaction list it would send to the server.
import { FakeClock } from '../../src/core/clock';
import type { BattleClaim, BattleOp, EconomyTxn, TxnResult } from '../../src/core/economy';
import { mulberry32 } from '../../src/core/rng';
import type { PlayerSave, Stage } from '../../src/core/types';
import { applyDailyLogin, bookkeep, dailyIdsOf } from '../../src/engine/bookkeep';
import { createBattle, getActiveUnit, getLegalSkills, getResult, performAction, stepTurn } from '../../src/engine/battle';
import { findAnyStage } from '../../src/engine/modes';
import { newSave } from '../../src/engine/rewards';
import { stageWaves } from '../../src/engine/stage';
import { buildSquadMembers } from '../../src/engine/squad';
import { initialOp } from '../../src/engine/replay';
import { LocalEconomyService, createLocalEconomy } from '../../src/services/economy';
import { CONTENT } from '../src/content';

export const HERO_IDS = CONTENT.heroes.slice(0, 4).map((h) => h.id);
const DAILY = dailyIdsOf(CONTENT.quests);

export class Sim {
  clock: FakeClock; econ: LocalEconomyService; save: PlayerSave; txns: EconomyTxn[] = [];
  constructor(public id: string, t: number, tweak?: (s: PlayerSave) => PlayerSave) {
    this.clock = new FakeClock(t);
    this.econ = createLocalEconomy({ clock: this.clock, content: CONTENT });
    const base: PlayerSave = { ...newSave(id, 'Sim', t, HERO_IDS), economyId: id, flags: { isAdmin: false, tutorialDone: true } };
    this.save = bookkeep(applyDailyLogin(tweak ? tweak(base) : base, t, DAILY), t, CONTENT.quests);
  }
  at(t: number): this { this.clock.t = t; this.save = bookkeep(applyDailyLogin(this.save, t, DAILY), t, CONTENT.quests); return this; }
  do(f: (e: LocalEconomyService, s: PlayerSave) => TxnResult): TxnResult {
    const r = f(this.econ, this.save);
    if (r.txn.id.endsWith(':noop')) throw new Error('noop txn');
    this.txns.push(r.txn);
    this.save = bookkeep(r.save, this.clock.now(), CONTENT.quests);
    return r;
  }
  stage(id: string): Stage { return findAnyStage(id, CONTENT.chapters, CONTENT.enemies)!; }
  members(squad = this.save.squad) { return buildSquadMembers({ ...this.save, squad }, (h) => CONTENT.heroes.find((x) => x.id === h), CONTENT.bonds); }

  /** Fights a stage the way the UI does and returns the claim (null if the squad lost). `manual` picks skills by hand, toggling auto at the end. */
  battle(stageId: string, seed: number, mode: 'auto' | 'manual' = 'auto'): BattleClaim | null {
    const stage = this.stage(stageId), members = this.members();
    const enemies = new Map(CONTENT.enemies.map((e) => [e.id, e]));
    const b = createBattle(members, stageWaves(stage, (id) => enemies.get(id)), { rng: mulberry32(seed), auto: mode === 'auto' });
    const ops: BattleOp[] = [initialOp(b, mode === 'auto')];
    let guard = 0, picks = 0;
    while (b.state === 'running' && guard++ < 100000) {
      if (b.pendingId && !b.auto) {
        if (picks >= 6) { ops.push({ n: b.events.length, a: 1 }); b.auto = true; continue; }       // the player gives up and switches to Auto
        const legal = getLegalSkills(b, getActiveUnit(b));
        const pick = legal[legal.length - 1]!;
        const target = pick.targetIds.length ? pick.targetIds[0] : undefined;
        ops.push({ n: b.events.length, s: pick.index, ...(target ? { t: target } : {}) });
        performAction(b, pick.index, target); picks++; continue;
      }
      stepTurn(b);
    }
    const r = getResult(b);
    if (!r.victory) return null;
    const stars = r.deaths === 0 ? 3 : r.deaths === 1 ? 2 : 1;
    return { stageId, seed, squad: members.map((m) => m.inst.uid), auto: mode === 'auto', won: true, turns: b.turn, stars, ops };
  }
  /** Pay energy, fight, claim: the normal stage flow. */
  clear(stageId: string, seed: number, mode: 'auto' | 'manual' = 'auto'): boolean {
    const stage = this.stage(stageId);
    this.do((e, s) => e.startStage(s, stage));
    const claim = this.battle(stageId, seed, mode);
    if (!claim) return false;
    this.do((e, s) => e.completeStage(s, stage, claim));
    return true;
  }
}
