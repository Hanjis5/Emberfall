// Boss Rush (events batch 2, part 3). The server owns the schedule (boss_rush rows in `events`), issues every run's seed,
// locks the squad from its OWN ledger state, replays the run with the shared engine and records the result. Nothing the
// client reports is scored. Milestones are paid by `bossrush_claim` ledger transactions (checked in ledger.ts against
// boss_rush_best); placement rewards are mail rows written lazily when a window closes, only while BOSS_RUSH_REWARDS is on.
import type { PlayerSave } from '../../src/core/types';
import { snapshotMembers, takeSnapshot, type ArenaSnapshot } from '../../src/engine/arena';
import {
  BOSS_RUSH, BOSS_RUSH_LB_TIERS, BOSS_RUSH_MILESTONES, BOSS_RUSH_STAGES, bossRushMilestoneClaimed, bossRushUnlocked, runBossRush,
} from '../../src/engine/bossRush';
import { tierCutoff, utcDay } from '../../src/engine/leaderboard';
import { authenticate } from './auth';
import { CONTENT } from './content';
import { ensureAuth } from './economy';
import type { Env } from './env';
import { bossRushLive, ensureSchedule, rowInstance, type EventRow } from './events';
import { loadAuth } from './ledger';
import { DAY_MS, err, json, now, readJson } from './util';

const REPLAY = { heroes: CONTENT.heroes, enemies: CONTENT.enemies, bonds: CONTENT.bonds };
const ENEMIES = new Map(CONTENT.enemies.map((e) => [e.id, e]));
const BOARD_TOP = 100, MAIL_TTL = 30 * DAY_MS, KEEP_WINDOWS = 4;
const validSquad = (v: unknown): v is string[] => Array.isArray(v) && v.length >= 1 && v.length <= 4 && new Set(v).size === v.length && v.every((x) => typeof x === 'string' && x.length <= 64);
const COLS = 'id, type, start_ms, end_ms, config, enabled';

/** Server-side replay of one run: the stored snapshot (the server's own heroes and gear when the run started) against the ladder. */
export function replayBossRush(snapshot: ArenaSnapshot, seed: number) {
  return runBossRush(snapshotMembers(snapshot, REPLAY), (id) => ENEMIES.get(id), seed);
}

async function activeRow(env: Env, t: number): Promise<EventRow | null> {
  await ensureSchedule(env);
  return await env.DB.prepare(`SELECT ${COLS} FROM events WHERE type = 'boss_rush' AND enabled = 1 AND start_ms <= ? AND end_ms > ? ORDER BY start_ms DESC LIMIT 1`).bind(t, t).first<EventRow>();
}
const attemptsOf = (r: EventRow): number => { const a = (JSON.parse(r.config) as Record<string, number>).attempts; return Number.isInteger(a) && a! > 0 ? Math.min(a!, BOSS_RUSH.attemptsPerDay) : BOSS_RUSH.attemptsPerDay; };
const usedToday = async (env: Env, acc: string, eventId: string, day: number): Promise<number> =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM boss_rush_runs WHERE account_id = ? AND event_id = ? AND day = ?').bind(acc, eventId, day).first<{ n: number }>())?.n ?? 0;
export async function bossRushBest(env: Env, acc: string, eventId: string): Promise<{ stages: number; score: number; turns: number; submitted_at: number } | null> {
  return await env.DB.prepare('SELECT stages, score, turns, submitted_at FROM boss_rush_best WHERE event_id = ? AND account_id = ?').bind(eventId, acc).first<{ stages: number; score: number; turns: number; submitted_at: number }>();
}
async function rankOf(env: Env, eventId: string, score: number, at: number): Promise<number> {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM boss_rush_best WHERE event_id = ? AND (score > ? OR (score = ? AND submitted_at < ?))').bind(eventId, score, score, at).first<{ n: number }>();
  return (r?.n ?? 0) + 1;
}
const totalOf = async (env: Env, eventId: string): Promise<number> => (await env.DB.prepare('SELECT COUNT(*) AS n FROM boss_rush_best WHERE event_id = ?').bind(eventId).first<{ n: number }>())?.n ?? 0;
async function state(env: Env, acc: string): Promise<PlayerSave> { await ensureAuth(env, acc); return (await loadAuth(env, acc))!.save; }

