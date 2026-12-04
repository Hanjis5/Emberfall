import { hashSeed } from '../../src/core/rng';
import type { PlayerSave } from '../../src/core/types';
import {
  ARENA_ATTACKS_PER_DAY, ARENA_BOARD_TOP, ARENA_OFFERS, ARENA_SAME_OPPONENT_PER_DAY, ARENA_SEED_TTL_MS, ARENA_START_RATING, ARENA_TIERS, ARENA_UNLOCK_STAGE, ARENA_WIN_GOLD,
  applyDelta, arenaFight, arenaUnlocked, arenaWeek, arenaWeekEnd, attackerDelta, botId, botName, botRatingOf, botSnapshot, defenderDelta, isBotId, ratingAtWeek, snapshotPower,
  takeSnapshot, tierFor, weekLabel, type ArenaSnapshot,
} from '../../src/engine/arena';
import { utcDay } from '../../src/engine/leaderboard';
import { authenticate } from './auth';
import { CONTENT } from './content';
import type { Env } from './env';
import { ensureAuth } from './economy';
import { loadAuth } from './ledger';
import { DAY_MS, err, json, now, readJson } from './util';

const KEEP_DAYS = 7, KEEP_WEEKS = 4;
const REPLAY = { heroes: CONTENT.heroes, enemies: CONTENT.enemies, bonds: CONTENT.bonds };

const validSquad = (v: unknown): v is string[] => Array.isArray(v) && v.length >= 1 && v.length <= 4 && new Set(v).size === v.length && v.every((x) => typeof x === 'string' && x.length <= 64);
const rewardsOn = (env: Env): boolean => env.ARENA_REWARDS === '1';

// ---------------------------------------------------------------- ratings (lazy weekly rollover)
interface RatingRow { rating: number; week: number; wins: number; losses: number; updated_at: number }
async function ensureRating(env: Env, id: string): Promise<RatingRow> {
  const t = now(env), week = arenaWeek(t);
  const row = await env.DB.prepare('SELECT rating, week, wins, losses, updated_at FROM arena_ratings WHERE account_id = ?').bind(id).first<RatingRow>();
  if (!row) {
    await env.DB.prepare('INSERT INTO arena_ratings (account_id, rating, week, wins, losses, updated_at) VALUES (?, ?, ?, 0, 0, ?)').bind(id, ARENA_START_RATING, week, t).run();
    return { rating: ARENA_START_RATING, week, wins: 0, losses: 0, updated_at: t };
  }
  if (row.week >= week) return row;
  if (row.wins + row.losses > 0) await env.DB.prepare('INSERT OR IGNORE INTO arena_week_final (week, account_id, rating) VALUES (?, ?, ?)').bind(row.week, id, row.rating).run();   // keep last week's final rating for the reward
  const rating = ratingAtWeek(row.rating, row.week, week);
  await env.DB.prepare('UPDATE arena_ratings SET rating = ?, week = ?, wins = 0, losses = 0, updated_at = ? WHERE account_id = ?').bind(rating, week, t, id).run();
  return { rating, week, wins: 0, losses: 0, updated_at: t };
}
const nameOf = async (env: Env, id: string): Promise<string> => isBotId(id) ? botName(id) : (await env.DB.prepare('SELECT display_name FROM accounts WHERE account_id = ?').bind(id).first<{ display_name: string | null }>())?.display_name ?? 'Lantern-Bearer';

