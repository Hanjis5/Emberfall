import { describe, expect, it } from 'vitest';
import { bearer, guestSave, makeApp, PASSWORD, registerUser } from './helpers';
import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS, SESSION_TTL_MS } from '../src/auth';
import { PBKDF2_ITERATIONS } from '../src/crypto';

const rows = (app: ReturnType<typeof makeApp>, sql: string, ...p: unknown[]) => (app.env.DB as any).raw.prepare(sql).all(...p) as any[];

describe('register', () => {
  it('creates an account, returns a token, and stores only hashes', async () => {
    const app = makeApp();
    const r = await registerUser(app, 'Ana@Example.com', { displayName: 'AnaTheBold' });
    expect(r.status).toBe(201);
    expect(r.token.length).toBeGreaterThan(30);
    expect(JSON.stringify(r.body)).not.toMatch(/hash|salt|password/i);
    const acc = rows(app, 'SELECT * FROM accounts')[0];
    expect(acc.email).toBe('ana@example.com');
    expect(acc.password_hash).not.toContain(PASSWORD);
    expect(acc.password_iter).toBeGreaterThanOrEqual(100_000);
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(100_000);
    const sess = rows(app, 'SELECT * FROM sessions')[0];
    expect(sess.token_hash).not.toBe(r.token);
    expect(sess.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(sess.expires_at - sess.created_at).toBe(SESSION_TTL_MS);
    expect(SESSION_TTL_MS).toBe(30 * 86_400_000);
  });
  it('uses a different random salt per user, so equal passwords give different hashes', async () => {
    const app = makeApp();
    await registerUser(app, 'a@example.com'); await registerUser(app, 'b@example.com');
    const [a, b] = rows(app, 'SELECT password_hash h, password_salt s FROM accounts ORDER BY email');
    expect(a.s).not.toBe(b.s); expect(a.h).not.toBe(b.h);
  });
  it('rejects duplicate email, bad email, short password and bad display names', async () => {
    const app = makeApp();
    expect((await registerUser(app, 'a@example.com')).status).toBe(201);
    expect((await registerUser(app, 'A@EXAMPLE.COM')).body.error).toBe('email_taken');
    expect((await registerUser(app, 'nope')).body.error).toBe('invalid_email');
    expect((await app.call('POST', '/v1/auth/register', { email: 'c@example.com', password: 'short' })).body.error).toBe('invalid_password');
    expect((await registerUser(app, 'd@example.com', { displayName: 'ab' })).body.error).toBe('invalid_display_name');
    expect((await registerUser(app, 'e@example.com', { displayName: 'has space' })).body.error).toBe('invalid_display_name');
    expect((await registerUser(app, 'f@example.com', { displayName: 'Sh1tlord' })).body.error).toBe('invalid_display_name');
  });
  it('Google sign-in answers 503 not_configured while GOOGLE_CLIENT_ID is empty', async () => {
    const app = makeApp();
    const r = await app.call('POST', '/v1/auth/google', {});
    expect(r.status).toBe(503); expect(r.body.error).toBe('not_configured');
  });
});

describe('login', () => {
  it('logs in with the right password and the token works', async () => {
    const app = makeApp();
    const reg = await registerUser(app, 'a@example.com');
    const r = await app.call('POST', '/v1/auth/login', { email: 'A@example.com', password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.body.accountId).toBe(reg.accountId);
    expect((await app.call('GET', '/v1/profile', undefined, bearer(r.body.token))).body.email).toBe('a@example.com');
  });
  it('rejects a wrong password and an unknown email with the same answer', async () => {
    const app = makeApp();
    await registerUser(app, 'a@example.com');
    const bad = await app.call('POST', '/v1/auth/login', { email: 'a@example.com', password: 'wrong password!' });
    const unknown = await app.call('POST', '/v1/auth/login', { email: 'zz@example.com', password: 'wrong password!' });
    expect(bad.status).toBe(401); expect(unknown.status).toBe(401);
    expect(bad.body.error).toBe(unknown.body.error);
    expect(JSON.stringify(bad.body)).not.toMatch(/hash|salt/i);
  });
  it('rate-limits to 5 failures per 15 minutes per email, even with the right password after', async () => {
    const app = makeApp();
    await registerUser(app, 'a@example.com');
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      expect((await app.call('POST', '/v1/auth/login', { email: 'a@example.com', password: 'nope nope nope' }, { 'CF-Connecting-IP': `9.9.9.${i}` })).status).toBe(401);
    }
    const locked = await app.call('POST', '/v1/auth/login', { email: 'a@example.com', password: PASSWORD }, { 'CF-Connecting-IP': '8.8.8.8' });
    expect(locked.status).toBe(429); expect(locked.body.error).toBe('locked'); expect(locked.body.retryAfterSec).toBeGreaterThan(0);
    app.clock.t += LOGIN_WINDOW_MS + 1000;
    expect((await app.call('POST', '/v1/auth/login', { email: 'a@example.com', password: PASSWORD }, { 'CF-Connecting-IP': '8.8.8.8' })).status).toBe(200);
  });
  it('rate-limits per IP across different emails', async () => {
    const app = makeApp();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await app.call('POST', '/v1/auth/login', { email: `u${i}@example.com`, password: 'nope nope nope' }, { 'CF-Connecting-IP': '7.7.7.7' });
    const r = await app.call('POST', '/v1/auth/login', { email: 'fresh@example.com', password: 'nope nope nope' }, { 'CF-Connecting-IP': '7.7.7.7' });
    expect(r.status).toBe(429);
    expect((await app.call('POST', '/v1/auth/login', { email: 'fresh@example.com', password: 'nope nope nope' }, { 'CF-Connecting-IP': '6.6.6.6' })).status).toBe(401);
  });
});

describe('sessions', () => {
  it('expire after 30 days and logout kills them', async () => {
    const app = makeApp();
    const r = await registerUser(app, 'a@example.com');
    expect((await app.call('GET', '/v1/profile', undefined, bearer(r.token))).status).toBe(200);
    app.clock.t += SESSION_TTL_MS - 1000;
    expect((await app.call('GET', '/v1/profile', undefined, bearer(r.token))).status).toBe(200);
    app.clock.t += 2000;
    expect((await app.call('GET', '/v1/profile', undefined, bearer(r.token))).status).toBe(401);
    const l = await app.call('POST', '/v1/auth/login', { email: 'a@example.com', password: PASSWORD });
    expect((await app.call('POST', '/v1/auth/logout', undefined, bearer(l.body.token))).status).toBe(204);
    expect((await app.call('GET', '/v1/profile', undefined, bearer(l.body.token))).status).toBe(401);
  });
});

describe('guest upgrade', () => {
  it('starts from the fixed new-player baseline: a device save with no history proves nothing, so the account starts fresh (and it is logged)', async () => {
    const app = makeApp();
    const guest = guestSave('acc_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', (s) => ({ ...s, rngNonce: 42, progress: { ...s.progress, clearedStages: { c1s1: 3, c1s2: 2 } }, currencies: { ...s.currencies, diamonds: 777 } }));
    const r = await registerUser(app, 'a@example.com', { guestSave: guest, genesis: null });
    expect(r.status).toBe(201);
    expect(r.body.accountId).toBe(guest.accountId);                                   // the id (and so the seed stream) is kept
    expect(r.body.freshStart).toBe(true);
    const got = await app.call('GET', '/v1/save', undefined, bearer(r.token));
    expect(got.body.save.rngNonce).toBe(0); expect(got.body.save.progress.clearedStages).toEqual({});
    expect(got.body.save.currencies).toEqual({ gold: 5000, diamonds: 600 });
    const log = JSON.parse((app.env.DB as any).raw.prepare("SELECT detail FROM security_log WHERE kind = 'genesis'").get().detail);
    expect(log).toMatchObject({ why: 'fresh_start_no_history', deviceNonce: 42 });
  });
  it('refuses a guest id already claimed by another account', async () => {
    const app = makeApp();
    const g = guestSave();
    expect((await registerUser(app, 'a@example.com', { guestSave: g })).status).toBe(201);
    expect((await registerUser(app, 'b@example.com', { guestSave: g })).body.error).toBe('account_exists');
  });
  it('rejects a malformed guest save', async () => {
    const app = makeApp();
    expect((await registerUser(app, 'a@example.com', { guestSave: { accountId: 'x' } })).body.error).toBe('invalid_save');
  });
});
