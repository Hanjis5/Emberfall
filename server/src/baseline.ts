// The one trusted moment. A cloud account has to start from some state; for a guest upgrading a device save, that is the uploaded save.
// A device save only keeps its last 50 transactions, so its full history cannot be replayed. The server therefore imports it ONCE,
// clamps it to what the game can produce, discards everything it cannot vouch for (mail, ledger, admin flag), logs every clamp, and from then
// on accepts changes only by replaying transactions. Anything gained by editing a save BEFORE registering is not caught by this.
import type { GearItem, GearSlot, HeroInstance, PlayerSave, Rarity, Stats } from '../../src/core/types';
import { findAnyStage } from '../../src/engine/modes';
import { GEAR_LEVEL_CAP } from '../../src/engine/rewards';
import { MAX_STARS, levelCap } from '../../src/engine/stats';
import { CONTENT } from './content';

export const BASELINE_CAPS = { gold: 5_000_000, diamonds: 20_000, counter: 1_000_000, heroes: 200, gear: 600, purchases: 200, nonce: 1_000_000 } as const;
const SLOTS: GearSlot[] = ['weapon', 'helm', 'chest', 'boots', 'ring', 'amulet'];
const RARITIES = Object.keys(GEAR_LEVEL_CAP) as Rarity[];
// The largest value rollGear can produce per stat, plus a little margin. Flat hp/atk/def/spd are whole numbers >= 1, percent rolls are below 1.
const MAX_FLAT: Partial<Record<keyof Stats, number>> = { hp: 1600, atk: 240, def: 200, spd: 40 };
const MAX_FRAC: Partial<Record<keyof Stats, number>> = { hp: 0.4, atk: 0.4, def: 0.4, critRate: 0.5, critDmg: 0.65, res: 0.5, acc: 0.5 };

const num = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const int = (v: unknown, lo: number, hi: number): number => Math.trunc(num(v, lo, hi));

function statValue(stat: keyof Stats, v: unknown): number {
  const x = num(v, 0, 1e9);
  if (stat === 'hp' || stat === 'atk' || stat === 'def' || stat === 'spd') return x < 1 && stat !== 'spd' ? Math.min(x, MAX_FRAC[stat]!) : Math.min(Math.round(x), MAX_FLAT[stat]!);
  return Math.min(x, MAX_FRAC[stat] ?? 0.5);
}

