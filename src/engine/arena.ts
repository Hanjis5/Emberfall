// Arena (async PvP) rules shared by the app and the Worker (pure). The server decides every result by replaying the fight from
// locked snapshots; the app only animates the same replay.
import type { GearItem, GearSlot, HeroDef, HeroInstance, PlayerSave, Rarity, Reward, RewardItem } from '../core/types';
import { hashSeed, mulberry32 } from '../core/rng';
import { createBattle, getResult, stepTurn } from './battle';
import { membersFor, type ReplayContent } from './replay';
import { DAY_MS, GEAR_LEVEL_CAP, rollGear } from './rewards';
import { pickStarterSquad } from './genesis';
import { computeStats, statsPower } from './stats';
import type { Battle, EnemySpec, SquadMember } from './types';
import type { EnemyDef, Stats } from '../core/types';

export const ARENA_UNLOCK_STAGE = 'c3s5';                  // clear 3-5: roughly day 4-5 of a regular player, once the squad has some gear and levels
export const ARENA_ATTACKS_PER_DAY = 5;
export const ARENA_SAME_OPPONENT_PER_DAY = 2;
export const ARENA_OFFERS = 3;
export const ARENA_START_RATING = 1000;
export const ARENA_K = 32;
export const ARENA_BOT_WIN_K = 16;                           // a win over a bot moves the rating half as far
export const ARENA_DEFENDER_SHARE = 0.5;                     // a defender moves half as far as the attacker
export const ARENA_SOFT_RESET = 0.5;                         // each new week: rating = 1000 + (rating - 1000) / 2
export const ARENA_SEED_TTL_MS = 30 * 60_000;
export const ARENA_BOARD_TOP = 100;
export const ARENA_MAX_TURNS = 200;

export const arenaUnlocked = (s: PlayerSave): boolean => (s.progress.clearedStages[ARENA_UNLOCK_STAGE] ?? 0) > 0;

// ---------------------------------------------------------------- rating
/** Elo expected score of A against B. */
export const eloExpected = (a: number, b: number): number => 1 / (1 + Math.pow(10, (b - a) / 400));
/** The attacker's rating change. A win over a bot uses the smaller K; a loss always uses the full K. */
export function attackerDelta(att: number, def: number, win: boolean, bot: boolean): number {
  const k = win && bot ? ARENA_BOT_WIN_K : ARENA_K;
  return Math.round(k * ((win ? 1 : 0) - eloExpected(att, def)));
}
/** The defender's change: the mirror of the attacker's, shared by ARENA_DEFENDER_SHARE, rounded toward zero. Bots never change. */
export const defenderDelta = (attDelta: number, bot: boolean): number => (bot ? 0 : -Math.trunc(attDelta * ARENA_DEFENDER_SHARE));
export const applyDelta = (rating: number, delta: number): number => Math.max(0, rating + delta);

export interface ArenaTier { id: string; name: string; from: number; reward: RewardItem[] }
/** Weekly tier by final rating. Proposed rewards (OFF until approved; see docs/ECONOMY-7DAY.md). */
export const ARENA_TIERS: ArenaTier[] = [
  { id: 'bronze', name: 'Bronze', from: 0, reward: [{ kind: 'diamonds', amount: 20 }, { kind: 'gold', amount: 8_000 }, { kind: 'dust', amount: 6 }] },
  { id: 'silver', name: 'Silver', from: 1100, reward: [{ kind: 'diamonds', amount: 35 }, { kind: 'gold', amount: 12_000 }, { kind: 'dust', amount: 10 }] },
  { id: 'gold', name: 'Gold', from: 1300, reward: [{ kind: 'diamonds', amount: 60 }, { kind: 'gold', amount: 18_000 }, { kind: 'dust', amount: 16 }] },
  { id: 'platinum', name: 'Platinum', from: 1500, reward: [{ kind: 'diamonds', amount: 100 }, { kind: 'gold', amount: 26_000 }, { kind: 'dust', amount: 24 }] },
  { id: 'ember', name: 'Ember', from: 1700, reward: [{ kind: 'diamonds', amount: 150 }, { kind: 'gold', amount: 36_000 }, { kind: 'dust', amount: 36 }] },
];
export const tierFor = (rating: number): ArenaTier => [...ARENA_TIERS].reverse().find((t) => rating >= t.from) ?? ARENA_TIERS[0]!;
/** Gold paid the next day for the day's wins: more for a real player than a bot. Gold only. */
export const ARENA_WIN_GOLD = { player: 1500, bot: 500 } as const;
export const arenaDayGold = (playerWins: number, botWins: number): number => playerWins * ARENA_WIN_GOLD.player + botWins * ARENA_WIN_GOLD.bot;

