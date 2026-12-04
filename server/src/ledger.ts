// The server's authoritative economy: per-account state rebuilt only by replaying client transactions with the shared engine.
import type { EconomyTxn, TxnKind } from '../../src/core/economy';
import type { MailMsg, PlayerSave } from '../../src/core/types';
import { applyDailyLogin, bookkeep, dailyIdsOf } from '../../src/engine/bookkeep';
import { mergeMail } from '../../src/engine/mail';
import { bossOfDay, findAnyStage } from '../../src/engine/modes';
import { verifyBossProof, verifyStageClaim } from '../../src/engine/replay';
import { replayTxnDetailed } from '../../src/services/economy';
import { sanitizeBaseline } from './baseline';
import { CONTENT } from './content';
import type { Env } from './env';
import { now } from './util';

const DAILY_IDS = dailyIdsOf(CONTENT.quests);
/** How far ahead of the server clock a transaction may be stamped (device clocks drift). */
export const CLOCK_SKEW_MS = 10 * 60_000;
export const MAX_TXNS_PER_CLAIM = 200;

/** Kinds the server will replay. Purchases and promo codes need server-side receipt/promo tables that do not exist yet; admin edits are not replayable. */
const REPLAYABLE = new Set<TxnKind>(['stage_clear', 'sweep', 'energy', 'energy_refill', 'energy_free', 'quest_claim', 'summon', 'level_up', 'star_up', 'ascend', 'gear_enhance', 'gear_salvage',
  'equip', 'shop_visit', 'boss_trial', 'boss_start', 'boss_settle', 'shop_convert', 'daily_chest', 'mail_claim']);
export const UNSUPPORTED_ONLINE = new Set<TxnKind>(['purchase', 'promo_redeem', 'admin', 'starter']);

export async function logSecurity(env: Env, accountId: string | null, kind: string, detail: unknown): Promise<void> {
  await env.DB.prepare('INSERT INTO security_log (at, account_id, kind, detail) VALUES (?, ?, ?, ?)').bind(now(env), accountId, kind, JSON.stringify(detail).slice(0, 4000)).run();
}

interface AuthRow { nonce: number; last_at: number; json: string }
export async function loadAuth(env: Env, accountId: string): Promise<{ save: PlayerSave; lastAt: number } | null> {
  const r = await env.DB.prepare('SELECT nonce, last_at, json FROM auth_state WHERE account_id = ?').bind(accountId).first<AuthRow>();
  return r ? { save: JSON.parse(r.json) as PlayerSave, lastAt: r.last_at } : null;
}

