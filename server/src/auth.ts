import { displayNameProblem } from '../../src/core/displayName';
import { hashPassword, newAccountId, newToken, pbkdf2, sha256Hex, timingSafeEqual, PBKDF2_ITERATIONS } from './crypto';
import type { Env } from './env';
import { CLOCK_SKEW_MS, composeSave, createGenesis, logSecurity } from './ledger';
import { insertFirstSave, parseSaveBody } from './save';
import { DAY_MS, clientIp, err, json, now, readJson } from './util';
import { googleClientIds, verifyGoogleIdToken } from './google';

export const SESSION_TTL_MS = 30 * DAY_MS;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;
const REGISTER_MAX_PER_HOUR = 10;
export const TZ_CHANGE_COOLDOWN_MS = 7 * DAY_MS;
const validTz = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= -720 && v <= 840;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;
// Fixed dummy so an unknown email costs the same PBKDF2 time as a known one.
const DUMMY_SALT = 'AAAAAAAAAAAAAAAAAAAAAA==';

export interface AuthedUser { accountId: string; role: 'player' | 'admin' | 'support' }

const normEmail = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
};

async function roleOf(env: Env, accountId: string): Promise<AuthedUser['role']> {
  const r = await env.DB.prepare('SELECT role FROM admin_roles WHERE account_id = ?').bind(accountId).first<{ role: 'admin' | 'support' }>();
  return r?.role ?? 'player';
}

async function createSession(env: Env, accountId: string): Promise<{ token: string; expiresAt: number }> {
  const token = newToken(), t = now(env), expiresAt = t + SESSION_TTL_MS;
  await env.DB.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256Hex(token), accountId, t, expiresAt).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t).run();
  return { token, expiresAt };
}

/** Bearer token -> account, or null (missing, unknown, expired, banned). */
export async function authenticate(req: Request, env: Env): Promise<AuthedUser | null> {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) return null;
  const row = await env.DB.prepare('SELECT s.account_id AS id, a.banned AS banned FROM sessions s JOIN accounts a ON a.account_id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?')
    .bind(await sha256Hex(m[1]!), now(env)).first<{ id: string; banned: number }>();
  if (!row || row.banned) return null;
  return { accountId: row.id, role: await roleOf(env, row.id) };
}

async function failuresIn(env: Env, key: string, since: number): Promise<{ n: number; oldest: number }> {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n, MIN(at) AS oldest FROM login_failures WHERE key = ? AND at > ?').bind(key, since).first<{ n: number; oldest: number | null }>();
  return { n: r?.n ?? 0, oldest: r?.oldest ?? 0 };
}
const recordFailure = (env: Env, key: string) => env.DB.prepare('INSERT INTO login_failures (key, at) VALUES (?, ?)').bind(key, now(env)).run();

interface NewAccountInput { displayName: string | null; tz: number; guestSave: ReturnType<typeof parseSaveBody> | null; accountId: string; genesis: unknown }
/** The fields a new account takes from the request (password and Google sign-up share them). Returns a ready error Response on bad input. */
async function parseNewAccount(env: Env, body: Record<string, unknown>, email: string | null): Promise<NewAccountInput | Response> {
  let displayName: string | null = null;
  if (body.displayName !== undefined && body.displayName !== null && body.displayName !== '') {
    if (typeof body.displayName !== 'string' || displayNameProblem(body.displayName)) return err('invalid_display_name', 400);
    displayName = body.displayName;
  }
  if (body.tzOffsetMin !== undefined && !validTz(body.tzOffsetMin)) return err('invalid_tz', 400);
  const tz = (body.tzOffsetMin as number | undefined) ?? 0;
  let accountId = newAccountId();
  let guestSave: ReturnType<typeof parseSaveBody> | null = null;
  if (body.guestSave !== undefined) {
    guestSave = parseSaveBody(body.guestSave);
    if (!guestSave.ok) return err(guestSave.error, 400);
    accountId = guestSave.save.accountId;
    if (await env.DB.prepare('SELECT 1 AS x FROM accounts WHERE account_id = ?').bind(accountId).first()) return err('account_exists', 409);
  }
  if (email && await env.DB.prepare('SELECT 1 AS x FROM accounts WHERE email = ?').bind(email).first()) return err('email_taken', 409);
  if (displayName && await env.DB.prepare('SELECT 1 AS x FROM accounts WHERE display_name = ?').bind(displayName).first()) return err('display_name_taken', 409);
  return { displayName, tz, guestSave, accountId, genesis: body.genesis };
}