// ---------------------------------------------------------------- applying a finished attack (win, loss, or forfeit)
interface AttackRow { id: number; attacker: string; defender: string; bot: number; day: number; seed: number; att_snapshot: string; def_snapshot: string; att_rating: number; def_rating: number; issued_at: number; expires_at: number; used_at: number | null }
async function applyResult(env: Env, a: AttackRow, win: boolean, forfeit: boolean, at: number): Promise<{ deltaAtt: number; deltaDef: number; rating: number }> {
  const bot = !!a.bot;
  const dAtt = attackerDelta(a.att_rating, a.def_rating, win, bot), dDef = defenderDelta(dAtt, bot);
  const att = await ensureRating(env, a.attacker);
  const rating = applyDelta(att.rating, dAtt);
  await env.DB.prepare(`UPDATE arena_ratings SET rating = ?, ${win ? 'wins' : 'losses'} = ${win ? 'wins' : 'losses'} + 1, updated_at = ? WHERE account_id = ?`).bind(rating, at, a.attacker).run();
  if (!bot) {
    const def = await ensureRating(env, a.defender);
    await env.DB.prepare('UPDATE arena_ratings SET rating = ? WHERE account_id = ?').bind(applyDelta(def.rating, dDef), a.defender).run();
  }
  await env.DB.prepare('UPDATE arena_attacks SET used_at = ?, result = ?, delta_att = ?, delta_def = ?, forfeit = ? WHERE id = ?').bind(at, win ? 'win' : 'loss', dAtt, dDef, forfeit ? 1 : 0, a.id).run();
  return { deltaAtt: dAtt, deltaDef: dDef, rating };
}

