import { describe, expect, it } from 'vitest';
import { AuthError, LocalAuthService, PBKDF2_ITERATIONS } from '../src/services/auth';
import { MemoryStore } from '../src/services/storage';

function setup(extra: Record<string, unknown> = {}) {
  const store = new MemoryStore();
  const clock = { t: 1_000_000 };
  const auth = new LocalAuthService({ store, now: () => clock.t, iterations: 1000, allowWeakHashingForTests: true, ...extra });
  return { store, clock, auth };
}
const code = async (p: Promise<unknown>) => { try { await p; } catch (e) { return (e as AuthError).code; } return 'none'; };

describe('auth', () => {
  it('registers, logs in, rejects bad input and duplicates', async () => {
    const { auth } = setup();
    const s = await auth.register('Hero_1', 'secret123');
    expect(s.role).toBe('player');
    await auth.logout();
    expect(await auth.currentSession()).toBeNull();
    expect((await auth.login('hero_1', 'secret123')).accountId).toBe(s.accountId);
    expect(await code(auth.register('HERO_1', 'secret123'))).toBe('username_taken');
    expect(await code(auth.register('x', 'secret123'))).toBe('invalid_input');
    expect(await code(auth.register('okname', 'short1'))).toBe('invalid_input');
    expect(await code(auth.register('okname', 'allletters'))).toBe('invalid_input');
    expect(await code(auth.login('hero_1', 'wrongpass1'))).toBe('bad_credentials');
    expect(await code(auth.login('nobody', 'wrongpass1'))).toBe('bad_credentials');
  });

  it('stores salted PBKDF2 hashes with >=150k iterations by default', async () => {
    const store = new MemoryStore();
    const a = new LocalAuthService({ store });
    const b = new LocalAuthService({ store, iterations: 5, allowWeakHashingForTests: false });
    await a.register('alice', 'password1');
    await b.register('bobby', 'password1');
    const recs = JSON.parse((await store.get('auth:accounts'))!);
    expect(recs[0].iterations).toBeGreaterThanOrEqual(PBKDF2_ITERATIONS);
    expect(recs[1].iterations).toBeGreaterThanOrEqual(PBKDF2_ITERATIONS);
    expect(recs[0].salt).not.toBe(recs[1].salt);
    expect(recs[0].hash).not.toBe(recs[1].hash);
    expect(JSON.stringify(recs)).not.toContain('password1');
  });

  it('locks out after repeated failures with backoff, then recovers', async () => {
    const { auth, clock } = setup();
    await auth.register('locky', 'secret123');
    await auth.logout();
    for (let i = 0; i < 5; i++) await code(auth.login('locky', 'badpass123'));
    expect(await code(auth.login('locky', 'secret123'))).toBe('locked');
    clock.t += 31_000;
    expect((await auth.login('locky', 'secret123')).username).toBe('locky');
    // failures reset on success
    await auth.logout();
    for (let i = 0; i < 4; i++) await code(auth.login('locky', 'badpass123'));
    expect((await auth.login('locky', 'secret123')).username).toBe('locky');
  });

  it('expires sessions', async () => {
    const { auth, clock } = setup({ sessionTtlMs: 5000 });
    await auth.register('timer', 'secret123');
    expect(await auth.currentSession()).not.toBeNull();
    clock.t += 5001;
    expect(await auth.currentSession()).toBeNull();
  });

  it('changes password and deletes account', async () => {
    let deleted = '';
    const { auth } = setup({ onAccountDeleted: (id: string) => { deleted = id; } });
    const s = await auth.register('change', 'secret123');
    expect(await code(auth.changePassword('nope12345', 'newsecret1'))).toBe('bad_credentials');
    await auth.changePassword('secret123', 'newsecret1');
    await auth.logout();
    expect(await code(auth.login('change', 'secret123'))).toBe('bad_credentials');
    await auth.login('change', 'newsecret1');
    expect(await code(auth.deleteAccount('wrong1234'))).toBe('bad_credentials');
    await auth.deleteAccount('newsecret1');
    expect(deleted).toBe(s.accountId);
    expect(await code(auth.login('change', 'newsecret1'))).toBe('bad_credentials');
  });

  it('guest can upgrade without changing accountId', async () => {
    const { auth } = setup();
    const g = await auth.loginAsGuest();
    expect(g.guest).toBe(true);
    const u = await auth.upgradeGuest('realname', 'secret123');
    expect(u.accountId).toBe(g.accountId);
    expect(u.guest).toBe(false);
    await auth.logout();
    expect((await auth.login('realname', 'secret123')).accountId).toBe(g.accountId);
    expect(await code(auth.upgradeGuest('another', 'secret123'))).toBe('forbidden');
  });

  it('seeds admin only when bootstrap password is set; promoteToAdmin needs the secret', async () => {
    const none = setup({ adminBootstrapPassword: '' });
    await none.auth.register('plain', 'secret123');
    expect(await code(none.auth.login('admin', 'whatever1'))).toBe('bad_credentials');
    expect(await code(none.auth.promoteToAdmin('plain', 'x'))).toBe('not_configured');

    const { auth } = setup({ adminBootstrapPassword: 'bootstrap-pass1' });
    const admin = await auth.login('admin', 'bootstrap-pass1');
    expect(admin.role).toBe('admin');
    expect((await auth.listAccounts()).length).toBe(1);
    await auth.logout();
    await auth.register('wannabe', 'secret123');
    expect(await code(auth.listAccounts())).toBe('forbidden');
    expect(await code(auth.promoteToAdmin('wannabe', 'guess'))).toBe('forbidden');
    await auth.promoteToAdmin('wannabe', 'bootstrap-pass1');
    expect((await auth.currentSession())?.role).toBe('admin');
  });
});
