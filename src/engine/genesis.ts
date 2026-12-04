// The fixed new-player baseline. The app creates a new save with this, and the server derives the very same state from
// (accountId, createdAt), so a full transaction history can be replayed from the first txn.
import type { HeroDef, PlayerSave, Role } from '../core/types';
import { hashSeed, mulberry32 } from '../core/rng';
import { newSave } from './rewards';

/** One hero per slot: warden, striker, mystic-or-ranger, support; commons/uncommons only; varied factions where possible. */
export function pickStarterSquad(pool: HeroDef[], rng: () => number): string[] {
  const eligible = pool.filter((d) => d.rarity === 'common' || d.rarity === 'uncommon');
  const slots: Role[][] = [['warden'], ['striker'], ['mystic', 'ranger'], ['support']];
  const out: HeroDef[] = [];
  for (const [si, roles] of slots.entries()) {
    // The striker slot is a guaranteed Rare so a new player has a strong hero from minute one.
    const from = si === 1 && pool.some((d) => d.rarity === 'rare' && d.role === 'striker') ? pool.filter((d) => d.rarity === 'rare') : eligible;
    let cands = from.filter((d) => roles.includes(d.role) && !out.includes(d));
    const fresh = cands.filter((d) => !out.some((o) => o.faction === d.faction));
    if (fresh.length) cands = fresh;
    if (!cands.length) continue;
    out.push(cands[Math.floor(rng() * cands.length) % cands.length]);
  }
  return out.map((d) => d.id);
}

/** The save every new player starts from. Starter heroes follow from the account id; nothing else is chosen by the client. */
export function genesisSave(accountId: string, createdAt: number, displayName: string, heroes: HeroDef[]): PlayerSave {
  const ids = pickStarterSquad(heroes, mulberry32(hashSeed(accountId, 'starter')));
  return { ...newSave(accountId, displayName, createdAt, ids), economyId: accountId };
}