// ---------------------------------------------------------------- weeks (Monday 00:00 UTC)
/** Week number: 0 starts on Monday 1969-12-29, so the epoch Thursday belongs to week 0. */
export const arenaWeek = (ms: number): number => Math.floor((Math.floor(ms / DAY_MS) + 3) / 7);
export const arenaWeekStart = (week: number): number => (week * 7 - 3) * DAY_MS;
export const arenaWeekEnd = (week: number): number => arenaWeekStart(week + 1);
export const softReset = (rating: number): number => Math.max(0, Math.round(ARENA_START_RATING + (rating - ARENA_START_RATING) * ARENA_SOFT_RESET));
/** A rating carried from `fromWeek` to `toWeek`: one soft reset per elapsed week. */
export function ratingAtWeek(rating: number, fromWeek: number, toWeek: number): number {
  let r = rating;
  for (let w = fromWeek; w < toWeek && w < fromWeek + 60; w++) r = softReset(r);
  return r;
}
export const weekLabel = (week: number): string => new Date(arenaWeekStart(week)).toISOString().slice(0, 10);

// ---------------------------------------------------------------- snapshots
/** What a fight uses of a player: the heroes in the squad and the gear they wear, frozen at one moment. */
export interface ArenaSnapshot { squad: string[]; heroes: HeroInstance[]; gear: GearItem[] }

export function takeSnapshot(save: PlayerSave, squad: string[]): ArenaSnapshot {
  const heroes = squad.map((u) => save.heroes.find((h) => h.uid === u)).filter((h): h is HeroInstance => !!h);
  const worn = new Set(heroes.flatMap((h) => Object.values(h.equipment)));
  return JSON.parse(JSON.stringify({ squad: heroes.map((h) => h.uid), heroes, gear: save.gear.filter((g) => worn.has(g.uid)) })) as ArenaSnapshot;
}
const asSave = (s: ArenaSnapshot): PlayerSave => ({ heroes: s.heroes, gear: s.gear, squad: s.squad } as unknown as PlayerSave);
export const snapshotMembers = (s: ArenaSnapshot, c: ReplayContent): SquadMember[] => membersFor(asSave(s), s.squad, c);
export const snapshotPower = (s: ArenaSnapshot, c: ReplayContent): number =>
  snapshotMembers(s, c).reduce((t, m) => t + statsPower(computeStats(m.def, m.inst, m.gear ?? [], m.bonds)), 0);

// ---------------------------------------------------------------- bots
const BOT_NAMES = ['Ashen Patrol', 'Lantern Wardens', 'Moth Court', 'Cinder Guard', 'Hollow Pilgrims', 'Dusk Marchers', 'Ember Wake', 'Ferry Company'];
export const BOT_PREFIX = 'bot:';
export const botId = (rating: number): string => `${BOT_PREFIX}${Math.max(0, Math.round(rating / 25) * 25)}`;
export const isBotId = (id: string): boolean => id.startsWith(BOT_PREFIX);
export const botRatingOf = (id: string): number => Number(id.slice(BOT_PREFIX.length)) || 0;
export const botName = (id: string): string => BOT_NAMES[hashSeed('arena-bot-name', id) % BOT_NAMES.length]!;
/** How strong a bot of a given rating is. Tuned in the economy sim so a bot at 1000 is about as strong as a player who has just unlocked Arena. */
export const BOT_CURVE = { level: (r: number): number => Math.max(5, Math.min(60, Math.round(14 + (r - 800) / 15))), stars: (r: number): number => (r < 900 ? 1 : r < 1250 ? 2 : r < 1600 ? 3 : r < 1900 ? 4 : r < 2150 ? 5 : 6),
  gear: (r: number): { rarity: Rarity; level: number } | null => (r < 900 ? null : { rarity: r < 1250 ? 'common' : r < 1650 ? 'uncommon' : r < 1950 ? 'rare' : 'ultra_rare', level: Math.max(1, Math.min(10, Math.round((r - 800) / 100))) }) };
