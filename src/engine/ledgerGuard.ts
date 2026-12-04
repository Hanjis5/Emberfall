// What the server treats as authoritative for a save, and how it compares an uploaded save against its own record (pure).
// Protected fields only change through replayed economy transactions. Everything else (squad, tutorial flags, display name)
// is player-owned and is validated and merged instead of compared.
import type { PlayerSave } from '../core/types';
import { ITEM } from './rewards';

const byUid = <T extends { uid: string }>(xs: T[]): T[] => [...xs].sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
/** Item counters plus every event counter (calendar, wheel, lantern, merchant purchases): none of them may be edited. */
const items = (s: PlayerSave) => [...Object.values(ITEM).map((k) => s.quests.counters[k] ?? 0), ...Object.keys(s.quests.counters).filter((k) => k.startsWith('event:')).sort().map((k) => `${k}=${s.quests.counters[k]}`)];

export function protectedView(s: PlayerSave): Record<string, unknown> {
  return {
    currencies: s.currencies, energy: s.energy, heroes: byUid(s.heroes), gear: byUid(s.gear), progress: s.progress,
    summon: s.summon, purchases: s.purchases, rngNonce: s.rngNonce, items: items(s), claimed: [...s.quests.claimed].sort(),
  };
}
/** Names of the protected groups that differ between two saves. Empty = they agree. */
export function diffProtected(a: PlayerSave, b: PlayerSave): string[] {
  const x = protectedView(a), y = protectedView(b);
  return Object.keys(x).filter((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
}
