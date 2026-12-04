import type { PlayerSave } from '../../src/core/types';
import { compareProgress } from '../../src/engine/progress';
import { authenticate } from './auth';
import type { Env } from './env';
import { err, json, now, readJson } from './util';

export const MAX_SAVE_BYTES = 1_500_000;
export const BACKUP_SLOTS = 3;

export type ParsedSave = { ok: true; save: PlayerSave; json: string } | { ok: false; error: 'invalid_save' | 'save_too_large' };
export function parseSaveBody(raw: unknown): ParsedSave {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_save' };
  const s = raw as Partial<PlayerSave>;
  const shapeOk = typeof s.accountId === 'string' && /^acc_[A-Za-z0-9-]{8,64}$/.test(s.accountId) && Number.isInteger(s.version) && s.version! >= 1 && s.version! < 1000
    && Array.isArray(s.heroes) && !!s.progress && typeof s.progress === 'object' && !!s.currencies && typeof s.currencies === 'object';
  if (!shapeOk) return { ok: false, error: 'invalid_save' };
  const text = JSON.stringify(raw);
  if (text.length > MAX_SAVE_BYTES) return { ok: false, error: 'save_too_large' };
  return { ok: true, save: raw as PlayerSave, json: text };
}

export async function insertFirstSave(env: Env, accountId: string, save: PlayerSave, text: string): Promise<void> {
  await env.DB.prepare('INSERT INTO saves (account_id, revision, version, json, updated_at) VALUES (?, 1, ?, ?, ?)').bind(accountId, save.version, text, now(env)).run();
}

/** Shifts the ring (slot 0 = newest) and stores `text` as slot 0. Only the last BACKUP_SLOTS survive. */
async function pushBackup(env: Env, accountId: string, text: string, reason: string): Promise<void> {
  const t = now(env);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM save_backups WHERE account_id = ? AND slot = ?').bind(accountId, BACKUP_SLOTS - 1),
    env.DB.prepare('UPDATE save_backups SET slot = 2 WHERE account_id = ? AND slot = 1').bind(accountId),
    env.DB.prepare('UPDATE save_backups SET slot = 1 WHERE account_id = ? AND slot = 0').bind(accountId),
    env.DB.prepare('INSERT INTO save_backups (account_id, slot, json, saved_at, reason) VALUES (?, 0, ?, ?, ?)').bind(accountId, text, t, reason),
  ]);
}

interface SaveRow { revision: number; json: string }
const loadRow = (env: Env, accountId: string) => env.DB.prepare('SELECT revision, json FROM saves WHERE account_id = ?').bind(accountId).first<SaveRow>();
const bump = (env: Env, accountId: string, expectRev: number, save: PlayerSave, text: string) =>
  env.DB.prepare('UPDATE saves SET revision = revision + 1, version = ?, json = ?, updated_at = ? WHERE account_id = ? AND revision = ?').bind(save.version, text, now(env), accountId, expectRev).run() as Promise<{ meta?: { changes?: number } }>;

export async function getSave(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const row = await loadRow(env, u.accountId);
  if (!row) return err('not_found', 404);
  return json({ save: JSON.parse(row.json), revision: String(row.revision) });
}

export async function putSave(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const ifMatch = req.headers.get('If-Match');
  if (!ifMatch) return err('if_match_required', 428);
  const body = await readJson(req, MAX_SAVE_BYTES + 1000);
  const parsed = parseSaveBody(body?.save);
  if (!parsed.ok) return err(parsed.error, parsed.error === 'save_too_large' ? 413 : 400);
  if (parsed.save.accountId !== u.accountId) return err('account_mismatch', 400);
  const { save, json: text } = parsed;

  const cur = await loadRow(env, u.accountId);
  if (!cur) { await insertFirstSave(env, u.accountId, save, text); return json({ revision: '1' }); }

  if (ifMatch === String(cur.revision)) {
    const r = await bump(env, u.accountId, cur.revision, save, text);
    if (r.meta?.changes !== 0) {
      if (cur.json !== text) await pushBackup(env, u.accountId, cur.json, 'replaced');
      return json({ revision: String(cur.revision + 1) });
    }
  }
  // Stale or racing write: never overwrite silently. The save with more progress stays; the other becomes a backup.
  const fresh = (await loadRow(env, u.accountId))!;
  const remote = JSON.parse(fresh.json) as PlayerSave;
  if (compareProgress(save, remote) > 0) {
    const r = await bump(env, u.accountId, fresh.revision, save, text);
    if (r.meta?.changes !== 0) {
      await pushBackup(env, u.accountId, fresh.json, 'conflict_loser');
      return json({ revision: String(fresh.revision + 1), conflict: 'local_won', backedUp: true });
    }
  }
  if (fresh.json !== text) await pushBackup(env, u.accountId, text, 'conflict_loser');
  return json({ error: 'revision_mismatch', save: remote, revision: String(fresh.revision), conflict: 'remote_won', backedUp: true }, 409);
}

export async function listBackups(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const rows = await env.DB.prepare('SELECT slot, saved_at AS savedAt, reason FROM save_backups WHERE account_id = ? ORDER BY slot').bind(u.accountId).all<{ slot: number; savedAt: number; reason: string }>();
  return json({ backups: rows.results });
}

export async function restoreBackup(req: Request, env: Env, params: Record<string, string>): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const slot = Number(params.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot >= BACKUP_SLOTS) return err('invalid_slot', 400);
  const b = await env.DB.prepare('SELECT json FROM save_backups WHERE account_id = ? AND slot = ?').bind(u.accountId, slot).first<{ json: string }>();
  if (!b) return err('not_found', 404);
  const parsed = parseSaveBody(JSON.parse(b.json));
  if (!parsed.ok || parsed.save.accountId !== u.accountId) return err('invalid_save', 422);
  const cur = await loadRow(env, u.accountId);
  if (cur) {
    await pushBackup(env, u.accountId, cur.json, 'restore');
    await bump(env, u.accountId, cur.revision, parsed.save, parsed.json);
  } else await insertFirstSave(env, u.accountId, parsed.save, parsed.json);
  const after = (await loadRow(env, u.accountId))!;
  return json({ save: parsed.save, revision: String(after.revision) });
}

export async function deleteSave(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM saves WHERE account_id = ?').bind(u.accountId),
    env.DB.prepare('DELETE FROM save_backups WHERE account_id = ?').bind(u.accountId),
  ]);
  return new Response(null, { status: 204 });
}
