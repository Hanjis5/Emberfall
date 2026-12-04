import { allHeroes } from '../../src/data/heroes';
import { bonds } from '../../src/data/bonds';
import { enemies } from '../../src/data/enemies';
import { mulberry32 } from '../../src/core/rng';
import { BOSS_DAMAGE_CAP, BOSS_STAT_REF, BOSS_TRIAL, bossOfDay, runBossTrial } from '../../src/engine/modes';
import { LB_MAIL_TTL_MS, LB_SEED_TTL_MS, LB_TIERS, LB_TOP, dayLabel, tierCutoff, utcDay } from '../../src/engine/leaderboard';
import { buildSquadMembers } from '../../src/engine/squad';
import type { PlayerSave } from '../../src/core/types';
import { authenticate } from './auth';
import { currentView } from './save';
import { finalizeArena } from './arena';
import { finalizeBossRush } from './bossRush';
import type { Env } from './env';
import { DAY_MS, err, json, now, readJson } from './util';

const HEROES = new Map(allHeroes.map((h) => [h.id, h]));
const ENEMIES = new Map(enemies.map((e) => [e.id, e]));
const KEEP_DAYS = 7;

/** Server-side replay: the damage the engine computes for this saved squad and seed. Nothing client-reported is used. */
export function replayBoss(save: PlayerSave, squadUids: string[], bossId: string, seed: number): number {
  const boss = ENEMIES.get(bossId), ref = ENEMIES.get(BOSS_STAT_REF);
  if (!boss || !ref) throw new Error('boss content missing');
  const members = buildSquadMembers({ ...save, squad: squadUids }, (id) => HEROES.get(id), bonds);
  if (!members.length) return 0;
  return Math.min(BOSS_DAMAGE_CAP, runBossTrial(members, boss, ref, mulberry32(seed)));
}

async function rankOf(env: Env, day: number, damage: number, submittedAt: number): Promise<number> {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM leaderboard_boss WHERE day = ? AND (damage > ? OR (damage = ? AND submitted_at < ?))').bind(day, damage, damage, submittedAt).first<{ n: number }>();
  return (r?.n ?? 0) + 1;
}
const totalOf = async (env: Env, day: number): Promise<number> => (await env.DB.prepare('SELECT COUNT(*) AS n FROM leaderboard_boss WHERE day = ?').bind(day).first<{ n: number }>())?.n ?? 0;

const validSquad = (v: unknown): v is string[] => Array.isArray(v) && v.length >= 1 && v.length <= 4 && new Set(v).size === v.length && v.every((x) => typeof x === 'string' && x.length <= 64);

/**
 * Issues this player's battle seed for one boss attempt, and locks in the squad and the save as they are right now.
 * The replay later uses exactly this squad against exactly this save, so a player cannot try every squad offline with
 * the seed and submit the best one, or swap the save in between. At most BOSS_TRIAL.maxAttempts a day.
 */
export async function startBoss(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 4000);
  if (!validSquad(body?.squad)) return err('invalid_squad', 400);
  const t = now(env), day = utcDay(t), bossId = bossOfDay(t);
  const view = await currentView(env, u.accountId, false);                 // the server's own record of the player's heroes and gear
  if (!view) return err('no_cloud_save', 409);
  const snap = { revision: view.revision, json: JSON.stringify(view.save) };
  const owned = new Set(view.save.heroes.map((h) => h.uid));
  if (body.squad.some((id) => !owned.has(id))) return err('invalid_squad', 400);
  await env.DB.prepare('DELETE FROM battle_seeds WHERE issued_at < ?').bind(t - 3 * DAY_MS).run();
  const used = (await env.DB.prepare("SELECT COUNT(*) AS n FROM battle_seeds WHERE account_id = ? AND kind = 'boss' AND day = ?").bind(u.accountId, day).first<{ n: number }>())?.n ?? 0;
  if (used >= BOSS_TRIAL.maxAttempts) return err('no_attempts_left', 409);
  for (let i = 0; i < 3; i++) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    try {
      await env.DB.prepare("INSERT INTO battle_seeds (account_id, seed, kind, day, boss_id, issued_at, expires_at, squad, save_revision, save_json) VALUES (?, ?, 'boss', ?, ?, ?, ?, ?, ?, ?)")
        .bind(u.accountId, seed, day, bossId, t, t + LB_SEED_TTL_MS, JSON.stringify(body.squad), snap.revision, snap.json).run();
      return json({ seed, day, bossId, expiresAt: t + LB_SEED_TTL_MS, attemptsLeft: BOSS_TRIAL.maxAttempts - used - 1 });
    } catch { /* seed collision for this account: draw again */ }
  }
  return err('try_again', 503);
}

