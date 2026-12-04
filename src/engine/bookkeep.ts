// State upkeep that happens outside economy transactions. The app and the server both run exactly this, in the same places,
// so a server replaying a ledger sees the same state the client had before each transaction.
import type { PlayerSave, Quest } from '../core/types';
import { evaluateFtue } from './ftue';
import { addMetric, dailyReset, getCounter, startOfUtcDay, syncQuests } from './rewards';

export const LAST_LOGIN_KEY = 'stat:last_login_day';
/** Daily reset plus a once-per-UTC-day login_days increment. Returns same object when nothing changed. */
export function applyDailyLogin(save: PlayerSave, now: number, dailyIds: string[]): PlayerSave {
  let s = dailyReset(save, now, dailyIds);
  const today = startOfUtcDay(now);
  if (getCounter(s, LAST_LOGIN_KEY) < today) {
    s = addMetric(s, 'login_days', 1);
    s = { ...s, quests: { ...s.quests, counters: { ...s.quests.counters, [LAST_LOGIN_KEY]: today } } };
  }
  return s;
}
export const dailyIdsOf = (quests: Quest[]): string[] => quests.filter((q) => q.kind === 'daily').map((q) => q.id);
/** Runs after every save update: quest completion, tutorial progress, last seen. */
export const bookkeep = (s: PlayerSave, now: number, quests: Quest[]): PlayerSave => evaluateFtue(syncQuests({ ...s, lastSeen: now }, quests));