/**
 * Creates the account row + its first identity, then the authoritative state (always the fixed new-player baseline), the first save
 * and a session. Shared by password registration and Google sign-up, so both start accounts the same way.
 */
async function createAccount(env: Env, n: NewAccountInput, login: { email: string | null; password: { hash: string; salt: string; iterations: number } | null; identity: { provider: 'local_password' | 'google'; externalId: string } },
  extra: Record<string, unknown> = {}): Promise<Response> {
  const t = now(env), { accountId, displayName, tz, guestSave } = n;
  const h = login.password;
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO accounts (account_id, email, password_hash, password_salt, password_iter, display_name, tz_offset_min, tz_changed_at, guest, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)')
        .bind(accountId, login.email, h?.hash ?? null, h?.salt ?? null, h?.iterations ?? null, displayName, tz, t, t),
      env.DB.prepare('INSERT INTO identities (provider, external_id, account_id, linked_at) VALUES (?, ?, ?, ?)').bind(login.identity.provider, login.identity.externalId, accountId, t),
    ]);
  } catch { return err(login.identity.provider === 'google' ? 'account_exists' : 'email_taken', 409); }
  // The account always starts from the fixed new-player baseline. A device that kept its complete transaction history says so by
  // sending genesis.createdAt, and then uploads that history (POST /v1/economy/claim) to be replayed. Without it the account starts fresh.
  const g = n.genesis as { createdAt?: unknown } | null | undefined;
  const hasHistory = !!g && typeof g.createdAt === 'number' && Number.isFinite(g.createdAt) && g.createdAt <= t + CLOCK_SKEW_MS && g.createdAt > Date.UTC(2020, 0, 1);
  const base = await createGenesis(env, accountId, hasHistory ? (g!.createdAt as number) : t,
    hasHistory ? 'history_pending' : guestSave ? 'fresh_start_no_history' : 'new_account', guestSave?.ok ? { deviceNonce: guestSave.save.rngNonce } : {});
  const registeredView = composeSave(base, guestSave?.ok ? guestSave.save : null, false);
  await insertFirstSave(env, accountId, registeredView, JSON.stringify(registeredView));
  const s = await createSession(env, accountId);
  return json({ token: s.token, expiresAt: s.expiresAt, accountId, role: 'player', displayName, tzOffsetMin: tz, upgraded: !!guestSave?.ok, freshStart: !hasHistory, save: registeredView, ...extra }, 201);
}

export async function register(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req);
  if (!body) return err('invalid_body', 400);
  const email = normEmail(body.email);
  if (!email) return err('invalid_email', 400);
  const password = body.password;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || password.toLowerCase() === email) return err('invalid_password', 400, { detail: 'Use 8 to 128 characters.' });
  if (body.displayName !== undefined && body.displayName !== null && body.displayName !== '' && (typeof body.displayName !== 'string' || displayNameProblem(body.displayName))) return err('invalid_display_name', 400);
  if (body.tzOffsetMin !== undefined && !validTz(body.tzOffsetMin)) return err('invalid_tz', 400);
  const t = now(env), ip = `reg:${clientIp(req)}`;
  if ((await failuresIn(env, ip, t - 3_600_000)).n >= REGISTER_MAX_PER_HOUR) return err('rate_limited', 429);
  const n = await parseNewAccount(env, body, email);
  if (n instanceof Response) return n;
  const h = await hashPassword(password);
  const res = await createAccount(env, n, { email, password: h, identity: { provider: 'local_password', externalId: email } });
  if (res.status === 201) await recordFailure(env, ip);
  return res;
}

async function sessionReply(env: Env, accountId: string, extra: Record<string, unknown> = {}): Promise<Response> {
  const s = await createSession(env, accountId);
  const d = await env.DB.prepare('SELECT display_name, tz_offset_min FROM accounts WHERE account_id = ?').bind(accountId).first<{ display_name: string | null; tz_offset_min: number }>();
  return json({ token: s.token, expiresAt: s.expiresAt, accountId, role: await roleOf(env, accountId), displayName: d?.display_name ?? null, tzOffsetMin: d?.tz_offset_min ?? 0, ...extra });
}