/** GET /v1/bossrush: the window (server time), attempts left today, the ladder, milestones (claimed / reachable), your best, and the board. */
export async function getBossRush(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  await finalizeBossRush(env);
  const t = now(env), row = await activeRow(env, t), save = await state(env, u.accountId), live = bossRushLive(env);
  const next = await env.DB.prepare(`SELECT ${COLS} FROM events WHERE type = 'boss_rush' AND enabled = 1 AND start_ms > ? ORDER BY start_ms LIMIT 1`).bind(t).first<EventRow>();
  const base = { now: t, rewardsLive: live, unlocked: bossRushUnlocked(save), attemptsPerDay: BOSS_RUSH.attemptsPerDay, stages: BOSS_RUSH_STAGES.map((s) => ({ bossId: s.bossId, level: s.level })),
    tiers: BOSS_RUSH_LB_TIERS.map((x) => ({ id: x.id, label: x.label, reward: x.reward })), next: next ? rowInstance(env, next) : null };
  if (!row) return json({ ...base, event: null });
  const event = rowInstance(env, row), best = await bossRushBest(env, u.accountId, row.id), day = utcDay(t);
  const top = await env.DB.prepare('SELECT a.display_name AS name, b.score AS score, b.stages AS stages, b.account_id AS acc FROM boss_rush_best b LEFT JOIN accounts a ON a.account_id = b.account_id WHERE b.event_id = ? ORDER BY b.score DESC, b.submitted_at ASC LIMIT ?')
    .bind(row.id, BOARD_TOP).all<{ name: string | null; score: number; stages: number; acc: string }>();
  return json({
    ...base, event, attemptsLeft: Math.max(0, attemptsOf(row) - await usedToday(env, u.accountId, row.id, day)), resetsAt: (day + 1) * DAY_MS,
    startsCloseAt: row.end_ms - BOSS_RUSH.seedTtlMs,
    best: best ? { stages: best.stages, score: best.score, turns: best.turns, rank: await rankOf(env, row.id, best.score, best.submitted_at) } : null, total: await totalOf(env, row.id),
    milestones: BOSS_RUSH_MILESTONES.map((m) => ({ stages: m.stages, reward: m.reward, cinders: m.cinders, reached: !!best && best.stages >= m.stages, claimed: bossRushMilestoneClaimed(save, row.id, m.stages) })),
    top: top.results.map((r, i) => ({ rank: i + 1, name: r.name ?? 'Lantern-Bearer', score: r.score, stages: r.stages, you: r.acc === u.accountId })),
  });
}

/**
 * POST /v1/bossrush/start {squad}: spends one of today's attempts and locks the run. The squad is checked against, and frozen from,
 * the server's own ledger state (heroes, levels, stars, gear), so an edited save or team changes nothing. Single-use random seed, 30 minutes.
 * A run cannot start in the window's last 30 minutes, so every run finishes inside its window.
 */
export async function startBossRush(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 2000);
  if (!validSquad(body?.squad)) return err('invalid_squad', 400);
  await finalizeBossRush(env);
  const t = now(env), row = await activeRow(env, t);
  if (!row) return err('event_closed', 409);
  if (t >= row.end_ms - BOSS_RUSH.seedTtlMs) return err('event_closing', 409);
  const save = await state(env, u.accountId);
  if (!bossRushUnlocked(save)) return err('boss_rush_locked', 403);
  if (body.squad.some((id) => !save.heroes.some((h) => h.uid === id))) return err('invalid_squad', 400);
  const day = utcDay(t), used = await usedToday(env, u.accountId, row.id, day), max = attemptsOf(row);
  if (used >= max) return err('no_attempts_left', 409, { resetsAt: (day + 1) * DAY_MS });
  const snap = takeSnapshot(save, body.squad);
  for (let i = 0; i < 3; i++) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    try {
      await env.DB.prepare('INSERT INTO boss_rush_runs (account_id, event_id, day, seed, snapshot, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(u.accountId, row.id, day, seed, JSON.stringify(snap), t, t + BOSS_RUSH.seedTtlMs).run();
      return json({ seed, event: row.id, expiresAt: t + BOSS_RUSH.seedTtlMs, attemptsLeft: max - used - 1, squad: snap.squad });
    } catch { /* seed collision for this account: draw again */ }
  }
  return err('try_again', 503);
}