/** An attack that was started but never finished counts as a loss when its 30 minutes run out, so abandoning a fight you can see you would lose gains nothing. */
async function settleForfeits(env: Env): Promise<void> {
  const t = now(env);
  const rows = await env.DB.prepare('SELECT id, attacker, defender, bot, day, seed, att_snapshot, def_snapshot, att_rating, def_rating, issued_at, expires_at, used_at FROM arena_attacks WHERE used_at IS NULL AND expires_at <= ? LIMIT 50').bind(t).all<AttackRow>();
  for (const a of rows.results) {
    const claim = await env.DB.prepare('UPDATE arena_attacks SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(a.expires_at, a.id).run() as { meta?: { changes?: number } };
    if (claim.meta?.changes !== 0) await applyResult(env, a, false, true, a.expires_at);
  }
}

// ---------------------------------------------------------------- closing days and weeks (lazy; no cron needed)
export async function finalizeArena(env: Env): Promise<void> {
  await settleForfeits(env);
  const t = now(env), pay = rewardsOn(env);
  // The first time rewards are on, remember where "now" is. Anything that closed before that is never paid, even a backlog nobody had closed yet.
  const marker = async (kind: string, key: number): Promise<number | null> => {
    const m = await env.DB.prepare('SELECT key FROM arena_payouts WHERE kind = ?').bind(kind).first<{ key: number }>();
    if (m) return m.key;
    if (!pay) return null;
    await env.DB.prepare('INSERT OR IGNORE INTO arena_payouts (kind, key, players, finalized_at) VALUES (?, ?, 0, ?)').bind(kind, key, t).run();
    return key;
  };
  const dayMark = await marker('rewards_from_day', utcDay(t - ARENA_SEED_TTL_MS)), weekMark = await marker('rewards_from_week', arenaWeek(t - ARENA_SEED_TTL_MS));
  // days: close 30 minutes after midnight so fights begun before it can still finish
  const today = utcDay(t - ARENA_SEED_TTL_MS);
  const lastDay = (await env.DB.prepare("SELECT MAX(key) AS k FROM arena_payouts WHERE kind = 'day'").first<{ k: number | null }>())?.k ?? -1;
  for (let day = Math.max(lastDay + 1, today - KEEP_DAYS); day < today; day++) {
    const players = (await env.DB.prepare("SELECT COUNT(DISTINCT attacker) AS n FROM arena_attacks WHERE day = ? AND result = 'win'").bind(day).first<{ n: number }>())?.n ?? 0;
    if (players > 0 && pay && dayMark !== null && day >= dayMark) {
      const sentAt = (day + 1) * DAY_MS;
      await env.DB.prepare(`INSERT OR IGNORE INTO mail (id, account_id, title, body, reward, sent_at, expires_at)
        SELECT 'arena_day:' || ? || ':' || attacker, attacker, 'Arena victories',
          'Your Arena wins on ${new Date(day * DAY_MS).toISOString().slice(0, 10)}: ' || pw || ' against players, ' || bw || ' against bots.',
          '{"items":[{"kind":"gold","amount":' || (${ARENA_WIN_GOLD.player} * pw + ${ARENA_WIN_GOLD.bot} * bw) || '}]}', ${sentAt}, ${sentAt + 30 * DAY_MS}
        FROM (SELECT attacker, SUM(CASE WHEN bot = 0 THEN 1 ELSE 0 END) AS pw, SUM(CASE WHEN bot = 1 THEN 1 ELSE 0 END) AS bw FROM arena_attacks WHERE day = ? AND result = 'win' GROUP BY attacker)`).bind(day, day).run();
    }
    await env.DB.prepare("INSERT OR IGNORE INTO arena_payouts (kind, key, players, finalized_at) VALUES ('day', ?, ?, ?)").bind(day, players, t).run();
  }
  // weeks: close 30 minutes after Monday 00:00
  const curWeek = arenaWeek(t - ARENA_SEED_TTL_MS);
  const lastWeek = (await env.DB.prepare("SELECT MAX(key) AS k FROM arena_payouts WHERE kind = 'week'").first<{ k: number | null }>())?.k ?? -1;
  for (let week = Math.max(lastWeek + 1, curWeek - KEEP_WEEKS); week < curWeek; week++) {
    await env.DB.prepare('INSERT OR IGNORE INTO arena_week_final (week, account_id, rating) SELECT week, account_id, rating FROM arena_ratings WHERE week = ? AND wins + losses > 0').bind(week).run();
    const players = (await env.DB.prepare('SELECT COUNT(*) AS n FROM arena_week_final WHERE week = ?').bind(week).first<{ n: number }>())?.n ?? 0;
    if (players > 0 && pay && weekMark !== null && week >= weekMark) {
      const sentAt = arenaWeekEnd(week);
      const tierId = `CASE ${[...ARENA_TIERS].reverse().map((tr) => `WHEN rating >= ${tr.from} THEN '${tr.id}'`).join(' ')} END`;
      const by = (f: (tr: (typeof ARENA_TIERS)[number]) => string) => `CASE tier ${ARENA_TIERS.map((tr) => `WHEN '${tr.id}' THEN '${f(tr)}'`).join(' ')} END`;
      await env.DB.prepare(`INSERT OR IGNORE INTO mail (id, account_id, title, body, reward, sent_at, expires_at)
        SELECT 'arena:' || ? || ':' || account_id, account_id, 'Arena rewards: ' || ${by((tr) => tr.name)},
          'You finished the week of ${weekLabel(week)} in ' || ${by((tr) => tr.name)} || ' with a rating of ' || rating || '.',
          ${by((tr) => JSON.stringify({ items: tr.reward }))}, ${sentAt}, ${sentAt + 30 * DAY_MS}
        FROM (SELECT account_id, rating, ${tierId} AS tier FROM arena_week_final WHERE week = ?)`).bind(week, week).run();
    }
    await env.DB.prepare("INSERT OR IGNORE INTO arena_payouts (kind, key, players, finalized_at) VALUES ('week', ?, ?, ?)").bind(week, players, t).run();
  }
}

// ---------------------------------------------------------------- defense and opponents
async function playerState(env: Env, accountId: string): Promise<PlayerSave> { await ensureAuth(env, accountId); return (await loadAuth(env, accountId))!.save; }

async function ensureDefense(env: Env, accountId: string, save: PlayerSave): Promise<void> {
  if (await env.DB.prepare('SELECT 1 AS x FROM arena_defense WHERE account_id = ?').bind(accountId).first()) return;
  const squad = save.squad.filter((u) => save.heroes.some((h) => h.uid === u)).slice(0, 4);
  if (squad.length) await writeDefense(env, accountId, save, squad);
}
async function writeDefense(env: Env, accountId: string, save: PlayerSave, squad: string[]): Promise<void> {
  const snap = takeSnapshot(save, squad);
  await env.DB.prepare('INSERT INTO arena_defense (account_id, squad, snapshot, power, set_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET squad = excluded.squad, snapshot = excluded.snapshot, power = excluded.power, set_at = excluded.set_at')
    .bind(accountId, JSON.stringify(snap.squad), JSON.stringify(snap), snapshotPower(snap, REPLAY), now(env)).run();
}

export interface OpponentView { id: string; name: string; rating: number; tier: string; bot: boolean; power: number; heroes: { defId: string; level: number; stars: number }[] }
function viewOf(id: string, name: string, rating: number, snap: ArenaSnapshot, power: number): OpponentView {
  return { id, name, rating, tier: tierFor(rating).name, bot: isBotId(id), power, heroes: snap.heroes.map((h) => ({ defId: h.defId, level: h.level, stars: h.stars })) };
}
async function botView(id: string): Promise<OpponentView> { const snap = botSnapshot(id, CONTENT.heroes); return viewOf(id, botName(id), botRatingOf(id), snap, snapshotPower(snap, REPLAY)); }

/** The 3 nearest real players who have a defense (not attacked twice today), padded with clearly marked bots. */
async function pickOpponents(env: Env, me: string, myRating: number, day: number, exclude: string[]): Promise<string[]> {
  const week = arenaWeek(now(env));
  const done = await env.DB.prepare('SELECT defender, COUNT(*) AS n FROM arena_attacks WHERE attacker = ? AND day = ? GROUP BY defender').bind(me, day).all<{ defender: string; n: number }>();
  const spent = new Set(done.results.filter((r) => r.n >= ARENA_SAME_OPPONENT_PER_DAY).map((r) => r.defender));
  const cands = await env.DB.prepare(`SELECT d.account_id AS id, r.rating AS rating, r.week AS week FROM arena_defense d JOIN accounts a ON a.account_id = d.account_id
    LEFT JOIN arena_ratings r ON r.account_id = d.account_id WHERE d.account_id != ? AND a.banned = 0 LIMIT 500`).bind(me).all<{ id: string; rating: number | null; week: number | null }>();
  const eff = cands.results.filter((c) => !spent.has(c.id) && !exclude.includes(c.id)).map((c) => ({ id: c.id, rating: c.rating === null ? ARENA_START_RATING : ratingAtWeek(c.rating, c.week ?? week, week) }))
    .filter((c) => Math.abs(c.rating - myRating) <= 400)
    .sort((a, b) => Math.abs(a.rating - myRating) - Math.abs(b.rating - myRating) || (hashSeed(me, day, a.id) - hashSeed(me, day, b.id)));
  const out = eff.slice(0, ARENA_OFFERS).map((c) => c.id);
  for (const off of [0, -75, 75, -150, 150, -225, 225]) {
    if (out.length >= ARENA_OFFERS) break;
    const id = botId(Math.max(0, myRating + off));
    if (!out.includes(id) && !spent.has(id) && !exclude.includes(id)) out.push(id);
  }
  return out;
}
async function viewFor(env: Env, id: string): Promise<OpponentView | null> {
  if (isBotId(id)) return botView(id);
  const d = await env.DB.prepare('SELECT snapshot, power FROM arena_defense WHERE account_id = ?').bind(id).first<{ snapshot: string; power: number }>();
  if (!d) return null;
  const week = arenaWeek(now(env));
  const r = await env.DB.prepare('SELECT rating, week FROM arena_ratings WHERE account_id = ?').bind(id).first<{ rating: number; week: number }>();
  return viewOf(id, await nameOf(env, id), r ? ratingAtWeek(r.rating, r.week, week) : ARENA_START_RATING, JSON.parse(d.snapshot) as ArenaSnapshot, d.power);
}

interface OfferRow { n: number; offers: string }
async function currentOffers(env: Env, me: string, myRating: number, day: number): Promise<{ ids: string[]; n: number }> {
  const row = await env.DB.prepare('SELECT n, offers FROM arena_offers WHERE account_id = ? AND day = ? ORDER BY n DESC LIMIT 1').bind(me, day).first<OfferRow>();
  if (row) return { ids: JSON.parse(row.offers) as string[], n: row.n };
  const ids = await pickOpponents(env, me, myRating, day, []);
  await env.DB.prepare('INSERT INTO arena_offers (account_id, day, n, offers) VALUES (?, ?, 0, ?)').bind(me, day, JSON.stringify(ids)).run();
  return { ids, n: 0 };
}
const attacksUsed = async (env: Env, me: string, day: number): Promise<number> =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM arena_attacks WHERE attacker = ? AND day = ?').bind(me, day).first<{ n: number }>())?.n ?? 0;

/** Common gate: signed in, arena unlocked by the server's own record of the player's progress. */
async function gate(req: Request, env: Env): Promise<{ id: string; save: PlayerSave } | Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const save = await playerState(env, u.accountId);
  if (!arenaUnlocked(save)) return err('arena_locked', 403, { unlockStage: ARENA_UNLOCK_STAGE });
  await finalizeArena(env);
  await ensureDefense(env, u.accountId, save);
  return { id: u.accountId, save };
}

