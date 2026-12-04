import { beforeEach, describe, expect, it } from 'vitest';
import { bearer, guestSave, makeApp, registerUser, type TestApp } from './helpers';
import { CLIENT_ID, idClaims, makeKey, signJwt, type TestKey } from './google-keys';
import { GOOGLE_JWKS_URL, resetGoogleJwksCache } from '../src/google';

let key: TestKey, other: TestKey;
let jwksCalls = 0;
let served: TestKey[] = [];
beforeEach(async () => {
  resetGoogleJwksCache(); jwksCalls = 0;
  key ??= await makeKey('k1'); other ??= await makeKey('k2');
  served = [key];
});
function googleApp(): TestApp {
  const app = makeApp();
  app.env.GOOGLE_CLIENT_ID = `other-client, ${CLIENT_ID}`;
  app.env.FETCH = (async (url: string) => {
    if (url !== GOOGLE_JWKS_URL) throw new Error(`unexpected fetch ${url}`);
    jwksCalls++;
    return new Response(JSON.stringify({ keys: served.map((k) => k.jwk) }), { headers: { 'Cache-Control': 'public, max-age=3600' } });
  }) as typeof fetch;
  return app;
}
const signIn = (app: TestApp, idToken: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  app.call('POST', '/v1/auth/google', { idToken, ...extra }, { 'CF-Connecting-IP': '10.9.9.9', ...headers });

describe('POST /v1/auth/google: token checks', () => {
  it('rejects bad signature, wrong issuer, wrong audience, expired, future iat, unknown kid, alg none, garbage', async () => {
    const app = googleApp(), t = app.clock.t;
    const cases: [string, Promise<string>][] = [
      ['bad_signature', signJwt(other, idClaims(t), { kid: 'k1' })],
      ['bad_issuer', signJwt(key, idClaims(t, { iss: 'https://evil.example.com' }))],
      ['bad_audience', signJwt(key, idClaims(t, { aud: 'someone-else.apps.googleusercontent.com' }))],
      ['expired', signJwt(key, idClaims(t, { exp: Math.floor(t / 1000) - 3 * 60 }))],
      ['issued_in_future', signJwt(key, idClaims(t, { iat: Math.floor(t / 1000) + 10 * 60 }))],
      ['unknown_kid', signJwt(other, idClaims(t))],
      ['bad_alg', signJwt(key, idClaims(t), { alg: 'none' })],
      ['malformed', Promise.resolve('not.a.jwt')],
    ];
    for (const [reason, tok] of cases) {
      const r = await signIn(app, await tok);
      expect([r.status, r.body.error, r.body.reason], reason).toEqual([401, 'invalid_token', reason]);
    }
  });
  it('accepts tokens within the clock skew, and requires email_verified', async () => {
    const app = googleApp(), t = app.clock.t;
    expect((await signIn(app, await signJwt(key, idClaims(t, { exp: Math.floor(t / 1000) - 60 })))).status).toBe(201);
    const r = await signIn(app, await signJwt(key, idClaims(t, { sub: '2', email: 'x@gmail.com', email_verified: false })));
    expect([r.status, r.body.error]).toEqual([401, 'email_not_verified']);
  });
  it('caches the JWKS and refetches once for a rotated key', async () => {
    const app = googleApp(), t = app.clock.t;
    await signIn(app, await signJwt(key, idClaims(t)));
    await signIn(app, await signJwt(key, idClaims(t)));
    expect(jwksCalls).toBe(1);
    served = [key, other]; app.clock.t += 61_000;
    const r = await signIn(app, await signJwt(other, idClaims(app.clock.t)));
    expect(r.status).toBe(200);
    expect(jwksCalls).toBe(2);
  });
  it('JWKS unreachable: 503 google_unavailable, not a token failure', async () => {
    const app = googleApp();
    app.env.FETCH = (async () => new Response('down', { status: 500 })) as unknown as typeof fetch;
    const r = await signIn(app, await signJwt(key, idClaims(app.clock.t)));
    expect([r.status, r.body.error]).toEqual([503, 'google_unavailable']);
  });
});

describe('POST /v1/auth/google: accounts', () => {
  it('creates an account like register, then signs the same Google account back in to it', async () => {
    const app = googleApp();
    const gs = guestSave('acc_aaaaaaaa-2222-3333-4444-555555555555');
    const a = await signIn(app, await signJwt(key, idClaims(app.clock.t)), { guestSave: gs, tzOffsetMin: -480 });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ accountId: gs.accountId, created: true, role: 'player', tzOffsetMin: -480, freshStart: true });
    expect(a.body.save.accountId).toBe(gs.accountId);
    const prof = await app.call('GET', '/v1/profile', undefined, bearer(a.body.token));
    expect(prof.body.email).toBe('player@gmail.com');
    const b = await signIn(app, await signJwt(key, idClaims(app.clock.t)));
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ accountId: gs.accountId, created: false, linked: false, tzOffsetMin: -480 });
    expect((await app.call('GET', '/v1/save', undefined, bearer(b.body.token))).status).toBe(200);
    // a Google-only account has no password: password login never works for it
    expect((await app.call('POST', '/v1/auth/login', { email: 'player@gmail.com', password: 'anything-at-all' })).status).toBe(401);
  });
  it('never takes over a password account with the same email: link_required, then linking from the signed-in session works', async () => {
    const app = googleApp();
    const pw = await registerUser(app, 'player@gmail.com');
    const tok = await signJwt(key, idClaims(app.clock.t));
    const r = await signIn(app, tok);
    expect([r.status, r.body.error]).toEqual([409, 'link_required']);
    const link = await signIn(app, tok, {}, bearer(pw.token));
    expect(link.status).toBe(200);
    expect(link.body).toMatchObject({ accountId: pw.accountId, linked: true });
    const again = await signIn(app, tok);
    expect(again.body.accountId).toBe(pw.accountId);
  });
  it('refuses linking a Google account that belongs to another account, or a second Google account', async () => {
    const app = googleApp();
    const g = await signIn(app, await signJwt(key, idClaims(app.clock.t)));
    const other = await registerUser(app, 'someone@example.com');
    const r = await signIn(app, await signJwt(key, idClaims(app.clock.t)), {}, bearer(other.token));
    expect([r.status, r.body.error]).toEqual([409, 'google_linked_elsewhere']);
    const second = await signIn(app, await signJwt(key, idClaims(app.clock.t, { sub: '999', email: 'second@gmail.com' })), {}, bearer(g.body.token));
    expect([second.status, second.body.error]).toEqual([409, 'google_already_linked']);
    const bad = await signIn(app, await signJwt(key, idClaims(app.clock.t)), {}, bearer('not-a-session'));
    expect(bad.status).toBe(401);
  });
});