export function sanitizeBaseline(raw: PlayerSave, accountId: string): { save: PlayerSave; notes: string[] } {
  const notes: string[] = [];
  const note = (m: string) => { if (notes.length < 40) notes.push(m); };
  const heroDefs = new Set(CONTENT.heroes.map((h) => h.id));

  const seenGear = new Set<string>();
  const gear: GearItem[] = [];
  for (const g of (Array.isArray(raw.gear) ? raw.gear : []).slice(0, BASELINE_CAPS.gear)) {
    if (!g || typeof g.uid !== 'string' || seenGear.has(g.uid) || !SLOTS.includes(g.slot) || !RARITIES.includes(g.rarity)) { note(`gear dropped: ${String(g?.uid)}`); continue; }
    seenGear.add(g.uid);
    const level = int(g.level, 1, GEAR_LEVEL_CAP[g.rarity]);
    if (level !== g.level) note(`gear ${g.uid} level ${g.level} -> ${level}`);
    gear.push({ uid: g.uid, slot: g.slot, rarity: g.rarity, level, set: String(g.set).slice(0, 40),
      main: { stat: g.main.stat, value: statValue(g.main.stat, g.main.value) },
      subs: (Array.isArray(g.subs) ? g.subs : []).slice(0, 4).map((x) => ({ stat: x.stat, value: statValue(x.stat, x.value) })) });
  }

  const seenHero = new Set<string>();
  const wornBy = new Map<string, string>();
  const heroes: HeroInstance[] = [];
  for (const h of (Array.isArray(raw.heroes) ? raw.heroes : []).slice(0, BASELINE_CAPS.heroes)) {
    if (!h || typeof h.uid !== 'string' || seenHero.has(h.uid) || !heroDefs.has(h.defId)) { note(`hero dropped: ${String(h?.uid)}`); continue; }
    seenHero.add(h.uid);
    const ascension = int(h.ascension, 0, 1), stars = int(h.stars, 1, MAX_STARS), level = int(h.level, 1, levelCap(ascension));
    if (level !== h.level || stars !== h.stars || ascension !== h.ascension) note(`hero ${h.uid} clamped to L${level} ${stars}* A${ascension}`);
    const equipment: HeroInstance['equipment'] = {};
    for (const slot of SLOTS) {
      const gid = h.equipment?.[slot];
      const piece = typeof gid === 'string' ? gear.find((x) => x.uid === gid) : undefined;
      if (piece && piece.slot === slot && !wornBy.has(piece.uid)) { equipment[slot] = piece.uid; wornBy.set(piece.uid, h.uid); }
      else if (gid !== undefined) note(`hero ${h.uid} ${slot} gear dropped`);
    }
    heroes.push({ uid: h.uid, defId: h.defId, level, stars, xp: int(h.xp, 0, 1e9), ascension, equipment, acquiredAt: int(h.acquiredAt, 0, 1e15) });
  }

  const gold = int(raw.currencies?.gold, 0, BASELINE_CAPS.gold), diamonds = int(raw.currencies?.diamonds, 0, BASELINE_CAPS.diamonds);
  if (gold !== raw.currencies?.gold || diamonds !== raw.currencies?.diamonds) note(`currencies clamped to ${gold} gold, ${diamonds} gems`);

  const cleared: Record<string, number> = {};
  for (const [id, stars] of Object.entries(raw.progress?.clearedStages ?? {})) {
    if (findAnyStage(id, CONTENT.chapters, CONTENT.enemies)) cleared[id] = int(stars, 1, 3); else note(`stage dropped: ${id}`);
  }
  const counters: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.quests?.counters ?? {})) if (typeof v === 'number') counters[k.slice(0, 80)] = int(v, 0, BASELINE_CAPS.counter);

  const squad = (Array.isArray(raw.squad) ? raw.squad : []).filter((u, i, a) => seenHero.has(u) && a.indexOf(u) === i).slice(0, 4);
  const save: PlayerSave = {
    version: raw.version, accountId, economyId: accountId, displayName: String(raw.displayName ?? '').slice(0, 40),
    createdAt: int(raw.createdAt, 0, 1e15), lastSeen: int(raw.lastSeen, 0, 1e15),
    currencies: { gold, diamonds }, energy: { value: int(raw.energy?.value, 0, 1000), updatedAt: int(raw.energy?.updatedAt, 0, 1e15) },
    heroes, gear, squad,
    progress: { clearedStages: cleared, chapterUnlocked: int(raw.progress?.chapterUnlocked, 1, CONTENT.chapters.length) },
    quests: { completed: [], claimed: (Array.isArray(raw.quests?.claimed) ? raw.quests.claimed : []).filter((x) => typeof x === 'string').slice(0, 500), counters, dailyResetAt: int(raw.quests?.dailyResetAt, 0, 1e15) },
    summon: { pityRare: int(raw.summon?.pityRare, 0, 1000), pityUltra: int(raw.summon?.pityUltra, 0, 1000), totalSummons: int(raw.summon?.totalSummons, 0, 1e7) },
    purchases: (Array.isArray(raw.purchases) ? raw.purchases : []).slice(0, BASELINE_CAPS.purchases).filter((p) => typeof p?.id === 'string').map((p) => ({ id: p.id.slice(0, 120), at: int(p.at, 0, 1e15) })),
    flags: { isAdmin: false, tutorialDone: !!raw.flags?.tutorialDone, ...(raw.flags?.ftue ? { ftue: raw.flags.ftue } : {}) },
    rngNonce: int(raw.rngNonce, 0, BASELINE_CAPS.nonce), identities: [], ledger: [],
    // Mail is delivered by the server, never imported: a forged reward message could otherwise be claimed. Claimed ids are kept so nothing is re-delivered.
    mail: { inbox: [], done: Object.fromEntries(Object.entries(raw.mail?.done ?? {}).filter(([, v]) => typeof v === 'number').slice(0, 500)), promoUsed: [] },
  };
  if (raw.flags?.isAdmin) note('isAdmin flag ignored');
  if ((raw.mail?.inbox?.length ?? 0) > 0) note(`${raw.mail!.inbox.length} unclaimed mail messages not imported`);
  return { save, notes };
}
