import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { newSave } from '../src/engine/rewards';
import { AuthError, LocalAuthService } from '../src/services/auth';
import { createGameServices, createSeeder } from '../src/services/bootstrap';
import { GooglePlayGamesAuthProvider, addIdentity } from '../src/services/identity';
import { MemoryStore } from '../src/services/storage';

const mkAuth = () => new LocalAuthService({ store: new MemoryStore(), clock: new FakeClock(1000), iterations: 1000, allowWeakHashingForTests: true });

describe('account identity', () => {
  it('accountId is stable through guest -> registered upgrade and username change; identities accumulate', async () => {
    const auth = mkAuth();
    const g = await auth.loginAsGuest();
    expect(g.accountId).toMatch(/^acc_[0-9a-f-]{36}$/);
    const up = await auth.upgradeGuest('hero_one', 'passw0rdA1');
    expect(up.accountId).toBe(g.accountId);
    const renamed = await auth.changeUsername('hero_two');
    expect(renamed.accountId).toBe(g.accountId);
    expect((await auth.currentSession())!.accountId).toBe(g.accountId);
    await auth.logout();
    expect((await auth.login('hero_two', 'passw0rdA1')).accountId).toBe(g.accountId);
    const ids = await auth.listIdentities(g.accountId);
    expect(ids.map((i) => `${i.provider}:${i.externalId}`)).toEqual(['local_password:hero_two']);
  });
  it('linkIdentity is idempotent and refuses an identity owned by another account', async () => {
    const auth = mkAuth();
    const a = await auth.register('alice_a', 'passw0rdA1');
    const b = await auth.register('bob_bb', 'passw0rdA1');
    const id = { provider: 'google_play_games' as const, externalId: 'player-123' };
    await auth.linkIdentity(a.accountId, id);
    expect(await auth.linkIdentity(a.accountId, id)).toHaveLength(2);
    await expect(auth.linkIdentity(b.accountId, id)).rejects.toMatchObject({ code: 'identity_taken' } satisfies Partial<AuthError>);
    expect(await auth.findAccountByIdentity('google_play_games', 'player-123')).toBe(a.accountId);
    expect(addIdentity([], { ...id, linkedAt: 1 })).toHaveLength(1);
  });
  it('Google Play Games provider is a documented stub', () => {
    expect(() => new GooglePlayGamesAuthProvider().signIn()).toThrow(/NotImplemented/);
  });
});

describe('bootstrap', () => {
  it('createGameServices wires local services and sets active content', async () => {
    const svc = await createGameServices({ store: new MemoryStore(), clock: new FakeClock(5), online: false });
    expect(svc.api).toBeNull();
    expect(svc.verifier.name).toMatch(/placeholder/);
    expect(svc.content.heroes.length).toBe(120);
    const save = newSave('acc_x', 'X', 5, svc.content.heroes.slice(0, 4).map((h) => h.id));
    let cur = save;
    svc.bindSave(() => cur);
    const s1 = svc.newSeed('battle'), s2 = svc.newSeed('battle');
    expect(s1).not.toBe(s2);
    cur = svc.economy.adminGrant(cur, { items: [{ kind: 'gold', amount: 1 }] }, 't').save;
    expect(svc.newSeed('battle')).not.toBe(s1);
  });
  it('online mode wires API, remote save and remote verifier', async () => {
    const svc = await createGameServices({ store: new MemoryStore(), online: true, fetch: (async () => { throw new TypeError('offline'); }) as never });
    expect(svc.api).not.toBeNull();
    expect(svc.verifier.name).toMatch(/remote/);
    expect(svc.content.version).toBeGreaterThanOrEqual(1); // bundled fallback while offline
  });
  it('seeder is deterministic for the same save state', () => {
    const s = newSave('acc_y', 'Y', 1, []);
    const a = createSeeder(() => s), b = createSeeder(() => s);
    expect([a('x'), a('x')]).toEqual([b('x'), b('x')]);
    expect(() => createSeeder(() => null)('x')).toThrow();
  });
});