const BOT_SLOTS: GearSlot[] = ['weapon', 'helm', 'chest', 'boots'];
/** A bot defense built from the shared engine: a starter-style squad whose level, stars and gear grow with the rating. */
export function botSnapshot(id: string, heroes: HeroDef[]): ArenaSnapshot {
  const rating = botRatingOf(id);
  const ids = pickStarterSquad(heroes, mulberry32(hashSeed('arena-bot', id)));
  const level = BOT_CURVE.level(rating), stars = BOT_CURVE.stars(rating), g = BOT_CURVE.gear(rating);
  const rng = mulberry32(hashSeed('arena-bot-gear', id));
  const gear: GearItem[] = [];
  const list: HeroInstance[] = ids.map((defId, i) => {
    const equipment: HeroInstance['equipment'] = {};
    if (g) for (const slot of BOT_SLOTS) {
      const piece = rollGear(slot, g.rarity, rng, `bot_g${i}_${slot}`, ['ember_forged', 'tidal_veil', 'wild_thorn', 'hollow_mask'][i % 4]);
      gear.push({ ...piece, level: Math.min(g.level, GEAR_LEVEL_CAP[g.rarity]) }); equipment[slot] = piece.uid;
    }
    return { uid: `bot_h${i + 1}`, defId, level, stars, xp: 0, ascension: level > 50 ? 1 : 0, equipment, acquiredAt: 0 };
  });
  return { squad: list.map((h) => h.uid), heroes: list, gear };
}

// ---------------------------------------------------------------- the fight
const inv = (x: number): number => (x > 1 ? x * 100 : x);
/** A defender hero as an enemy unit whose stats are exactly the hero's final stats (level, stars, gear and bonds already applied). */
export function defenderSpec(m: SquadMember): EnemySpec {
  const f: Stats = computeStats(m.def, m.inst, m.gear ?? [], m.bonds);
  const def: EnemyDef = { id: `arena_${m.def.id}`, name: m.def.name, element: m.def.element, role: m.def.role, skills: m.def.skills, art: m.def.art,
    base: { hp: f.hp, atk: f.atk, def: f.def, spd: f.spd, critRate: f.critRate, critDmg: f.critDmg, res: inv(f.res), acc: inv(f.acc) } };
  return { def, level: 1, stars: 1 };
}
export interface ArenaOutcome { victory: boolean; turns: number; battle: Battle }
/** Replays one auto-resolved attack. The attacker wins by defeating every defender before the turn limit. Deterministic in (snapshots, seed). */
export function arenaFight(attacker: ArenaSnapshot, defender: ArenaSnapshot, seed: number, c: ReplayContent): ArenaOutcome {
  const a = snapshotMembers(attacker, c), d = snapshotMembers(defender, c);
  const b = createBattle(a, [d.map(defenderSpec)], { rng: mulberry32(seed), auto: true, maxTurns: ARENA_MAX_TURNS });
  let guard = 0;
  while (b.state === 'running' && guard++ < 100_000) stepTurn(b);
  const r = getResult(b);
  return { victory: r.victory, turns: b.turn, battle: b };
}

// ---------------------------------------------------------------- reward mail validation (client side)
export const ARENA_WEEK_MAIL = 'arena:', ARENA_DAY_MAIL = 'arena_day:';
export const arenaWeekMailId = (week: number, account: string): string => `${ARENA_WEEK_MAIL}${week}:${account}`;
export const arenaDayMailId = (day: number, account: string): string => `${ARENA_DAY_MAIL}${day}:${account}`;
/** Arena mail must pay exactly a published weekly tier, or a gold-only daily amount the win rules can produce. */
export function isArenaReward(mailId: string, r: Reward | undefined): boolean {
  if (!r) return false;
  const s = JSON.stringify(r.items);
  if (mailId.startsWith(ARENA_WEEK_MAIL)) return ARENA_TIERS.some((t) => JSON.stringify(t.reward) === s);
  if (mailId.startsWith(ARENA_DAY_MAIL)) {
    if (r.items.length !== 1 || r.items[0]!.kind !== 'gold') return false;
    const gold = (r.items[0] as { amount: number }).amount;
    for (let p = 0; p <= ARENA_ATTACKS_PER_DAY; p++) for (let bt = 0; p + bt <= ARENA_ATTACKS_PER_DAY; bt++) if (arenaDayGold(p, bt) === gold && gold > 0) return true;
    return false;
  }
  return false;
}
