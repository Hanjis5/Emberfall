import { describe, expect, it } from 'vitest';
import { CapacitorGoogleSignIn, GoogleSignInError, UnavailableGoogleSignIn, createGoogleSignIn, type SocialLoginLike } from '../src/services/googleSignIn';

const fake = (over: Partial<SocialLoginLike> = {}) => {
  const calls: unknown[] = [];
  const p: SocialLoginLike = {
    async initialize(o) { calls.push(['init', o]); },
    async login(o) { calls.push(['login', o]); return { provider: 'google', result: { idToken: 'id.tok.en', profile: { email: 'p@gmail.com' }, responseType: 'online' } }; },
    ...over,
  };
  return { p, calls };
};

describe('Google sign-in (device side)', () => {
  it('is hidden unless native + online + a client id', () => {
    expect(createGoogleSignIn({ clientId: '', online: true, native: true }).available).toBe(false);
    expect(createGoogleSignIn({ clientId: 'x.apps.googleusercontent.com', online: false, native: true }).available).toBe(false);
    expect(createGoogleSignIn({ clientId: 'x.apps.googleusercontent.com', online: true, native: false }).available).toBe(false);
    expect(createGoogleSignIn({ clientId: 'x.apps.googleusercontent.com', online: true, native: true, load: async () => fake().p }).available).toBe(true);
  });
  it('initializes the plugin once with the web client id and returns the ID token', async () => {
    const { p, calls } = fake();
    const g = new CapacitorGoogleSignIn('web-client', async () => p);
    expect(await g.signIn()).toEqual({ idToken: 'id.tok.en', email: 'p@gmail.com' });
    await g.signIn();
    expect(calls.filter((c) => (c as unknown[])[0] === 'init')).toEqual([['init', { google: { webClientId: 'web-client', mode: 'online' } }]]);
  });
  it('maps cancellation and a missing token to typed errors', async () => {
    const cancel = new CapacitorGoogleSignIn('w', async () => fake({ login: async () => { throw new Error('User cancelled the sign-in flow'); } }).p);
    await expect(cancel.signIn()).rejects.toMatchObject({ code: 'cancelled' });
    const none = new CapacitorGoogleSignIn('w', async () => fake({ login: async () => ({ provider: 'google', result: { idToken: null } }) }).p);
    await expect(none.signIn()).rejects.toBeInstanceOf(GoogleSignInError);
    await expect(new UnavailableGoogleSignIn().signIn()).rejects.toMatchObject({ code: 'unavailable' });
  });
});