/** POST /v1/bossrush/finish {seed}: replays the locked run and records it. Only the seed is read; any score, stage count or squad in the body is ignored. */
export async function finishBossRush(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 2000);
  const seed = body?.seed;
  if (typeof seed !== 'number' || !Number.isInteger(seed)) return err('invalid_submission', 400);
  const t = now(env);
  const run = await env.DB.prepare('SELECT id, event_id, snapshot, expires_at, used_at FROM boss_rush_runs WHERE account_id = ? AND seed = ?').bind(u.accountId, seed)
    .first<{ id: number; event_id: string; snapshot: string; expires_at: number; used_at: number | null }>();
  if (!run) return err('invalid_seed', 400);
  if (run.used_at !== null) return err('seed_used', 409);
  if (run.expires_at <= t) return err('seed_expired', 410);
  const claim = await env.DB.prepare('UPDATE boss_rush_runs SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(t, run.id).run() as { meta?: { changes?: number } };
  if (claim.meta?.changes === 0) return err('seed_used', 409);
  const r = replayBossRush(JSON.parse(run.snapshot) as ArenaSnapshot, seed);
  await env.DB.prepare('UPDATE boss_rush_runs SET stages = ?, turns = ?, score = ? WHERE id = ?').bind(r.stagesCleared, r.turnsToClear, r.score, run.id).run();
  const prev = await bossRushBest(env, u.accountId, run.event_id);
  const improved = r.stagesCleared > 0 && (!prev || r.score > prev.score);
  if (improved) {
    await env.DB.prepare('INSERT INTO boss_rush_best (event_id, account_id, stages, score, turns, submitted_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(event_id, account_id) DO UPDATE SET stages = excluded.stages, score = excluded.score, turns = excluded.turns, submitted_at = excluded.submitted_at')
      .bind(run.event_id, u.accountId, r.stagesCleared, r.score, r.turnsToClear, t).run();
  }
  const best = improved ? { stages: r.stagesCleared, score: r.score, at: t } : prev ? { stages: prev.stages, score: prev.score, at: prev.submitted_at } : null;
  return json({ event: run.event_id, result: r, improved, best: best ? { stages: best.stages, score: best.score, rank: await rankOf(env, run.event_id, best.score, best.at) } : null, total: await totalOf(env, run.event_id) });
}

/**
 * Writes placement mail for every closed window not yet finalized (lazy, on Boss Rush and mail reads). A window closes when it ends
 * (runs cannot start in its last 30 minutes, so nothing is still running). Paid only while BOSS_RUSH_REWARDS is on, and only for
 * windows that ended after the switch was first seen on: switching it on never pays a window that closed while it was off.
 */
export async function finalizeBossRush(env: Env): Promise<void> {
  const t = now(env), pay = bossRushLive(env);
  let from = (await env.DB.prepare("SELECT finalized_at AS f FROM boss_rush_payouts WHERE event_id = '_rewards_from'").first<{ f: number }>())?.f ?? null;
  if (from === null && pay) { await env.DB.prepare("INSERT OR IGNORE INTO boss_rush_payouts (event_id, players, paid, finalized_at) VALUES ('_rewards_from', 0, 0, ?)").bind(t).run(); from = t; }
  const rows = await env.DB.prepare(`SELECT ${COLS} FROM events WHERE type = 'boss_rush' AND end_ms <= ? AND end_ms > ? AND id NOT IN (SELECT event_id FROM boss_rush_payouts) ORDER BY end_ms`).bind(t, t - KEEP_WINDOWS * 14 * DAY_MS).all<EventRow>();
  for (const r of rows.results) {
    const total = await totalOf(env, r.id), week = (JSON.parse(r.config) as Record<string, number>).week ?? 0;
    const paid = pay && from !== null && r.end_ms > from && r.enabled === 1 && total > 0;
    if (paid) {
      const tierSql = BOSS_RUSH_LB_TIERS.map((tr) => `WHEN rk <= ${tierCutoff(tr, total)} THEN '${tr.id}'`).join(' ');
      const by = (f: (tr: (typeof BOSS_RUSH_LB_TIERS)[number]) => string) => `CASE tier ${BOSS_RUSH_LB_TIERS.map((tr) => `WHEN '${tr.id}' THEN '${f(tr)}'`).join(' ')} END`;
      const sentAt = r.end_ms, label = new Date(r.start_ms).toISOString().slice(0, 10);
      await env.DB.prepare(`INSERT OR IGNORE INTO mail (id, account_id, title, body, reward, sent_at, expires_at)
        SELECT 'brush:${week}:' || account_id, account_id, 'Boss Rush: ' || ${by((tr) => tr.label)},
          'You placed #' || rk || ' of ${total} in the Boss Rush of ${label} (' || stages || ' stages). Here is your ' || ${by((tr) => tr.label)} || ' reward.',
          ${by((tr) => JSON.stringify({ items: tr.reward }))}, ${sentAt}, ${sentAt + MAIL_TTL}
        FROM (SELECT account_id, rk, stages, CASE ${tierSql} ELSE 'all' END AS tier
              FROM (SELECT account_id, stages, ROW_NUMBER() OVER (ORDER BY score DESC, submitted_at ASC) AS rk FROM boss_rush_best WHERE event_id = ?))`).bind(r.id).run();
    }
    await env.DB.prepare('INSERT OR IGNORE INTO boss_rush_payouts (event_id, players, paid, finalized_at) VALUES (?, ?, ?, ?)').bind(r.id, total, paid ? 1 : 0, t).run();
  }
}
