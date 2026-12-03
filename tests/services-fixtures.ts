import type { PlayerSave } from '../src/core/types';
export function makeSave(accountId = 'acct_test', over: Partial<PlayerSave> = {}): PlayerSave {
  return {
    version: 2, accountId, displayName: 'Tester', createdAt: 1000, lastSeen: 1000,
    currencies: { gold: 100, diamonds: 100 }, energy: { value: 50, updatedAt: 1000 },
    heroes: [], gear: [], squad: [], progress: { clearedStages: {}, chapterUnlocked: 1 },
    quests: { completed: [], claimed: [], counters: {}, dailyResetAt: 0 },
    summon: { pityRare: 0, pityUltra: 0, totalSummons: 0 },
    purchases: [], flags: { isAdmin: false, tutorialDone: false }, rngNonce: 0, identities: [], ledger: [], ...over,
  };
}
