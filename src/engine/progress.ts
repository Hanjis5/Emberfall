// "How far along is this save" for cloud conflict resolution. Compared lexicographically; higher wins.
import type { PlayerSave } from '../core/types';
export function saveProgress(s: PlayerSave): number[] {
  const cleared = Object.values(s.progress?.clearedStages ?? {});
  const heroPower = (s.heroes ?? []).reduce((t, h) => t + h.level + h.stars * 10, 0);
  return [cleared.length, cleared.reduce((t, n) => t + (typeof n === 'number' ? n : 0), 0), s.rngNonce ?? 0, heroPower];
}
export function compareProgress(a: PlayerSave, b: PlayerSave): number {
  const x = saveProgress(a), y = saveProgress(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}