/** Scores the fight begun by /v1/boss/start. Only the seed is read from the request; the squad and save are the ones stored with it. */
export async function submitBoss(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 4000);
  const seed = body?.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed)) return err('invalid_submission', 400);

  const acc = await env.DB.prepare('SELECT display_name FROM accounts WHERE account_id = ?').bind(u.accountId).first<{ display_name: string | null }>();
  if (!acc?.display_name) return err('display_name_required', 400);
  const t = now(env);

  // The seed must have been issued to this player by /v1/boss/start, within 30 minutes, and never used.
  const issued = await env.DB.prepare("SELECT boss_id, day, expires_at, used_at, squad, save_json FROM battle_seeds WHERE account_id = ? AND seed = ? AND kind = 'boss'").bind(u.accountId, seed)
    .first<{ boss_id: string; day: number; expires_at: number; used_at: number | null; squad: string | null; save_json: string | null }>();
  if (!issued || !issued.squad || !issued.save_json) return err('invalid_seed', 400);
  if (issued.used_at !== null) return err('seed_used', 409);
  if (issued.expires_at <= t) return err('seed_expired', 410);
  const day = issued.day;   // a fight begun before UTC midnight is scored on the day it started, if it is posted inside the 30 minutes

  // Claim the seed atomically; of two racing submissions only one gets changes = 1.
  const claim = await env.DB.prepare('UPDATE battle_seeds SET used_at = ? WHERE account_id = ? AND seed = ? AND used_at IS NULL').bind(t, u.accountId, seed).run() as { meta?: { changes?: number } };
  if (claim.meta?.changes === 0) return err('seed_used', 409);

  const squad = JSON.parse(issued.squad) as string[];
  const bossId = issued.boss_id;
  const damage = replayBoss(JSON.parse(issued.save_json) as PlayerSave, squad, bossId, seed);
  const prev = await env.DB.prepare('SELECT damage, submitted_at AS at FROM leaderboard_boss WHERE day = ? AND account_id = ?').bind(day, u.accountId).first<{ damage: number; at: number }>();
  const improved = !prev || damage > prev.damage;
  if (improved) {
    await env.DB.prepare('INSERT INTO leaderboard_boss (day, account_id, boss_id, damage, seed, squad, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(day, account_id) DO UPDATE SET boss_id = excluded.boss_id, damage = excluded.damage, seed = excluded.seed, squad = excluded.squad, submitted_at = excluded.submitted_at')
      .bind(day, u.accountId, bossId, damage, seed, JSON.stringify(squad), t).run();
  }
  const best = improved ? damage : prev!.damage, at = improved ? t : prev!.at;
  return json({ day, bossId, damage, best, improved, rank: await rankOf(env, day, best, at), total: await totalOf(env, day) });
}

