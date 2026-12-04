import { authenticate } from './auth';
import type { Env } from './env';
import { MAX_TXNS_PER_CLAIM, applyTxns, composeSave, importBaseline, loadAuth } from './ledger';
import { adminSkipsReplay, err, json, readJson } from './util';
import type { PlayerSave } from '../../src/core/types';

/** Makes sure the account has an authoritative state, importing the stored cloud save once if it predates the ledger. */
export async function ensureAuth(env: Env, accountId: string): Promise<boolean> {
  if (await loadAuth(env, accountId)) return true;
  const row = await env.DB.prepare('SELECT json FROM saves WHERE account_id = ?').bind(accountId).first<{ json: string }>();
  if (!row) return false;
  await importBaseline(env, accountId, JSON.parse(row.json) as PlayerSave, 'first_use');
  return true;
}

/**
 * POST /v1/economy/claim  { txns: EconomyTxn[], squad?: string[] }
 * The client reports what it did; the server replays each transaction from its own state and keeps the authoritative ledger.
 * Always 200 with the outcome: accepted nonces, the first rejection (if any), and the server's save to adopt.
 */
export async function claim(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 3_000_000);
  if (!body || !Array.isArray(body.txns) || body.txns.length > MAX_TXNS_PER_CLAIM) return err('invalid_body', 400, { max: MAX_TXNS_PER_CLAIM });
  if (!(await ensureAuth(env, u.accountId))) return err('no_baseline', 409);
  const r = await applyTxns(env, u.accountId, body.txns, { squad: body.squad }, adminSkipsReplay(env, u.role));
  const stored = await env.DB.prepare('SELECT json FROM saves WHERE account_id = ?').bind(u.accountId).first<{ json: string }>();
  return json({ accepted: r.accepted, skipped: r.skipped, rejected: r.rejected, nonce: r.state.rngNonce, save: composeSave(r.state, stored ? JSON.parse(stored.json) as PlayerSave : null, adminSkipsReplay(env, u.role)) });
}