// ---------------------------------------------------------------- endpoints
export async function getMe(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const save = await playerState(env, u.accountId);
  if (!arenaUnlocked(save)) return json({ unlocked: false, unlockStage: ARENA_UNLOCK_STAGE, rewards: rewardsOn(env) });
  const g = await gate(req, env);
  if (g instanceof Response) return g;
  const t = now(env), day = utcDay(t), week = arenaWeek(t);
  const r = await ensureRating(env, g.id);
  const def = await env.DB.prepare('SELECT snapshot, power, set_at FROM arena_defense WHERE account_id = ?').bind(g.id).first<{ snapshot: string; power: number; set_at: number }>();
  const log = await env.DB.prepare(`SELECT a.attacker, a.bot, a.result, a.delta_def AS delta, a.used_at AS at, a.forfeit, x.display_name AS name FROM arena_attacks a LEFT JOIN accounts x ON x.account_id = a.attacker
    WHERE a.defender = ? AND a.used_at IS NOT NULL ORDER BY a.used_at DESC LIMIT 10`).bind(g.id).all<{ attacker: string; bot: number; result: string; delta: number; at: number; forfeit: number; name: string | null }>();
  const offers = await currentOffers(env, g.id, r.rating, day);
  const next = ARENA_TIERS.find((x) => x.from > r.rating);
  return json({
    unlocked: true, rating: r.rating, tier: tierFor(r.rating).name, nextTierAt: next?.from ?? null, wins: r.wins, losses: r.losses, week, weekEndsAt: arenaWeekEnd(week),
    attacksLeft: Math.max(0, ARENA_ATTACKS_PER_DAY - await attacksUsed(env, g.id, day)), attacksPerDay: ARENA_ATTACKS_PER_DAY, refreshAvailable: offers.n === 0, rewards: rewardsOn(env),
    defense: def ? { ...(JSON.parse(def.snapshot) as ArenaSnapshot), power: def.power, setAt: def.set_at } : null,
    log: log.results.map((x) => ({ attacker: x.name ?? 'Lantern-Bearer', result: x.result === 'win' ? 'lost' : 'defended', ratingChange: x.delta, at: x.at, forfeit: !!x.forfeit })),
  });
}

