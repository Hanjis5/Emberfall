import { describe, expect, it } from 'vitest';
import { ApiClient } from '../../src/services/remote/api';
import { CloudService } from '../../src/services/remote/cloud';
import { MemoryStore } from '../../src/services/storage';
import { guestSave, makeApp, PASSWORD, workerFetch } from './helpers';
import type { PlayerSave } from '../../src/core/types';
import { newSave } from '../../src/engine/rewards';
import { allHeroes } from '../../src/data/heroes';

const stages = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c1s${i + 1}`, 3]));
const withStages = (id: string, n: number): PlayerSave => guestSave(id, (s) => ({ ...s, rngNonce: n, progress: { ...s.progress, clearedStages: stages(n) } }));

function device(app: ReturnType<typeof makeApp>, state: { offline?: boolean } = {}) {
  const store = new MemoryStore();
  const cloud = new CloudService(store, () => app.clock.t);
  cloud.bind(new ApiClient({ fetch: workerFetch(app, state), getToken: cloud.token, retries: 0, sleep: async () => undefined }));
  return { cloud, store };
}

describe('CloudService against the real Worker', () => {
  it('register uploads the guest save as the first cloud save (nothing lost) and the id is kept', async () => {
    const app = makeApp(); const a = device(app);
    const guest = withStages('acc_aaaaaaaa-0000-1111-2222-333333333333', 4);
    await a.cloud.register('a@example.com', PASSWORD, 'Hero123', guest);
    expect(a.cloud.status).toBe('saved');
    const pulled = await a.cloud.pull();
    expect(pulled!.save).toEqual(JSON.parse(JSON.stringify(guest)));
    expect(a.cloud.session!.displayName).toBe('Hero123');
  });

  it('push reports saved, then offline when the network is down, then recovers', async () => {
    const app = makeApp(); const state = { offline: false }; const a = device(app, state);
    const g = withStages('acc_aaaaaaaa-0000-1111-2222-333333333333', 1);
    await a.cloud.register('a@example.com', PASSWORD, undefined, g);
    expect((await a.cloud.push(withStages(g.accountId, 2))).kind).toBe('ok');
    state.offline = true;
    expect((await a.cloud.push(withStages(g.accountId, 3))).kind).toBe('offline');
    expect(a.cloud.status).toBe('offline');
    state.offline = false;
    expect((await a.cloud.push(withStages(g.accountId, 3))).kind).toBe('ok');
    expect(a.cloud.status).toBe('saved');
  });

  it('login on a second device adopts the cloud save when it has more progress, mapping to the local id', async () => {
    const app = makeApp(); const a = device(app);
    await a.cloud.register('a@example.com', PASSWORD, undefined, withStages('acc_aaaaaaaa-0000-1111-2222-333333333333', 7));
    const b = device(app);
    const fresh = withStages('acc_bbbbbbbb-0000-1111-2222-333333333333', 1);
    const out = await b.cloud.login('a@example.com', PASSWORD, fresh);
    expect(out.kind).toBe('adopted_cloud');
    if (out.kind === 'adopted_cloud') { expect(out.save.rngNonce).toBe(7); expect(out.save.accountId).toBe(fresh.accountId); }
  });

  it('login keeps the local save when it is ahead, and the stale device later gets remote_won, never an overwrite', async () => {
    const app = makeApp(); const a = device(app);
    const idA = 'acc_aaaaaaaa-0000-1111-2222-333333333333';
    await a.cloud.register('a@example.com', PASSWORD, undefined, withStages(idA, 2));
    const b = device(app);
    const ahead = withStages('acc_bbbbbbbb-0000-1111-2222-333333333333', 9);
    expect((await b.cloud.login('a@example.com', PASSWORD, ahead)).kind).toBe('kept_local');
    const r = await a.cloud.push(withStages(idA, 3));          // device A still thinks it owns revision 1
    expect(r.kind).toBe('remote_won');
    if (r.kind === 'remote_won') expect(r.save.rngNonce).toBe(9);
    const backups = await a.cloud.listBackups();
    expect(backups.some((x) => x.reason === 'conflict_loser')).toBe(true);
  });

  it('restoreBackup returns a save under the local id', async () => {
    const app = makeApp(); const a = device(app); const id = 'acc_aaaaaaaa-0000-1111-2222-333333333333';
    await a.cloud.register('a@example.com', PASSWORD, undefined, withStages(id, 1));
    await a.cloud.push(withStages(id, 5));
    const restored = await a.cloud.restoreBackup(0, 'acc_local');
    expect(restored.accountId).toBe('acc_local'); expect(restored.rngNonce).toBe(1);
  });

  it('logout clears the session; a new CloudService restores a live session from the store', async () => {
    const app = makeApp(); const a = device(app);
    await a.cloud.register('a@example.com', PASSWORD, undefined, withStages('acc_aaaaaaaa-0000-1111-2222-333333333333', 1));
    const again = new CloudService(a.store, () => app.clock.t); await again.init();
    expect(again.session?.email).toBe('a@example.com');
    await a.cloud.logout();
    expect(a.cloud.status).toBe('signed_out');
    const gone = new CloudService(a.store, () => app.clock.t); await gone.init();
    expect(gone.session).toBeNull();
  });
});

describe('boss seeds from the client side', () => {
  it('gets a server seed when online, fails cleanly when offline, and a local seed can never be ranked', async () => {
    const app = makeApp(); const state = { offline: false }; const a = device(app, state);
    const id = 'acc_aaaaaaaa-0000-1111-2222-333333333333';
    const save = guestSave(id, (s) => { const base = newSave(id, 'T', 0, allHeroes.slice(0, 4).map((h) => h.id)); return { ...s, heroes: base.heroes, squad: base.squad }; });
    await a.cloud.register('a@example.com', PASSWORD, 'Hero123', save);
    const issued = await a.cloud.bossStart(save, [save.squad[0]!]);
    expect(issued.seed).toBeTypeOf('number'); expect(issued.attemptsLeft).toBe(2);
    state.offline = true;
    await expect(a.cloud.bossStart(save, [save.squad[0]!])).rejects.toMatchObject({ code: 'network' });          // the UI then runs a local, unranked fight
    state.offline = false;
    await expect(a.cloud.submitBoss(123456789)).rejects.toMatchObject({ code: 'invalid_seed' }); // a locally chosen seed is refused
  });
});

