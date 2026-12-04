// First-time player experience: step order, feature unlocks and progress derived from the save. Pure.
import type { FtueStep, PlayerSave } from '../core/types';

export type Feature = 'summon' | 'heroes' | 'quests' | 'inbox' | 'shop';
const ORDER: FtueStep[] = ['fight', 'summon', 'squad', 'quest', 'done'];
const NEEDS: Record<Feature, FtueStep> = { summon: 'summon', heroes: 'squad', quests: 'quest', inbox: 'done', shop: 'done' };
/** Stages cleared before the Shop opens (after the tutorial). */
export const SHOP_UNLOCK_CLEARS = 3;

export const LOCK_HINT: Record<Feature, string> = {
  summon: 'Summon unlocks after your first victory.',
  heroes: 'Heroes unlocks after your first summon.',
  quests: 'Daily Quests unlock after you set your squad.',
  inbox: 'The Inbox unlocks after you claim your first quest.',
  shop: `The Shop unlocks after you clear ${SHOP_UNLOCK_CLEARS} stages.`,
};

export const ftueStep = (s: PlayerSave): FtueStep => s.flags.ftue?.step ?? 'done';
export const inTutorial = (s: PlayerSave): boolean => ftueStep(s) !== 'done';
const idx = (st: FtueStep) => ORDER.indexOf(st);
const cleared = (s: PlayerSave): number => Object.keys(s.progress.clearedStages).length;

export function isUnlocked(s: PlayerSave, f: Feature): boolean {
  const ft = s.flags.ftue;
  if (!ft || ft.skipped) return true;
  if (f === 'shop') return ft.step === 'done' && cleared(s) >= SHOP_UNLOCK_CLEARS;
  return idx(ft.step) >= idx(NEEDS[f]);
}

export const routeFeature = (route: string): Feature | null =>
  route === 'summon' ? 'summon' : route === 'heroes' || route === 'squad' ? 'heroes' : route === 'quests' ? 'quests' : route === 'inbox' ? 'inbox' : route === 'shop' ? 'shop' : null;

/** Moves the tutorial forward when the save shows the player did the step. Returns the same object when nothing changed. */
export function evaluateFtue(s: PlayerSave): PlayerSave {
  const ft = s.flags.ftue;
  if (!ft || ft.step === 'done') return s;
  let step: FtueStep = ft.step as FtueStep;
  for (let guard = 0; guard < 5; guard++) {
    if (step === 'fight' && cleared(s) >= 1) step = 'summon';
    else if (step === 'summon' && s.summon.totalSummons >= 1) step = 'squad';
    else if (step === 'squad' && ft.squadDone) step = 'quest';
    else if (step === 'quest' && s.quests.claimed.length >= 1) step = 'done';
    else break;
  }
  if (step === ft.step) return s;
  return { ...s, flags: { ...s.flags, tutorialDone: step === 'done' || s.flags.tutorialDone, ftue: { ...ft, step } } };
}

export const skipFtue = (s: PlayerSave): PlayerSave =>
  s.flags.ftue ? { ...s, flags: { ...s.flags, tutorialDone: true, ftue: { ...s.flags.ftue, step: 'done', skipped: true } } } : s;

export const markSquadDone = (s: PlayerSave): PlayerSave =>
  s.flags.ftue && !s.flags.ftue.squadDone ? { ...s, flags: { ...s.flags, ftue: { ...s.flags.ftue, squadDone: true } } } : s;

export const unlockedSet = (s: PlayerSave): Feature[] => (['summon', 'heroes', 'quests', 'inbox', 'shop'] as Feature[]).filter((f) => isUnlocked(s, f));