export async function putDefense(req: Request, env: Env): Promise<Response> {
  const g = await gate(req, env);
  if (g instanceof Response) return g;
  const body = await readJson(req, 2000);
  if (!validSquad(body?.squad)) return err('invalid_squad', 400);
  if (body.squad.some((u) => !g.save.heroes.some((h) => h.uid === u))) return err('invalid_squad', 400);
  await writeDefense(env, g.id, g.save, body.squad);          // frozen from the server's own state right now
  const d = (await env.DB.prepare('SELECT snapshot, power, set_at FROM arena_defense WHERE account_id = ?').bind(g.id).first<{ snapshot: string; power: number; set_at: number }>())!;
  return json({ defense: { ...(JSON.parse(d.snapshot) as ArenaSnapshot), power: d.power, setAt: d.set_at } });
}

async function offersResponse(env: Env, me: string, n: number, ids: string[]): Promise<Response> {
  const views = (await Promise.all(ids.map((id) => viewFor(env, id)))).filter((v): v is OpponentView => !!v);
  return json({ opponents: views, refreshAvailable: n === 0 });
}
export async function getOpponents(req: Request, env: Env): Promise<Response> {
  const g = await gate(req, env);
  if (g instanceof Response) return g;
  const r = await ensureRating(env, g.id), o = await currentOffers(env, g.id, r.rating, utcDay(now(env)));
  return offersResponse(env, g.id, o.n, o.ids);
}
/** One free new list a day. */
export async function refreshOpponents(req: Request, env: Env): Promise<Response> {
  const g = await gate(req, env);
  if (g instanceof Response) return g;
  const day = utcDay(now(env)), r = await ensureRating(env, g.id), o = await currentOffers(env, g.id, r.rating, day);
  if (o.n >= 1) return err('refresh_used', 409);
  const ids = await pickOpponents(env, g.id, r.rating, day, o.ids);
  await env.DB.prepare('INSERT INTO arena_offers (account_id, day, n, offers) VALUES (?, ?, 1, ?)').bind(g.id, day, JSON.stringify(ids)).run();
  return offersResponse(env, g.id, 1, ids);
}