describe('CloudService.googleSignIn against the real Worker', () => {
  it('first device creates the account and replays its history; a second device signs in and takes the cloud save', async () => {
    const { ApiClient } = await import('../../src/services/remote/api');
    const { CloudService } = await import('../../src/services/remote/cloud');
    const { MemoryStore } = await import('../../src/services/storage');
    const { workerFetch } = await import('./helpers');
    const { Sim } = await import('./sim');
    const app = googleApp();
    const device = () => { const c = new CloudService(new MemoryStore(), () => app.clock.t); c.bind(new ApiClient({ fetch: workerFetch(app), getToken: c.token, retries: 0, sleep: async () => undefined })); return c; };
    const sim = new Sim('acc_99999999-2222-3333-4444-555555555555', app.clock.t);
    sim.at(app.clock.t + 1000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
    app.clock.t += 2000;
    const a = device();
    const out = await a.googleSignIn(await signJwt(key, idClaims(app.clock.t)), sim.save, { createdAt: sim.save.createdAt, txns: sim.txns });
    expect(out.created).toBe(true);
    expect(out.replay).toMatchObject({ total: 1, accepted: 1, rejected: null, freshStart: false });
    expect(a.session!.email).toBe('player@gmail.com');
    const b = device();
    const other = new Sim('acc_77777777-2222-3333-4444-555555555555', app.clock.t);
    const back = await b.googleSignIn(await signJwt(key, idClaims(app.clock.t)), other.save);
    expect(back.created).toBe(false);
    expect(back.save.rngNonce).toBe(out.save.rngNonce);
    expect(back.save.heroes.length).toBe(out.save.heroes.length);
    expect(b.session!.accountId).toBe(a.session!.accountId);
  });
});
