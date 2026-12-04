import type { PlayerSave } from '../../src/core/types';
import { diffProtected } from '../../src/engine/ledgerGuard';
import { authenticate } from './auth';
import type { Env } from './env';
import { ensureAuth } from './economy';
import { adminRebaseline, composeSave, importBaseline, loadAuth, logSecurity } from './ledger';
import { adminSkipsReplay, err, json, now, readJson } from './util';

export const MAX_SAVE_BYTES = 1_500_000;
export const BACKUP_SLOTS = 3;

export type ParsedSave = { ok: true; save: PlayerSave; json: string } | { ok: false; error: 'invalid_save' | 'save_too_large' };
export function parseSaveBody(raw: unknown): ParsedSave {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_save' };
  const s = raw as Partial<PlayerSave>;
  const shapeOk = typeof s.accountId === 'string' && /^acc_[A-Za-z0-9-]{8,64}$/.test(s.accountId) && Number.isInteger(s.version) && s.version! >= 1 && s.version! < 1000
    && Array.isArray(s.heroes) && !!s.progress && typeof s.progress === 'object' && !!s.currencies && typeof s.currencies === 'object' && !!s.quests && typeof s.quests === 'object'
    && !!s.energy && typeof s.rngNonce === 'number';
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

/** What a client is shown: the server's economic state plus the player-owned fields from the last stored upload. */
export async function currentView(env: Env, accountId: string, isAdmin: boolean): Promise<{ save: PlayerSave; revision: number } | null> {
  if (!(await ensureAuth(env, accountId))) return null;
  const row = await loadRow(env, accountId);
  const auth = (await loadAuth(env, accountId))!;
  return { save: composeSave(auth.save, row ? JSON.parse(row.json) as PlayerSave : null, isAdmin), revision: row?.revision ?? 0 };
}

export async function getSave(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const v = await currentView(env, u.accountId, adminSkipsReplay(env, u.role));
  if (!v || v.revision === 0) return err('not_found', 404);
  return json({ save: v.save, revision: String(v.revision) });
}

/**
 * Accepts the player-owned parts of a save (squad, display name, tutorial flags) and checks that the economic parts match the server's
 * own ledger. The economy cannot be changed by uploading a save: a save whose gems, heroes, gear or progress differ from the ledger is rejected and logged.
 */
export async function putSave(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  if (!req.headers.get('If-Match')) return err('if_match_required', 428);
  const body = await readJson(req, MAX_SAVE_BYTES + 1000);
  const parsed = parseSaveBody(body?.save);
  if (!parsed.ok) return err(parsed.error, parsed.error === 'save_too_large' ? 413 : 400);
  if (parsed.save.accountId !== u.accountId) return err('account_mismatch', 400);
  const up = parsed.save;

  const row = await loadRow(env, u.accountId);
  let auth = await loadAuth(env, u.accountId);
  if (!auth && row) { await ensureAuth(env, u.accountId); auth = await loadAuth(env, u.accountId); }

  if (!auth) {                                                // the very first upload: the one trusted import
    const base = await importBaseline(env, u.accountId, up, 'first_upload');
    const view = composeSave(base, up, adminSkipsReplay(env, u.role)), text = JSON.stringify(view);
    await insertFirstSave(env, u.accountId, view, text);
    return json({ revision: '1' });
  }

  if (adminSkipsReplay(env, u.role)) {                        // SKIP_REPLAY_FOR_ADMIN (local dev only): accepted as-is, logged
    auth = { save: await adminRebaseline(env, u.accountId, up), lastAt: 0 };
  } else {
    const diff = diffProtected(up, auth.save);
    if (diff.length) {
      const view = composeSave(auth.save, row ? JSON.parse(row.json) as PlayerSave : null, false);
      const revision = String(row?.revision ?? 0);
      if (up.rngNonce > auth.save.rngNonce) return json({ error: 'ledger_behind', nonce: auth.save.rngNonce, revision }, 409);                  // claim the missing transactions first
      if (up.rngNonce < auth.save.rngNonce) return json({ error: 'revision_mismatch', conflict: 'remote_won', save: view, revision }, 409);   // a stale device: adopt the server's save
      await logSecurity(env, u.accountId, 'ledger_mismatch', { fields: diff, nonce: up.rngNonce, uploaded: { gold: up.currencies?.gold, diamonds: up.currencies?.diamonds, heroes: up.heroes?.length, gear: up.gear?.length } });
      return json({ error: 'ledger_mismatch', fields: diff, save: view, revision }, 409);
    }
  }

  const before = row ? JSON.parse(row.json) as PlayerSave : null;
  const view = composeSave(auth.save, up, adminSkipsReplay(env, u.role));
  if (before && JSON.stringify(view.squad) !== JSON.stringify(up.squad)) await logSecurity(env, u.accountId, 'squad_corrected', { sent: up.squad, kept: view.squad });
  const text = JSON.stringify(view);
  if (!row) { await insertFirstSave(env, u.accountId, view, text); return json({ revision: '1' }); }
  const r = await bump(env, u.accountId, row.revision, view, text);
  if (r.meta?.changes === 0) return json({ error: 'revision_mismatch', conflict: 'remote_won', save: view, revision: String(row.revision + 1) }, 409);
  if (row.json !== text) await pushBackup(env, u.accountId, row.json, 'replaced');
  return json({ revision: String(row.revision + 1), ...(view.squad.length !== (up.squad?.length ?? 0) || JSON.stringify(view.squad) !== JSON.stringify(up.squad) ? { corrected: ['squad'] } : {}) });
}

export async function listBackups(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const rows = await env.DB.prepare('SELECT slot, saved_at AS savedAt, reason FROM save_backups WHERE account_id = ? ORDER BY slot').bind(u.accountId).all<{ slot: number; savedAt: number; reason: string }>();
  return json({ backups: rows.results });
}

/**
 * Restoring a backup brings back the player-owned fields (squad, display name, tutorial flags). Gems, heroes, gear and progress are the
 * server's ledger and are never rolled back by a restore.
 */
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
  if (!(await ensureAuth(env, u.accountId))) return err('not_found', 404);
  const auth = (await loadAuth(env, u.accountId))!;
  const view = composeSave(auth.save, parsed.save, adminSkipsReplay(env, u.role)), text = JSON.stringify(view);
  if (cur) { await pushBackup(env, u.accountId, cur.json, 'restore'); await bump(env, u.accountId, cur.revision, view, text); } else await insertFirstSave(env, u.accountId, view, text);
  const after = (await loadRow(env, u.accountId))!;
  return json({ save: view, revision: String(after.revision) });
}

export async function deleteSave(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  await env.DB.batch(['saves', 'save_backups', 'auth_state', 'txns', 'claim_seeds', 'battle_tickets', 'leaderboard_boss'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE account_id = ?`).bind(u.accountId)));
  return new Response(null, { status: 204 });
}