/**
 * Locks an attack: the attacker's heroes and gear from the server's ledger state, the defender's frozen defense (or a bot), both ratings,
 * and a fresh single-use seed valid for 30 minutes. 5 a day, at most 2 against the same opponent, only opponents on today's list.
 */
export async function startAttack(req: Request, env: Env): Promise<Response> {
  const g = await gate(req, env);
  if (g instanceof Response) return g;
  const body = await readJson(req, 2000);
  if (!validSquad(body?.squad) || typeof body.opponent !== 'string') return err('invalid_submission', 400);
  if (body.squad.some((u) => !g.save.heroes.some((h) => h.uid === u))) return err('invalid_squad', 400);
  const t = now(env), day = utcDay(t), me = g.id, opp = body.opponent;
  if (opp === me) return err('invalid_opponent', 400);
  const r = await ensureRating(env, me), offers = await currentOffers(env, me, r.rating, day);
  if (!offers.ids.includes(opp)) return err('not_offered', 400);
  if (await attacksUsed(env, me, day) >= ARENA_ATTACKS_PER_DAY) return err('no_attacks_left', 409);
  const same = (await env.DB.prepare('SELECT COUNT(*) AS n FROM arena_attacks WHERE attacker = ? AND defender = ? AND day = ?').bind(me, opp, day).first<{ n: number }>())?.n ?? 0;
  if (same >= ARENA_SAME_OPPONENT_PER_DAY) return err('opponent_limit', 409);

  const view = await viewFor(env, opp);
  if (!view) return err('invalid_opponent', 400);
  const defSnap: ArenaSnapshot = isBotId(opp) ? botSnapshot(opp, CONTENT.heroes) : JSON.parse((await env.DB.prepare('SELECT snapshot FROM arena_defense WHERE account_id = ?').bind(opp).first<{ snapshot: string }>())!.snapshot);
  const attSnap = takeSnapshot(g.save, body.squad);
  const att = isBotId(opp) ? 0 : 1;
  for (let i = 0; i < 3; i++) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    try {
      const ins = await env.DB.prepare('INSERT INTO arena_attacks (attacker, defender, bot, day, week, seed, att_snapshot, def_snapshot, att_rating, def_rating, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(me, opp, att ? 0 : 1, day, arenaWeek(t), seed, JSON.stringify(attSnap), JSON.stringify(defSnap), r.rating, view.rating, t, t + ARENA_SEED_TTL_MS).run() as { meta?: { last_row_id?: number } };
      return json({ seed, expiresAt: t + ARENA_SEED_TTL_MS, attacksLeft: ARENA_ATTACKS_PER_DAY - await attacksUsed(env, me, day), attacker: attSnap, defender: defSnap, opponent: view, attackId: ins.meta?.last_row_id ?? null });
    } catch { /* seed collision for this attacker: draw again */ }
  }
  return err('try_again', 503);
}