/** Creates the account's authoritative state from an uploaded save (clamped; see baseline.ts). Returns the clamped state. */
export async function importBaseline(env: Env, accountId: string, uploaded: PlayerSave, why: string): Promise<PlayerSave> {
  const { save, notes } = sanitizeBaseline(uploaded, accountId);
  const text = JSON.stringify(save), t = now(env);
  await env.DB.prepare('INSERT INTO auth_state (account_id, nonce, last_at, baseline_json, json, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(accountId, save.rngNonce, 0, text, text, t).run();
  await logSecurity(env, accountId, 'baseline_import', { why, nonce: save.rngNonce, heroes: save.heroes.length, gear: save.gear.length, gold: save.currencies.gold, diamonds: save.currencies.diamonds, clamped: notes });
  return save;
}

/** Re-baselines an admin-role account from its upload (dev tooling). Logged. Never available to player accounts. */
export async function adminRebaseline(env: Env, accountId: string, uploaded: PlayerSave): Promise<PlayerSave> {
  const { save } = sanitizeBaseline(uploaded, accountId);
  const text = JSON.stringify(save);
  await env.DB.prepare('UPDATE auth_state SET nonce = ?, last_at = 0, baseline_json = ?, json = ?, updated_at = ? WHERE account_id = ?').bind(save.rngNonce, text, text, now(env), accountId).run();
  await env.DB.prepare('DELETE FROM txns WHERE account_id = ?').bind(accountId).run();
  await logSecurity(env, accountId, 'admin_rebaseline', { nonce: save.rngNonce });
  return save;
}

async function deliverMail(env: Env, s: PlayerSave, accountId: string, at: number): Promise<PlayerSave> {
  const rows = await env.DB.prepare('SELECT id, title, body, reward, sent_at AS sentAt, expires_at AS expiresAt FROM mail WHERE account_id = ? AND sent_at <= ? ORDER BY sent_at').bind(accountId, at)
    .all<{ id: string; title: string; body: string; reward: string | null; sentAt: number; expiresAt: number | null }>();
  const msgs: MailMsg[] = rows.results.map((r) => ({ id: r.id, title: r.title, body: r.body, sentAt: r.sentAt, source: 'server', ...(r.expiresAt ? { expiresAt: r.expiresAt } : {}), ...(r.reward ? { reward: JSON.parse(r.reward) } : {}) }));
  return msgs.length ? mergeMail(s, msgs, at) : s;
}

export interface ClaimResult { accepted: number[]; skipped: number; rejected: { nonce: number; kind: string; reason: string } | null; state: PlayerSave }

const isTxn = (t: unknown): t is EconomyTxn => {
  const x = t as Partial<EconomyTxn> | null;
  return !!x && typeof x === 'object' && typeof x.kind === 'string' && Number.isInteger(x.nonce) && Number.isInteger(x.seed) && typeof x.at === 'number' && Number.isFinite(x.at)
    && !!x.deltas && typeof x.deltas.gold === 'number' && typeof x.deltas.diamonds === 'number' && 'result' in x;
};

/**
 * Applies the client's transactions in nonce order. Each one must follow directly from the server's own state (same nonce, seed from the
 * cloud account id, timestamp not in the past or far future) and must replay to the same deltas and result. Stage clears and boss settles
 * are also verified by replaying the battle from the server's heroes. The first rejected transaction stops the batch; earlier ones stay applied.
 */
export async function applyTxns(env: Env, accountId: string, txns: unknown[], client: { squad?: unknown }, trusted = false): Promise<ClaimResult> {
  const auth = await loadAuth(env, accountId);
  if (!auth) throw new Error('no_baseline');
  if (trusted) {                                       // owner-granted admin role: dev edits are accepted when the full save is uploaded (see adminRebaseline); nothing is replayed
    const nonces = txns.filter(isTxn).map((t) => t.nonce);
    await logSecurity(env, accountId, 'admin_batch_trusted', { count: nonces.length });
    return { accepted: nonces, skipped: 0, rejected: null, state: { ...auth.save, rngNonce: Math.max(auth.save.rngNonce, ...nonces.map((x) => x + 1)) } };
  }
  const tz = (await env.DB.prepare('SELECT tz_offset_min FROM accounts WHERE account_id = ?').bind(accountId).first<{ tz_offset_min: number }>())?.tz_offset_min ?? 0;
  let state = auth.save, lastAt = auth.lastAt;
  const nowMs = now(env), accepted: number[] = [];
  let skipped = 0, rejected: ClaimResult['rejected'] = null;
  const rows: { txn: EconomyTxn; at: number }[] = [];
  const reject = async (txn: { nonce: number; kind: string }, reason: string, detail: unknown = null) => {
    rejected = { nonce: txn.nonce, kind: txn.kind, reason };
    await logSecurity(env, accountId, 'txn_rejected', { nonce: txn.nonce, kind: txn.kind, reason, detail });
  };

  const sorted = txns.slice(0, MAX_TXNS_PER_CLAIM).filter(isTxn).sort((a, b) => a.nonce - b.nonce);
  for (const txn of sorted) {
    if (txn.nonce < state.rngNonce) { skipped++; continue; }                       // already applied: a retried batch is harmless
    if (txn.nonce > state.rngNonce) { await reject(txn, 'nonce_gap'); break; }
    if (UNSUPPORTED_ONLINE.has(txn.kind) || !REPLAYABLE.has(txn.kind)) { await reject(txn, 'unsupported_online'); break; }
    if (txn.at < lastAt) { await reject(txn, 'clock_backwards'); break; }
    if (txn.at > nowMs + CLOCK_SKEW_MS) { await reject(txn, 'clock_ahead'); break; }

    // Facts the engine cannot recompute from state alone are checked first.
    const inp = (txn.input ?? {}) as Record<string, any>;
    let squad: string[] | null = null;
    let seedKind: string | null = null, seed = 0;
    if (txn.kind === 'energy_free' && inp.tzOffsetMin !== tz) { await reject(txn, 'tz_mismatch', { sent: inp.tzOffsetMin, stored: tz }); break; }   // the device's own offset is never trusted
    if (txn.kind === 'stage_clear') {
      const stage = findAnyStage(String(inp.stageId), CONTENT.chapters, CONTENT.enemies);
      if (!stage || !inp.claim) { await reject(txn, 'unknown_stage'); break; }
      const v = verifyStageClaim(state, stage, inp.claim, CONTENT);
      if (!v.ok) { await reject(txn, v.reason); break; }
      squad = v.squad; seedKind = 'stage'; seed = inp.claim.seed;
      const ticket = await env.DB.prepare('DELETE FROM battle_tickets WHERE id = (SELECT id FROM battle_tickets WHERE account_id = ? AND stage_id = ? ORDER BY id LIMIT 1)').bind(accountId, stage.id).run() as { meta?: { changes?: number } };
      if (ticket.meta?.changes === 0) { await reject(txn, 'no_battle_ticket'); break; }
    } else if (txn.kind === 'boss_settle') {
      const v = verifyBossProof(state, bossOfDay(txn.at), Number(inp.damage), inp.proof, CONTENT);
      if (!v.ok) { await reject(txn, v.reason); break; }
      squad = v.squad; seedKind = 'boss'; seed = inp.proof.seed;
    }
    if (seedKind) {
      const fresh = await env.DB.prepare('INSERT OR IGNORE INTO claim_seeds (account_id, seed, kind, used_at) VALUES (?, ?, ?, ?)').bind(accountId, seed, seedKind, nowMs).run() as { meta?: { changes?: number } };
      if (fresh.meta?.changes === 0) { await reject(txn, 'seed_reused'); break; }
    }

    // Replay the transaction itself. The client's minute-timer may or may not have run the daily reset before it, so accept either state.
    let s0 = txn.kind === 'mail_claim' ? await deliverMail(env, state, accountId, txn.at) : state;
    const withDaily = applyDailyLogin(s0, txn.at, DAILY_IDS);
    let r = replayTxnDetailed(withDaily, txn, CONTENT);
    if (!r.match && withDaily !== s0) { const alt = replayTxnDetailed(s0, txn, CONTENT); if (alt.match) r = alt; }
    if (!r.match || !r.save) { await reject(txn, r.reason ?? 'result_mismatch'); break; }

    state = bookkeep(r.save, txn.at, CONTENT.quests);
    if (squad) state = { ...state, squad };
    state = { ...state, ledger: [] };
    lastAt = txn.at;
    accepted.push(txn.nonce);
    rows.push({ txn, at: txn.at });
    if (txn.kind === 'energy' && typeof inp.stageId === 'string') await env.DB.prepare('INSERT INTO battle_tickets (account_id, stage_id, nonce) VALUES (?, ?, ?)').bind(accountId, inp.stageId, txn.nonce).run();
  }

  if (client.squad !== undefined && Array.isArray(client.squad)) {
    const owned = new Set(state.heroes.map((h) => h.uid));
    const sq = client.squad.filter((u, i, a): u is string => typeof u === 'string' && owned.has(u) && a.indexOf(u) === i).slice(0, 4);
    if (sq.length) state = { ...state, squad: sq };
  }
  if (accepted.length || state !== auth.save) {
    const t = now(env);
    const stmts = rows.map(({ txn }) => env.DB.prepare('INSERT INTO txns (txn_id, account_id, nonce, kind, seed, at, input, result, d_gold, d_diamonds, verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
      .bind(`${accountId}:${txn.nonce}`, accountId, txn.nonce, txn.kind, txn.seed, txn.at, JSON.stringify(txn.input ?? null), JSON.stringify(txn.result ?? null), txn.deltas.gold, txn.deltas.diamonds));
    stmts.push(env.DB.prepare('UPDATE auth_state SET nonce = ?, last_at = ?, json = ?, updated_at = ? WHERE account_id = ?').bind(state.rngNonce, lastAt, JSON.stringify(state), t, accountId));
    await env.DB.batch(stmts);
  }
  return { accepted, skipped, rejected, state };
}

/** Rebuilds an account's state from its baseline and its stored txns. The result must equal auth_state: a self-check on the ledger. */
export async function rebuildFromLedger(env: Env, accountId: string): Promise<PlayerSave | null> {
  const base = await env.DB.prepare('SELECT baseline_json FROM auth_state WHERE account_id = ?').bind(accountId).first<{ baseline_json: string }>();
  if (!base) return null;
  const rows = await env.DB.prepare('SELECT kind, nonce, seed, at, input, result, d_gold, d_diamonds FROM txns WHERE account_id = ? ORDER BY nonce').bind(accountId)
    .all<{ kind: TxnKind; nonce: number; seed: number; at: number; input: string; result: string; d_gold: number; d_diamonds: number }>();
  let s = JSON.parse(base.baseline_json) as PlayerSave;
  for (const r of rows.results) {
    const txn: EconomyTxn = { id: `${accountId}:${r.nonce}`, kind: r.kind, at: r.at, nonce: r.nonce, seed: r.seed, input: JSON.parse(r.input), deltas: { gold: r.d_gold, diamonds: r.d_diamonds }, result: JSON.parse(r.result) };
    let s0 = r.kind === 'mail_claim' ? await deliverMail(env, s, accountId, r.at) : s;
    const withDaily = applyDailyLogin(s0, r.at, DAILY_IDS);
    let rep = replayTxnDetailed(withDaily, txn, CONTENT);
    if (!rep.match && withDaily !== s0) { const alt = replayTxnDetailed(s0, txn, CONTENT); if (alt.match) rep = alt; }
    if (!rep.match || !rep.save) throw new Error(`ledger does not replay at nonce ${r.nonce}: ${rep.reason}`);
    s = { ...bookkeep(rep.save, r.at, CONTENT.quests), ledger: [] };
    // battle claims carry their own squad; the stored state's squad is replayed from the txn inputs below
    const inp = txn.input as Record<string, any>;
    const sq = r.kind === 'stage_clear' ? inp?.claim?.squad : r.kind === 'boss_settle' ? inp?.proof?.squad : null;
    if (Array.isArray(sq)) s = { ...s, squad: sq };
  }
  return s;
}

/**
 * The save a client sees: the server's economic state, plus the fields the player owns (squad, display name, tutorial flags).
 * Player-owned fields are validated here, never trusted: the squad can only hold heroes the server says the player has.
 */
export function composeSave(auth: PlayerSave, stored: PlayerSave | null, isAdmin = false): PlayerSave {
  if (!stored) return { ...auth, flags: { ...auth.flags, isAdmin } };
  const owned = new Set(auth.heroes.map((h) => h.uid));
  const squad = (Array.isArray(stored.squad) ? stored.squad : []).filter((u, i, a) => owned.has(u) && a.indexOf(u) === i).slice(0, 4);
  const sFt = stored.flags?.ftue, aFt = auth.flags.ftue;
  const ftue = aFt || sFt ? { ...(sFt ?? aFt!), ...(aFt ?? {}), squadDone: !!(aFt?.squadDone || sFt?.squadDone), skipped: !!(aFt?.skipped || sFt?.skipped), rareGiven: !!aFt?.rareGiven,
    step: ((): NonNullable<PlayerSave['flags']['ftue']>['step'] => { const o = ['fight', 'summon', 'squad', 'quest', 'done'] as const; const a = o.indexOf(aFt?.step ?? 'fight'), b = o.indexOf(sFt?.step ?? 'fight'); return o[Math.max(a, b)]!; })() } : undefined;
  return {
    ...auth, squad: squad.length ? squad : auth.squad,
    displayName: typeof stored.displayName === 'string' ? stored.displayName.slice(0, 40) : auth.displayName,
    createdAt: Number.isFinite(stored.createdAt) ? stored.createdAt : auth.createdAt, lastSeen: Number.isFinite(stored.lastSeen) ? stored.lastSeen : auth.lastSeen,
    flags: { isAdmin, tutorialDone: !!(auth.flags.tutorialDone || stored.flags?.tutorialDone), ...(ftue ? { ftue } : {}) },
  };
}