/**
 * POST /v1/auth/google  { idToken, guestSave?, genesis?, tzOffsetMin?, displayName? }   (optional Bearer session = link to that account)
 * The ID token is verified here (Google's JWKS signature, iss, aud = GOOGLE_CLIENT_ID, exp/iat, email_verified); nothing in the body is trusted
 * on its own. The Google account (`sub`) maps to one account in `identities`:
 *  - already linked: signs in to that account (200, same session as password login). With a Bearer session for a different account: 409.
 *  - not linked, Bearer session present: links it to the signed-in account (200, linked:true). One Google account per Emberfall account.
 *  - not linked, no session: creates an account exactly like register (201) - unless its email already belongs to a password account
 *    (409 link_required: log in with the password, then link), so a Google sign-in can never take over an existing account.
 */
export async function googleSignIn(req: Request, env: Env): Promise<Response> {
  if (!googleClientIds(env).length) return err('not_configured', 503, { detail: 'Google sign-in is not configured on this server (GOOGLE_CLIENT_ID).' });
  const body = await readJson(req);
  if (!body) return err('invalid_body', 400);
  const t = now(env), ipKey = `gsi:${clientIp(req)}`;
  if ((await failuresIn(env, ipKey, t - LOGIN_WINDOW_MS)).n >= LOGIN_MAX_FAILURES * 4) return err('rate_limited', 429);
  const v = await verifyGoogleIdToken(env, body.idToken);
  if (!v.ok) {
    if (v.reason === 'jwks_unavailable') return err('google_unavailable', 503);
    await recordFailure(env, ipKey);
    return err('invalid_token', 401, { reason: v.reason });
  }
  const c = v.claims;
  if (!c.emailVerified || !c.email) return err('email_not_verified', 401);
  const current = /^Bearer\s+\S+$/.test(req.headers.get('Authorization') ?? '') ? await authenticate(req, env) : null;
  if (req.headers.get('Authorization') && !current) return err('unauthorized', 401);
  const linked = await env.DB.prepare('SELECT i.account_id AS id, a.banned AS banned FROM identities i JOIN accounts a ON a.account_id = i.account_id WHERE i.provider = ? AND i.external_id = ?')
    .bind('google', c.sub).first<{ id: string; banned: number }>();
  if (linked) {
    if (current && current.accountId !== linked.id) return err('google_linked_elsewhere', 409);
    if (linked.banned) return err('banned', 403);
    return sessionReply(env, linked.id, { created: false, linked: false });
  }
  if (current) {
    const has = await env.DB.prepare('SELECT 1 AS x FROM identities WHERE provider = ? AND account_id = ?').bind('google', current.accountId).first();
    if (has) return err('google_already_linked', 409);
    await env.DB.prepare('INSERT INTO identities (provider, external_id, account_id, linked_at) VALUES (?, ?, ?, ?)').bind('google', c.sub, current.accountId, t).run();
    await logSecurity(env, current.accountId, 'identity_linked', { provider: 'google' });
    return sessionReply(env, current.accountId, { created: false, linked: true });
  }
  const email = normEmail(c.email);
  if (email && await env.DB.prepare('SELECT 1 AS x FROM accounts WHERE email = ?').bind(email).first()) return err('link_required', 409, { detail: 'An account with this email exists. Log in with its password, then link Google.' });
  const regKey = `reg:${clientIp(req)}`;
  if ((await failuresIn(env, regKey, t - 3_600_000)).n >= REGISTER_MAX_PER_HOUR) return err('rate_limited', 429);
  const n = await parseNewAccount(env, body, null);
  if (n instanceof Response) return n;
  const res = await createAccount(env, n, { email, password: null, identity: { provider: 'google', externalId: c.sub } }, { created: true, linked: false });
  if (res.status === 201) await recordFailure(env, regKey);
  return res;
}