/** Replays the locked fight with the locked seed and decides the result. The request carries only the seed: nothing else is read. */
export async function finishAttack(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 1000);
  const seed = body?.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed)) return err('invalid_submission', 400);
  await finalizeArena(env);                                     // settles anything that expired first
  const a = await env.DB.prepare('SELECT id, attacker, defender, bot, day, seed, att_snapshot, def_snapshot, att_rating, def_rating, issued_at, expires_at, used_at FROM arena_attacks WHERE attacker = ? AND seed = ?').bind(u.accountId, seed).first<AttackRow>();
  if (!a) return err('invalid_seed', 400);
  if (a.used_at !== null) return err(a.used_at >= a.expires_at && a.expires_at <= now(env) ? 'seed_expired' : 'seed_used', a.used_at >= a.expires_at && a.expires_at <= now(env) ? 410 : 409);
  const t = now(env);
  if (a.expires_at <= t) return err('seed_expired', 410);
  const claim = await env.DB.prepare('UPDATE arena_attacks SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(t, a.id).run() as { meta?: { changes?: number } };
  if (claim.meta?.changes === 0) return err('seed_used', 409);

  const out = arenaFight(JSON.parse(a.att_snapshot) as ArenaSnapshot, JSON.parse(a.def_snapshot) as ArenaSnapshot, a.seed, REPLAY);
  const r = await applyResult(env, a, out.victory, false, t);
  const day = utcDay(t);
  return json({ result: out.victory ? 'win' : 'loss', turns: out.turns, ratingBefore: a.att_rating, rating: r.rating, delta: r.deltaAtt, tier: tierFor(r.rating).name, bot: !!a.bot, attacksLeft: Math.max(0, ARENA_ATTACKS_PER_DAY - await attacksUsed(env, u.accountId, day)) });
}

export async function getBoard(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  await finalizeArena(env);
  const t = now(env), week = arenaWeek(t);
  const top = await env.DB.prepare(`SELECT r.account_id AS id, a.display_name AS name, r.rating AS rating, r.wins AS wins, r.losses AS losses FROM arena_ratings r JOIN accounts a ON a.account_id = r.account_id
    WHERE r.week = ? AND r.wins + r.losses > 0 ORDER BY r.rating DESC, r.updated_at ASC LIMIT ?`).bind(week, ARENA_BOARD_TOP).all<{ id: string; name: string | null; rating: number; wins: number; losses: number }>();
  let me: { rank: number; rating: number; name: string | null } | null = null;
  if (u) {
    const m = await env.DB.prepare('SELECT rating, updated_at, wins, losses, week FROM arena_ratings WHERE account_id = ?').bind(u.accountId).first<{ rating: number; updated_at: number; wins: number; losses: number; week: number }>();
    if (m && m.week === week && m.wins + m.losses > 0) {
      const ahead = (await env.DB.prepare('SELECT COUNT(*) AS n FROM arena_ratings WHERE week = ? AND wins + losses > 0 AND (rating > ? OR (rating = ? AND updated_at < ?))').bind(week, m.rating, m.rating, m.updated_at).first<{ n: number }>())?.n ?? 0;
      me = { rank: ahead + 1, rating: m.rating, name: await nameOf(env, u.accountId) };
    }
  }
  const total = (await env.DB.prepare('SELECT COUNT(*) AS n FROM arena_ratings WHERE week = ? AND wins + losses > 0').bind(week).first<{ n: number }>())?.n ?? 0;
  return json({ week, weekEndsAt: arenaWeekEnd(week), total, rewards: rewardsOn(env),
    top: top.results.map((r, i) => ({ rank: i + 1, name: r.name ?? 'Lantern-Bearer', rating: r.rating, tier: tierFor(r.rating).name, record: `${r.wins}-${r.losses}`, you: !!u && r.id === u.accountId })), me });
}
