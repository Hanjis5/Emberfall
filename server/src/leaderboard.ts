import { allHeroes } from '../../src/data/heroes';
import { bonds } from '../../src/data/bonds';
import { enemies } from '../../src/data/enemies';
import { mulberry32 } from '../../src/core/rng';
import { BOSS_DAMAGE_CAP, BOSS_STAT_REF, bossOfDay, runBossTrial } from '../../src/engine/modes';
import { LB_MAIL_TTL_MS, LB_TIERS, LB_TOP, dayLabel, lbSeeds, tierCutoff, utcDay } from '../../src/engine/leaderboard';
import { buildSquadMembers } from '../../src/engine/squad';
import type { PlayerSave } from '../../src/core/types';
import { authenticate } from './auth';
import type { Env } from './env';
import { DAY_MS, err, json, now, readJson } from './util';

const HEROES = new Map(allHeroes.map((h) => [h.id, h]));
const ENEMIES = new Map(enemies.map((e) => [e.id, e]));
const KEEP_DAYS = 7;
const SUBMIT_MAX_PER_HOUR = 30;   // each submission costs a full battle replay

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

export async function submitBoss(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 4000);
  const seed = body?.seed, squad = body?.squad;
  if (typeof seed !== 'number' || !Number.isInteger(seed) || !Array.isArray(squad) || squad.length < 1 || squad.length > 4 || squad.some((x) => typeof x !== 'string' || x.length > 64) || new Set(squad).size !== squad.length) return err('invalid_submission', 400);

  const acc = await env.DB.prepare('SELECT display_name FROM accounts WHERE account_id = ?').bind(u.accountId).first<{ display_name: string | null }>();
  if (!acc?.display_name) return err('display_name_required', 400);
  const t = now(env), day = utcDay(t), bossId = bossOfDay(t);
  const rk = `lb:${u.accountId}`;
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_failures WHERE key = ? AND at > ?').bind(rk, t - 3_600_000).first<{ n: number }>();
  if ((recent?.n ?? 0) >= SUBMIT_MAX_PER_HOUR) return err('rate_limited', 429);
  await env.DB.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').bind(rk, t).run();
  if (!lbSeeds(u.accountId, day).includes(seed)) return err('invalid_seed', 400);

  const row = await env.DB.prepare('SELECT json FROM saves WHERE account_id = ?').bind(u.accountId).first<{ json: string }>();
  if (!row) return err('no_cloud_save', 409);
  const save = JSON.parse(row.json) as PlayerSave;
  const owned = new Set(save.heroes.map((h) => h.uid));
  if (squad.some((id) => !owned.has(id as string))) return err('invalid_squad', 400);

  const damage = replayBoss(save, squad as string[], bossId, seed);
  const prev = await env.DB.prepare('SELECT damage FROM leaderboard_boss WHERE day = ? AND account_id = ?').bind(day, u.accountId).first<{ damage: number }>();
  const improved = !prev || damage > prev.damage;
  if (improved) {
    await env.DB.prepare('INSERT INTO leaderboard_boss (day, account_id, boss_id, damage, seed, squad, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(day, account_id) DO UPDATE SET boss_id = excluded.boss_id, damage = excluded.damage, seed = excluded.seed, squad = excluded.squad, submitted_at = excluded.submitted_at')
      .bind(day, u.accountId, bossId, damage, seed, JSON.stringify(squad), t).run();
  }
  const best = improved ? damage : prev!.damage;
  const at = improved ? t : (await env.DB.prepare('SELECT submitted_at AS s FROM leaderboard_boss WHERE day = ? AND account_id = ?').bind(day, u.accountId).first<{ s: number }>())!.s;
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
    day, bossId: bossOfDay(day * DAY_MS), resetsAt: (today + 1) * DAY_MS, total: await totalOf(env, day),
    top: top.results.map((r, i) => ({ rank: i + 1, name: r.name, damage: r.damage, you: !!u && r.acc === u.accountId })),
    me,
  });
}

/**
 * Pays rank rewards for every finished UTC day not yet paid (lazy: runs on leaderboard and mail reads, no cron needed).
 * One INSERT...SELECT per day; mail ids are unique per (day, account), so re-running is harmless.
 */
export async function finalizeDays(env: Env): Promise<void> {
  const t = now(env), today = utcDay(t);
  const done = await env.DB.prepare('SELECT MAX(day) AS d FROM leaderboard_payouts').bind().first<{ d: number | null }>();
  const first = Math.max((done?.d ?? -1) + 1, today - KEEP_DAYS);
  for (let day = first; day < today; day++) {
    const total = await totalOf(env, day);
    if (total > 0) {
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
  const rows = await env.DB.prepare('SELECT id, title, body, reward, sent_at AS sentAt, expires_at AS expiresAt FROM mail WHERE account_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY sent_at DESC LIMIT 100')
    .bind(u.accountId, now(env)).all<{ id: string; title: string; body: string; reward: string | null; sentAt: number; expiresAt: number | null }>();
  return json({ messages: rows.results.map((r) => ({ id: r.id, title: r.title, body: r.body, sentAt: r.sentAt, ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}), ...(r.reward ? { reward: JSON.parse(r.reward) } : {}) })) });
}