export async function login(req: Request, env: Env): Promise<Response> {
  const body = await readJson(req, 10_000);
  const email = normEmail(body?.email);
  if (!body || !email || typeof body.password !== 'string' || body.password.length > 128) return err('bad_credentials', 401);
  const t = now(env), since = t - LOGIN_WINDOW_MS, ipKey = `ip:${clientIp(req)}`, emailKey = `email:${email}`;
  const [fe, fi] = await Promise.all([failuresIn(env, emailKey, since), failuresIn(env, ipKey, since)]);
  if (fe.n >= LOGIN_MAX_FAILURES || fi.n >= LOGIN_MAX_FAILURES) {
    const oldest = fe.n >= LOGIN_MAX_FAILURES ? fe.oldest : fi.oldest;
    return err('locked', 429, { retryAfterSec: Math.max(1, Math.ceil((oldest + LOGIN_WINDOW_MS - t) / 1000)) });
  }
  const a = await env.DB.prepare('SELECT account_id, password_hash, password_salt, password_iter, banned FROM accounts WHERE email = ?').bind(email)
    .first<{ account_id: string; password_hash: string | null; password_salt: string | null; password_iter: number | null; banned: number }>();
  const derived = await pbkdf2(body.password, a?.password_salt ?? DUMMY_SALT, a?.password_iter ?? PBKDF2_ITERATIONS);
  if (!a || !a.password_hash || !timingSafeEqual(derived, a.password_hash)) {
    await recordFailure(env, emailKey); await recordFailure(env, ipKey);
    return err('bad_credentials', 401);
  }
  if (a.banned) return err('banned', 403);
  await env.DB.prepare('DELETE FROM login_failures WHERE key = ? OR at < ?').bind(emailKey, t - LOGIN_WINDOW_MS * 4).run();
  const s = await createSession(env, a.account_id);
  const d = await env.DB.prepare('SELECT display_name, tz_offset_min FROM accounts WHERE account_id = ?').bind(a.account_id).first<{ display_name: string | null; tz_offset_min: number }>();
  return json({ token: s.token, expiresAt: s.expiresAt, accountId: a.account_id, role: await roleOf(env, a.account_id), displayName: d?.display_name ?? null, tzOffsetMin: d?.tz_offset_min ?? 0 });
}

export async function logout(req: Request, env: Env): Promise<Response> {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('Authorization') ?? '');
  if (m) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(m[1]!)).run();
  return new Response(null, { status: 204 });
}

export async function getProfile(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const a = await env.DB.prepare('SELECT email, display_name, tz_offset_min, tz_changed_at FROM accounts WHERE account_id = ?').bind(u.accountId).first<{ email: string | null; display_name: string | null; tz_offset_min: number; tz_changed_at: number }>();
  return json({ accountId: u.accountId, email: a?.email ?? null, displayName: a?.display_name ?? null, role: u.role, tzOffsetMin: a?.tz_offset_min ?? 0, tzChangeAllowedAt: (a?.tz_changed_at ?? 0) + TZ_CHANGE_COOLDOWN_MS });
}

export async function setDisplayName(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 2000);
  const name = body?.displayName;
  if (typeof name !== 'string') return err('invalid_display_name', 400);
  const problem = displayNameProblem(name);
  if (problem) return err('invalid_display_name', 400, { detail: problem });
  const taken = await env.DB.prepare('SELECT account_id FROM accounts WHERE display_name = ?').bind(name).first<{ account_id: string }>();
  if (taken && taken.account_id !== u.accountId) return err('display_name_taken', 409);
  await env.DB.prepare('UPDATE accounts SET display_name = ? WHERE account_id = ?').bind(name, u.accountId).run();
  return json({ displayName: name });
}

/** Changes the stored time zone. At most once every 7 days (registration counts as the first set); every change is logged. */
export async function setTimeZone(req: Request, env: Env): Promise<Response> {
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 500);
  if (!validTz(body?.tzOffsetMin)) return err('invalid_tz', 400);
  const a = await env.DB.prepare('SELECT tz_offset_min, tz_changed_at FROM accounts WHERE account_id = ?').bind(u.accountId).first<{ tz_offset_min: number; tz_changed_at: number }>();
  const t = now(env), allowedAt = (a?.tz_changed_at ?? 0) + TZ_CHANGE_COOLDOWN_MS;
  if (t < allowedAt) return err('tz_change_too_soon', 429, { retryAfterSec: Math.ceil((allowedAt - t) / 1000), tzChangeAllowedAt: allowedAt });
  if (a && a.tz_offset_min === body.tzOffsetMin) return json({ tzOffsetMin: a.tz_offset_min, tzChangeAllowedAt: allowedAt });
  await env.DB.prepare('UPDATE accounts SET tz_offset_min = ?, tz_changed_at = ? WHERE account_id = ?').bind(body.tzOffsetMin, t, u.accountId).run();
  await logSecurity(env, u.accountId, 'tz_change', { from: a?.tz_offset_min ?? 0, to: body.tzOffsetMin });
  return json({ tzOffsetMin: body.tzOffsetMin, tzChangeAllowedAt: t + TZ_CHANGE_COOLDOWN_MS });
}