export async function getBoss(req: Request, env: Env): Promise<Response> {
  const t = now(env), today = utcDay(t);
  let day = today;
  const q = new URL(req.url).searchParams.get('day');
  if (q !== null) { day = Number(q); if (!Number.isInteger(day) || day > today || day < today - KEEP_DAYS) return err('invalid_day', 400); }
  await finalizeDays(env);
  const top = await env.DB.prepare('SELECT a.display_name AS name, l.damage AS damage, l.account_id AS acc FROM leaderboard_boss l JOIN accounts a ON a.account_id = l.account_id WHERE l.day = ? ORDER BY l.damage DESC, l.submitted_at ASC LIMIT ?')
    .bind(day, LB_TOP).all<{ name: string; damage: number; acc: string }>();
  const u = await authenticate(req, env);
  let me: { rank: number; damage: number; name: string | null } | null = null;
  if (u) {
    const mine = await env.DB.prepare('SELECT l.damage AS damage, l.submitted_at AS at, a.display_name AS name FROM leaderboard_boss l JOIN accounts a ON a.account_id = l.account_id WHERE l.day = ? AND l.account_id = ?').bind(day, u.accountId).first<{ damage: number; at: number; name: string }>();
    if (mine) me = { rank: await rankOf(env, day, mine.damage, mine.at), damage: mine.damage, name: mine.name };
  }
  return json({
    day, bossId: bossOfDay(day * DAY_MS), resetsAt: (today + 1) * DAY_MS, total: await totalOf(env, day), rewards: env.LB_REWARDS === '1',
    top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, damage: r.damage, you: !!u && r.acc === u.accountId })),
    me,
  });
}

/**
 * Pays rank rewards for every finished UTC day not yet paid (lazy: runs on leaderboard and mail reads, no cron needed).
 * One INSERT...SELECT per day; mail ids are unique per (day, account), so re-running is harmless.
 */
export async function finalizeDays(env: Env): Promise<void> {
  const t = now(env), today = utcDay((t - LB_SEED_TTL_MS)), // a day closes 30 minutes after midnight: fights started just before it may still post
  done = await env.DB.prepare('SELECT MAX(day) AS d FROM leaderboard_payouts').bind().first<{ d: number | null }>();
  const first = Math.max((done?.d ?? -1) + 1, today - KEEP_DAYS);
  for (let day = first; day < today; day++) {
    const total = await totalOf(env, day);
    // Days that finish while rewards are off are marked done without mail, so switching rewards on never pays them retroactively.
    if (total > 0 && env.LB_REWARDS === '1') {
      const tierSql = LB_TIERS.map((tr) => `WHEN rk <= ${tierCutoff(tr, total)} THEN '${tr.id}'`).join(' ');
      const rewardSql = LB_TIERS.map((tr) => `WHEN '${tr.id}' THEN '${JSON.stringify({ items: tr.reward })}'`).join(' ');
      const labelSql = LB_TIERS.map((tr) => `WHEN '${tr.id}' THEN '${tr.label}'`).join(' ');
      const sentAt = (day + 1) * DAY_MS;
      await env.DB.prepare(`INSERT OR IGNORE INTO mail (id, account_id, title, body, reward, sent_at, expires_at)
        SELECT 'lb:${day}:' || account_id, account_id,
          'Boss Trial ranking: ' || CASE tier ${labelSql} END,
          'You placed #' || rk || ' of ${total} in the Daily Boss Trial on ${dayLabel(day)}. Here is your ' || CASE tier ${labelSql} END || ' reward.',
          CASE tier ${rewardSql} END, ${sentAt}, ${sentAt + LB_MAIL_TTL_MS}
        FROM (SELECT account_id, rk, CASE ${tierSql} ELSE 'all' END AS tier
              FROM (SELECT account_id, ROW_NUMBER() OVER (ORDER BY damage DESC, submitted_at ASC) AS rk FROM leaderboard_boss WHERE day = ?))`).bind(day).run();
    }
    await env.DB.prepare('INSERT OR IGNORE INTO leaderboard_payouts (day, players, finalized_at) VALUES (?, ?, ?)').bind(day, total, t).run();
  }
}

export async function getMail(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  await finalizeDays(env);
  await finalizeArena(env);
  await finalizeBossRush(env);
  const rows = await env.DB.prepare('SELECT id, title, body, reward, sent_at AS sentAt, expires_at AS expiresAt FROM mail WHERE account_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY sent_at DESC LIMIT 100')
    .bind(u.accountId, now(env)).all<{ id: string; title: string; body: string; reward: string | null; sentAt: number; expiresAt: number | null }>();
  return json({ messages: rows.results.map((r) => ({ id: r.id, title: r.title, body: r.body, sentAt: r.sentAt, ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}), ...(r.reward ? { reward: JSON.parse(r.reward) } : {}) })) });
}
