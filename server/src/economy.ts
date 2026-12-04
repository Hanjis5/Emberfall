import { authenticate } from './auth';
import type { Env } from './env';
import { MAX_TXNS_PER_CLAIM, applyTxns, composeSave, createGenesis, loadAuth } from './ledger';
import { adminSkipsReplay, err, json, now, readJson } from './util';
import type { PlayerSave } from '../../src/core/types';

/** Makes sure the account has an authoritative state (a fresh genesis for accounts that somehow have none). */
export async function ensureAuth(env: Env, accountId: string): Promise<boolean> {
  if (await loadAuth(env, accountId)) return true;
  await createGenesis(env, accountId, now(env), 'first_use');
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
  await ensureAuth(env, u.accountId);
  const r = await applyTxns(env, u.accountId, body.txns, { squad: body.squad }, adminSkipsReplay(env, u.role));
  const stored = await env.DB.prepare('SELECT json FROM saves WHERE account_id = ?').bind(u.accountId).first<{ json: string }>();
  return json({ accepted: r.accepted, skipped: r.skipped, rejected: r.rejected, nonce: r.state.rngNonce, save: composeSave(r.state, stored ? JSON.parse(stored.json) as PlayerSave : null, adminSkipsReplay(env, u.role)) });
}
