import { describe, expect, it } from 'vitest';
import { bearer, makeApp, registerUser, seedAuth, type TestApp } from './helpers';
import { Sim } from './sim';
import { CONTENT } from '../src/content';
import {
  ARENA_ATTACKS_PER_DAY, ARENA_BOT_WIN_K, ARENA_K, ARENA_SEED_TTL_MS, ARENA_TIERS, ARENA_UNLOCK_STAGE, applyDelta, arenaDayGold, arenaFight, arenaWeek, arenaWeekStart, attackerDelta, botId, botSnapshot,
  defenderDelta, eloExpected, isArenaReward, ratingAtWeek, softReset, tierFor, type ArenaSnapshot,
} from '../../src/engine/arena';
import { addMail, claimMail } from '../../src/engine/mail';
import { mulberry32 } from '../../src/core/rng';
import { DAY_MS } from '../../src/engine/rewards';
import { diffProtected } from '../../src/engine/ledgerGuard';
import type { PlayerSave } from '../../src/core/types';

const REPLAY = { heroes: CONTENT.heroes, enemies: CONTENT.enemies, bonds: CONTENT.bonds };
const MON = Date.UTC(2026, 11, 7, 12);              // a Monday noon
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-a1a1-b2b2-c3c3-d4d4d4d4d4d4`;

interface P { id: string; token: string; h: Record<string, string>; sim: Sim; save: PlayerSave }
/** A registered player whose server-side state is a chosen squad, with Arena unlocked (fixture seeding, like the boss tests). */
async function player(app: TestApp, name: string, level = 20, stars = 2, unlock = true): Promise<P> {
  const sim = new Sim(newId(), MON);
  const r = await registerUser(app, `${name.toLowerCase()}${n}@example.com`, { displayName: name, guestSave: sim.save });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  sim.save = { ...sim.save, heroes: sim.save.heroes.map((h) => ({ ...h, level, stars, ascension: level > 50 ? 1 : 0 })), progress: { ...sim.save.progress, chapterUnlocked: 4, clearedStages: unlock ? { [ARENA_UNLOCK_STAGE]: 3 } : {} } };
  seedAuth(app, sim.save);
  return { id: sim.id, token: r.token, h: bearer(r.token), sim, save: sim.save };
}
const call = (app: TestApp, p: P, method: string, path: string, body?: unknown) => app.call(method, path, body, p.h);
const offers = async (app: TestApp, p: P) => (await call(app, p, 'GET', '/v1/arena/opponents')).body.opponents as { id: string; bot: boolean; name: string; rating: number }[];
const start = (app: TestApp, p: P, opponent: string, squad = p.save.squad) => call(app, p, 'POST', '/v1/arena/start', { opponent, squad });
const finish = (app: TestApp, p: P, seed: unknown, extra: Record<string, unknown> = {}) => call(app, p, 'POST', '/v1/arena/finish', { seed, ...extra });
const raw = (app: TestApp) => (app.env.DB as any).raw;
/** Opens Arena for a player (creates the default defense) without drawing today's opponent list. */
const open = (app: TestApp, p: P) => call(app, p, 'PUT', '/v1/arena/defense', { squad: p.save.squad });
const me = async (app: TestApp, p: P) => (await call(app, p, 'GET', '/v1/arena/me')).body;

describe('rating math', () => {
  it('Elo: even match moves 16, upsets move more, and the bot rule halves a win over a bot', () => {
    expect(eloExpected(1000, 1000)).toBe(0.5);
    expect(attackerDelta(1000, 1000, true, false)).toBe(ARENA_K / 2); expect(attackerDelta(1000, 1000, false, false)).toBe(-ARENA_K / 2);
    expect(attackerDelta(1000, 1400, true, false)).toBeGreaterThan(attackerDelta(1000, 1000, true, false));    // beating a stronger player pays more
    expect(attackerDelta(1400, 1000, true, false)).toBeLessThan(attackerDelta(1000, 1000, true, false));
    expect(attackerDelta(1000, 1000, true, true)).toBe(ARENA_BOT_WIN_K / 2);                                    // a bot win: half as far
    expect(attackerDelta(1000, 1000, false, true)).toBe(-ARENA_K / 2);                                          // a bot loss: full
    expect(defenderDelta(16, false)).toBe(-8); expect(defenderDelta(-16, false)).toBe(8); expect(defenderDelta(16, true)).toBe(0);
  });
  it('the floor is 0 and tiers follow the rating', () => {
    expect(applyDelta(5, -16)).toBe(0); expect(applyDelta(1000, 16)).toBe(1016);
    expect(tierFor(0).name).toBe('Bronze'); expect(tierFor(1000).name).toBe('Bronze'); expect(tierFor(1100).name).toBe('Silver');
    expect(tierFor(1300).name).toBe('Gold'); expect(tierFor(1500).name).toBe('Platinum'); expect(tierFor(2500).name).toBe('Ember');
    expect(ARENA_TIERS.map((t) => t.name)).toEqual(['Bronze', 'Silver', 'Gold', 'Platinum', 'Ember']);
  });
  it('weeks start Monday 00:00 UTC and ratings soft-reset halfway to 1000', () => {
    expect(new Date(arenaWeekStart(arenaWeek(MON))).getUTCDay()).toBe(1);
    expect(arenaWeek(Date.UTC(2026, 11, 6, 23, 59))).toBe(arenaWeek(MON) - 1);                                  // Sunday night is last week
    expect(arenaWeek(Date.UTC(2026, 11, 7, 0, 0))).toBe(arenaWeek(MON));
    expect(softReset(1400)).toBe(1200); expect(softReset(600)).toBe(800); expect(softReset(1000)).toBe(1000); expect(softReset(0)).toBe(500);
    expect(ratingAtWeek(1400, 5, 7)).toBe(1100);                                                                 // two weeks: twice
  });
  it('daily gold: players pay more than bots; only combinations the rules can produce are valid rewards', () => {
    expect(arenaDayGold(2, 1)).toBe(3500);
    expect(isArenaReward('arena_day:1:a', { items: [{ kind: 'gold', amount: 3500 }] })).toBe(true);
    expect(isArenaReward('arena_day:1:a', { items: [{ kind: 'gold', amount: 999_999 }] })).toBe(false);
    expect(isArenaReward('arena_day:1:a', { items: [{ kind: 'diamonds', amount: 5 }] })).toBe(false);
    expect(isArenaReward('arena:1:a', { items: ARENA_TIERS[2]!.reward })).toBe(true);
    expect(isArenaReward('arena:1:a', { items: [{ kind: 'diamonds', amount: 9999 }] })).toBe(false);
  });
});

describe('unlock and defense', () => {
  it('is locked until the server\'s record shows 3-5 cleared', async () => {
    const app = makeApp(MON); const p = await player(app, 'Newbie', 5, 1, false);
    const m = await me(app, p);
    expect(m.unlocked).toBe(false); expect(m.unlockStage).toBe(ARENA_UNLOCK_STAGE);
    expect((await call(app, p, 'GET', '/v1/arena/opponents')).status).toBe(403);
    expect((await start(app, p, 'bot:1000')).body.error).toBe('arena_locked');
    expect((await call(app, p, 'PUT', '/v1/arena/defense', { squad: p.save.squad })).status).toBe(403);
  });
  it('unlocking gives a default defense from the current squad; setting one freezes the server\'s state at that moment', async () => {
    const app = makeApp(MON); const p = await player(app, 'Warden', 20, 2);
    const m = await me(app, p);
    expect(m.unlocked).toBe(true); expect(m.rating).toBe(1000); expect(m.defense.squad).toEqual(p.save.squad);
    expect(m.defense.heroes[0].level).toBe(20);
    seedAuth(app, { ...p.save, heroes: p.save.heroes.map((h) => ({ ...h, level: 40 })) });                      // the hero levels up afterwards...
    expect((await me(app, p)).defense.heroes[0].level).toBe(20);                                                // ...but the defense others fight is unchanged
    const set = await call(app, p, 'PUT', '/v1/arena/defense', { squad: p.save.squad.slice(0, 2) });
    expect(set.body.defense.squad).toHaveLength(2); expect(set.body.defense.heroes[0].level).toBe(40);          // frozen anew, from the ledger state now
    expect((await call(app, p, 'PUT', '/v1/arena/defense', { squad: ['h_nobody'] })).body.error).toBe('invalid_squad');
    expect((await call(app, p, 'PUT', '/v1/arena/defense', { squad: [] })).body.error).toBe('invalid_squad');
  });
  it('a defense cannot hold heroes the server does not say the player has', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice'); const b = await player(app, 'Bobby');
    await me(app, a);
    expect((await call(app, a, 'PUT', '/v1/arena/defense', { squad: b.save.squad.map((u) => `${u}x`) })).status).toBe(400);
  });
});

describe('attacks: the server decides', () => {
  it('a win and a loss are decided by the replay of the locked snapshots, and rating moves by Elo', async () => {
    const app = makeApp(MON); const strong = await player(app, 'Strong', 55, 5), weak = await player(app, 'Weakling', 5, 1);
    await open(app, strong); await open(app, weak);                                                             // both have a defense before any list is drawn
    const o1 = (await offers(app, strong)).find((o) => !o.bot)!;
    const s1 = await start(app, strong, o1.id);
    expect(s1.status).toBe(200);
    const f1 = await finish(app, strong, s1.body.seed);
    expect(f1.body.result).toBe('win'); expect(f1.body.delta).toBe(16); expect(f1.body.rating).toBe(1016);
    expect((await me(app, weak)).rating).toBe(992);                                                             // the defender moves half as far
    const o2 = (await offers(app, weak)).find((o) => !o.bot)!;
    expect(o2.id).toBe(strong.id);
    const s2 = await start(app, weak, strong.id);
    const f2 = await finish(app, weak, s2.body.seed);
    expect(f2.body.result).toBe('loss'); expect(f2.body.delta).toBeLessThan(0);
  });

  it('the result is exactly what the shared engine replays from the locked snapshots (so the app can animate the same fight)', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 30, 3), b = await player(app, 'Bobby', 30, 3);
    await me(app, b);
    const s = await start(app, a, b.id);
    const local = arenaFight(s.body.attacker as ArenaSnapshot, s.body.defender as ArenaSnapshot, s.body.seed, REPLAY);
    const f = await finish(app, a, s.body.seed);
    expect(f.body.result).toBe(local.victory ? 'win' : 'loss'); expect(f.body.turns).toBe(local.turns);
  });

  it('a forged result in the request is ignored', async () => {
    const app = makeApp(MON); const weak = await player(app, 'Weakling', 5, 1), strong = await player(app, 'Strong', 55, 5);
    await me(app, strong);
    const s = await start(app, weak, strong.id);
    const f = await finish(app, weak, s.body.seed, { result: 'win', delta: 500, rating: 3000, victory: true, turns: 1 });
    expect(f.body.result).toBe('loss'); expect(f.body.rating).toBeLessThan(1000);
    expect((await me(app, weak)).rating).toBe(f.body.rating);
  });

  it('a seed works once', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice'); const b = await player(app, 'Bobby'); await me(app, b);
    const s = await start(app, a, b.id);
    expect((await finish(app, a, s.body.seed)).status).toBe(200);
    const again = await finish(app, a, s.body.seed);
    expect(again.status).toBe(409); expect(again.body.error).toBe('seed_used');
    const s2 = await start(app, a, b.id);
    const [x, y] = await Promise.all([finish(app, a, s2.body.seed), finish(app, a, s2.body.seed)]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);                                                    // racing submissions: one wins
  });

  it('another player\'s seed and a made-up seed are refused', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice'); const b = await player(app, 'Bobby'); const c = await player(app, 'Cathy'); await me(app, b);
    const s = await start(app, a, b.id);
    expect((await finish(app, c, s.body.seed)).body.error).toBe('invalid_seed');
    expect((await finish(app, b, s.body.seed)).body.error).toBe('invalid_seed');
    expect((await finish(app, a, 1234567)).body.error).toBe('invalid_seed');
    expect((await finish(app, a, 'x')).body.error).toBe('invalid_submission');
    expect((await app.call('POST', '/v1/arena/finish', { seed: 1 })).status).toBe(401);
    expect((await finish(app, a, s.body.seed)).status).toBe(200);                                               // the owner still can
  });

  it('the squad changed after start does not matter: the replay uses the locked attacker snapshot and ignores a squad in the finish request', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 10, 1), b = await player(app, 'Bobby', 30, 3); await me(app, b);
    const squadA = a.save.squad.slice(0, 2);
    const s = await start(app, a, b.id, squadA);
    expect(s.body.attacker.squad).toEqual(squadA);
    seedAuth(app, { ...a.save, heroes: a.save.heroes.map((h) => ({ ...h, level: 60, stars: 6, ascension: 1 })) });   // levels up hugely after the start
    const f = await finish(app, a, s.body.seed, { squad: a.save.squad, heroes: [] });
    const local = arenaFight(s.body.attacker as ArenaSnapshot, s.body.defender as ArenaSnapshot, s.body.seed, REPLAY);
    expect(f.body.result).toBe(local.victory ? 'win' : 'loss'); expect(f.body.turns).toBe(local.turns);
    expect(s.body.attacker.heroes[0].level).toBe(10);
  });

  it('a defense edited mid-fight does not change the fight', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 30, 3), b = await player(app, 'Bobby', 30, 3); await me(app, b);
    const s = await start(app, a, b.id);
    seedAuth(app, { ...b.save, heroes: b.save.heroes.map((h) => ({ ...h, level: 60, stars: 6, ascension: 1 })) });
    expect((await call(app, b, 'PUT', '/v1/arena/defense', { squad: b.save.squad.slice(0, 1) })).status).toBe(200);   // B swaps in a new defense
    const f = await finish(app, a, s.body.seed);
    const local = arenaFight(s.body.attacker as ArenaSnapshot, s.body.defender as ArenaSnapshot, s.body.seed, REPLAY);
    expect(s.body.defender.heroes[0].level).toBe(30);
    expect(f.body.result).toBe(local.victory ? 'win' : 'loss'); expect(f.body.turns).toBe(local.turns);
  });

  it('the same player twice a day, never a third time; a sixth attack is refused', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 55, 5), b = await player(app, 'Bobby', 5, 1); await me(app, b);
    const list = await offers(app, a);
    expect(list.filter((o) => o.bot)).toHaveLength(2); expect(list[0]!.id).toBe(b.id);                           // the real player first, bots fill the rest
    for (let i = 0; i < 2; i++) expect((await finish(app, a, (await start(app, a, b.id)).body.seed)).status).toBe(200);
    const third = await start(app, a, b.id);
    expect(third.status).toBe(409); expect(third.body.error).toBe('opponent_limit');
    const botA = list[1]!.id, botB = list[2]!.id;
    for (const id of [botA, botA, botB]) expect((await start(app, a, id)).status).toBe(200);                    // 5 attacks used
    expect((await me(app, a)).attacksLeft).toBe(0);
    const sixth = await start(app, a, botB);
    expect(sixth.status).toBe(409); expect(sixth.body.error).toBe('no_attacks_left');
    app.clock.t += DAY_MS; expect((await me(app, a)).attacksLeft).toBe(ARENA_ATTACKS_PER_DAY);                  // the next UTC day refills
  });

  it('only opponents on today\'s list can be attacked, not yourself', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice'); const b = await player(app, 'Bobby'); await me(app, b);
    const c = await player(app, 'Cathy'); await me(app, c);
    const listed = (await offers(app, a)).map((o) => o.id);
    const notListed = [b.id, c.id].find((id) => !listed.includes(id)) ?? 'bot:5000';
    expect((await start(app, a, notListed)).body.error).toBe('not_offered');
    expect((await start(app, a, a.id)).body.error).toBe('invalid_opponent');
    expect((await start(app, a, listed[0]!, ['h_nobody'])).body.error).toBe('invalid_squad');
  });

  it('seeds last 30 minutes, and an attack left unfinished counts as a loss (no peeking and walking away)', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 55, 5); await me(app, a);
    const bot = (await offers(app, a))[0]!.id;
    const s1 = await start(app, a, bot), s2 = await start(app, a, bot);
    app.clock.t += ARENA_SEED_TTL_MS - 1000;
    expect((await finish(app, a, s1.body.seed)).status).toBe(200);                                              // 29:59: still fine
    const before = (await me(app, a)).rating;
    app.clock.t += 2000;
    const late = await finish(app, a, s2.body.seed);
    expect(late.status).toBe(410); expect(late.body.error).toBe('seed_expired');
    expect((await me(app, a)).rating).toBeLessThan(before);                                                     // the abandoned attack was a loss
    expect(raw(app).prepare('SELECT forfeit FROM arena_attacks WHERE seed = ?').get(s2.body.seed).forfeit).toBe(1);
  });

  it('defenders get a short log of who attacked and how it went', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 55, 5), b = await player(app, 'Bobby', 5, 1); await me(app, b);
    await finish(app, a, (await start(app, a, b.id)).body.seed);
    const log = (await me(app, b)).log;
    expect(log).toHaveLength(1); expect(log[0]).toMatchObject({ attacker: 'Alice', result: 'lost', ratingChange: -8, forfeit: false });
  });
});

describe('matchmaking and bots', () => {
  it('with nobody else around, 3 clearly marked bots near the rating fill the list; bots never change rating', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 55, 5);
    const list = await offers(app, a);
    expect(list).toHaveLength(3); expect(list.every((o) => o.bot)).toBe(true);
    expect(list.every((o) => o.id.startsWith('bot:') && Math.abs(o.rating - 1000) <= 100)).toBe(true);
    expect(new Set(list.map((o) => o.id)).size).toBe(3);
    const s = await start(app, a, list[0]!.id);
    expect(s.body.opponent.bot).toBe(true);
    const f = await finish(app, a, s.body.seed);
    expect(f.body.bot).toBe(true);
    expect(raw(app).prepare('SELECT COUNT(*) n FROM arena_ratings').get().n).toBe(1);                           // only the attacker has a rating row
  });
  it('a win over a bot gives half the rating; bot defenses are built from the shared engine and grow with the rating', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 60, 6); await me(app, a);
    const opp = (await offers(app, a))[1]!;
    const f = await finish(app, a, (await start(app, a, opp.id)).body.seed);
    expect(f.body.result).toBe('win'); expect(f.body.delta).toBe(attackerDelta(1000, opp.rating, true, true)); expect(f.body.delta).toBeLessThanOrEqual(ARENA_BOT_WIN_K);
    const lo = botSnapshot(botId(900), CONTENT.heroes), hi = botSnapshot(botId(1800), CONTENT.heroes);
    expect(lo.heroes).toHaveLength(4); expect(hi.heroes[0]!.level).toBeGreaterThan(lo.heroes[0]!.level);
    expect(botSnapshot(botId(900), CONTENT.heroes)).toEqual(lo);                                                 // deterministic
  });
  it('real players come first when they are near; the free refresh works once a day and the list changes', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice'); const b = await player(app, 'Bobby'); await me(app, b);
    const first = await offers(app, a);
    expect(first[0]!.id).toBe(b.id); expect(first[0]!.bot).toBe(false);
    const r = await call(app, a, 'POST', '/v1/arena/refresh');
    expect(r.status).toBe(200); expect(r.body.refreshAvailable).toBe(false);
    expect(r.body.opponents.map((o: any) => o.id)).not.toEqual(first.map((o) => o.id));
    expect((await call(app, a, 'POST', '/v1/arena/refresh')).body.error).toBe('refresh_used');
    expect((await offers(app, a)).map((o) => o.id)).toEqual(r.body.opponents.map((o: any) => o.id));          // the new list sticks
    expect((await start(app, a, first[0]!.id)).body.error).toBe('not_offered');                                 // the old list is gone
    app.clock.t += DAY_MS;
    expect((await call(app, a, 'POST', '/v1/arena/refresh')).status).toBe(200);                                 // a new day, a new refresh
  });
});

describe('weekly tiers, reset and rewards', () => {
  const win = async (app: TestApp, a: P, times: number) => { for (let i = 0; i < times; i++) { const list = await offers(app, a); const s = await start(app, a, list.find((o) => o.bot && true)?.id ?? list[0]!.id); await finish(app, a, s.body.seed); } };
  const mailOf = async (app: TestApp, p: P, prefix = 'arena') => ((await call(app, p, 'GET', '/v1/mail')).body.messages as any[]).filter((m) => m.id.startsWith(prefix));

  it('soft-resets the rating on Monday, and the board only shows this week\'s participants', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 60, 6);
    await win(app, a, 3);
    const r0 = (await me(app, a)).rating;
    expect(r0).toBeGreaterThan(1000);
    const board = (await call(app, a, 'GET', '/v1/arena/leaderboard')).body;
    expect(board.top).toHaveLength(1); expect(board.top[0]).toMatchObject({ name: 'Alice', you: true, rank: 1 });
    app.clock.t += 7 * DAY_MS;                                                                                   // next Monday
    const m = await me(app, a);
    expect(m.rating).toBe(softReset(r0)); expect(m.wins).toBe(0);
    expect((await call(app, a, 'GET', '/v1/arena/leaderboard')).body.top).toHaveLength(0);                       // no attacks yet this week
  });

  it('rewards are off by default: the week closes with no mail', async () => {
    const app = makeApp(MON); const a = await player(app, 'Alice', 60, 6);
    await win(app, a, 2);
    app.clock.t += 7 * DAY_MS + ARENA_SEED_TTL_MS + 1000;
    expect(await mailOf(app, a)).toEqual([]);
    expect(raw(app).prepare("SELECT COUNT(*) n FROM arena_payouts WHERE kind = 'week' AND key = ?").get(arenaWeek(MON)).n).toBe(1);
    app.env.ARENA_REWARDS = '1';
    expect(await mailOf(app, a)).toEqual([]);                                                                    // switching on later never pays the past
  });

  it('turning rewards on never pays weeks or days that closed before, even a backlog nobody had closed yet', async () => {
    const app = makeApp(MON);                                                                                    // rewards are "0": nothing runs the closing logic
    const a = await player(app, 'Alice', 60, 6);
    await win(app, a, 3);
    app.clock.t += 14 * DAY_MS + ARENA_SEED_TTL_MS + 1000;                                                       // two weeks pass with no arena traffic at all
    app.env.ARENA_REWARDS = '1';                                                                                 // the owner switches rewards on
    expect(await mailOf(app, a)).toEqual([]);                                                                    // the old weeks and days stay unpaid
    await win(app, a, 2);
    app.clock.t += 7 * DAY_MS + ARENA_SEED_TTL_MS + 1000;
    expect((await mailOf(app, a, 'arena:')).length).toBe(1);                                                     // the first week that closes after the switch is paid
  });

  it('with rewards on: weekly tier mail by final rating for participants only, paid once, 30 minutes after Monday', async () => {
    const app = makeApp(MON); app.env.ARENA_REWARDS = '1';
    const a = await player(app, 'Alice', 60, 6), idle = await player(app, 'Idler', 5, 1), d = await player(app, 'Defender', 5, 1);
    await me(app, idle); await me(app, d);
    await win(app, a, 3);
    raw(app).prepare('UPDATE arena_ratings SET rating = 1320 WHERE account_id = ?').run(a.id);                   // finishes the week in Gold
    app.clock.t = arenaWeekStart(arenaWeek(MON) + 1) + 10 * 60_000;                                              // Monday 00:10: the week is not closed yet
    expect(await mailOf(app, a, 'arena:')).toEqual([]);
    app.clock.t += 21 * 60_000;                                                                                  // 00:31
    const mail = await mailOf(app, a, 'arena:');
    const week = mail[0]!;
    expect(week.title).toContain('Gold'); expect(week.reward.items).toEqual(ARENA_TIERS[2]!.reward);
    expect(isArenaReward(week.id, week.reward)).toBe(true);
    expect(await mailOf(app, idle)).toEqual([]);                                                                 // never attacked: nothing
    expect(await mailOf(app, d)).toEqual([]);                                                                    // only defended: nothing
    expect(await mailOf(app, a, 'arena:')).toHaveLength(1);                                                      // not twice
  });

  it('daily win gold: more for a player win than a bot win, paid next day', async () => {
    const app = makeApp(MON); app.env.ARENA_REWARDS = '1';
    const a = await player(app, 'Alice', 60, 6), b = await player(app, 'Bobby', 5, 1); await me(app, b);
    const list = await offers(app, a);
    const real = list.find((o) => !o.bot)!, bot = list.find((o) => o.bot)!;
    await finish(app, a, (await start(app, a, real.id)).body.seed);
    await finish(app, a, (await start(app, a, bot.id)).body.seed);
    app.clock.t += DAY_MS + ARENA_SEED_TTL_MS + 1000;
    const daily = (await mailOf(app, a)).find((m) => m.id.startsWith('arena_day:'))!;
    expect(daily.reward.items).toEqual([{ kind: 'gold', amount: 1500 + 500 }]);
    expect(isArenaReward(daily.id, daily.reward)).toBe(true);
  });

  it('a forged arena reward mail cannot be claimed on the client', () => {
    const sim = new Sim(newId(), MON);
    const forged = { id: 'arena:1:forged', title: 'x', body: 'x', sentAt: 1, reward: { items: [{ kind: 'diamonds' as const, amount: 99_999 }] }, source: 'server' as const };
    const r = claimMail(addMail(sim.save, forged), forged.id, mulberry32(1), MON);
    expect(r.ok).toBe(false);
    const day = { ...forged, id: 'arena_day:1:forged', reward: { items: [{ kind: 'gold' as const, amount: 5_000_000 }] } };
    expect(claimMail(addMail(sim.save, day), day.id, mulberry32(1), MON).ok).toBe(false);
  });

  it('an arena reward is claimed through the ledger and the server\'s record matches', async () => {
    const app = makeApp(MON); app.env.ARENA_REWARDS = '1';
    const a = await player(app, 'Alice', 60, 6);
    const b = await player(app, 'Bobby', 5, 1); await me(app, b);
    const real = (await offers(app, a)).find((o) => !o.bot)!;
    await finish(app, a, (await start(app, a, real.id)).body.seed);
    app.clock.t += DAY_MS + ARENA_SEED_TTL_MS + 1000;
    const mail = (await mailOf(app, a)).find((m) => m.id.startsWith('arena_day:'))!;
    a.sim.save = a.save; a.sim.at(app.clock.t);
    a.sim.save = addMail(a.sim.save, { ...mail, source: 'server' });
    const before = a.sim.save.currencies.gold;
    a.sim.do((e, s) => e.claimMail(s, mail.id));
    expect(a.sim.save.currencies.gold).toBe(before + 1500);
    const r = await app.call('POST', '/v1/economy/claim', { txns: a.sim.txns }, a.h);
    expect(r.body.rejected).toBeNull();
    expect(r.body.save.currencies.gold).toBe(a.sim.save.currencies.gold);
  });
});

describe('weekly leaderboard', () => {
  it('top 100 plus your own rank, with display names', async () => {
    const app = makeApp(MON); const a = await player(app, 'Midfield', 60, 6);
    await finish(app, a, (await start(app, a, (await offers(app, a))[0]!.id)).body.seed);
    const week = arenaWeek(MON), db = raw(app);
    for (let i = 0; i < 150; i++) {
      const id = `acc_c${String(i).padStart(7, '0')}-aaaa-bbbb-cccc-dddddddddddd`;
      db.prepare('INSERT INTO accounts (account_id, email, guest, created_at, display_name) VALUES (?, ?, 0, 0, ?)').run(id, `bot${i}@example.com`, `Rival${i}`);
      db.prepare('INSERT INTO arena_ratings (account_id, rating, week, wins, losses, updated_at) VALUES (?, ?, ?, 3, 2, ?)').run(id, 1100 + i, week, MON);
    }
    db.prepare('INSERT INTO accounts (account_id, email, guest, created_at, display_name) VALUES (?, ?, 0, 0, ?)').run('acc_idle0000-aaaa-bbbb-cccc-dddddddddddd', 'idle@example.com', 'Idle');
    db.prepare('INSERT INTO arena_ratings (account_id, rating, week, wins, losses, updated_at) VALUES (?, 3000, ?, 0, 0, ?)').run('acc_idle0000-aaaa-bbbb-cccc-dddddddddddd', week, MON);   // no attacks: not on the board
    const g = (await call(app, a, 'GET', '/v1/arena/leaderboard')).body;
    expect(g.top).toHaveLength(100); expect(g.top[0]).toMatchObject({ rank: 1, name: 'Rival149', rating: 1249, tier: 'Silver' });
    expect(g.top.some((r: any) => r.you)).toBe(false);
    expect(g.me).toMatchObject({ rank: 151, name: 'Midfield' }); expect(g.total).toBe(151);
    expect((await app.call('GET', '/v1/arena/leaderboard')).body.me).toBeNull();                                // anonymous callers get the top only
  });
});
