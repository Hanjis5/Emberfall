import { describe, expect, it } from 'vitest';
import { ApiClient } from '../../src/services/remote/api';
import { CloudService } from '../../src/services/remote/cloud';
import { MemoryStore } from '../../src/services/storage';
import { diffProtected } from '../../src/engine/ledgerGuard';
import { makeApp, PASSWORD, workerFetch, type TestApp } from './helpers';
import { Sim } from './sim';

const T0 = Date.UTC(2026, 11, 4, 12);
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-9999-8888-7777-666666666666`;

function device(app: TestApp, state: { offline?: boolean } = {}) {
  const store = new MemoryStore();
  const cloud = new CloudService(store, () => app.clock.t);
  cloud.bind(new ApiClient({ fetch: workerFetch(app, state), getToken: cloud.token, retries: 0, sleep: async () => undefined }));
  return { cloud, store };
}
/** Plays like the app: every committed txn is noted for the server, then pushed. */
const earn = async (sim: Sim, cloud: CloudService, t: number) => {
  sim.at(t); const before = sim.txns.length;
  sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
  await cloud.noteTxns(sim.txns.slice(before));
};

describe('CloudService against the real Worker', () => {
  it('register makes the device save the baseline, links the economy id, and returns the save to keep', async () => {
    const app = makeApp(T0); const a = device(app); const sim = new Sim(newId(), T0);
    const linked = await a.cloud.register('a@example.com', PASSWORD, 'Hero123', sim.save);
    expect(a.cloud.status).toBe('saved'); expect(linked.economyId).toBe(sim.id);
    expect(a.cloud.session!.displayName).toBe('Hero123');
    const pulled = await a.cloud.pull();
    expect(diffProtected(pulled!.save, sim.save)).toEqual([]);                          // nothing lost
    expect(pulled!.save.accountId).toBe(sim.id);
  });

  it('register returns the server\'s clamped baseline, so client and server start identical (an over-levelled hero is brought back to the cap)', async () => {
    const app = makeApp(T0); const a = device(app);
    const sim = new Sim(newId(), T0, (s) => ({ ...s, currencies: { gold: 1e9, diamonds: 1e7 }, heroes: s.heroes.map((h, i) => (i === 0 ? { ...h, level: 60, stars: 9 } : h)) }));
    const kept = await a.cloud.register('a@example.com', PASSWORD, undefined, sim.save);
    expect(kept.heroes[0]!.level).toBe(50); expect(kept.heroes[0]!.stars).toBe(6);
    expect(kept.currencies.diamonds).toBeLessThanOrEqual(20_000);
    expect(diffProtected(kept, (await a.cloud.pull())!.save)).toEqual([]);
  });

  it('push sends the transactions, the server replays them, and the client and server agree', async () => {
    const app = makeApp(T0); const a = device(app); const sim = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, sim.save);
    await earn(sim, a.cloud, T0 + 60_000);
    expect((await a.cloud.outbox())).toHaveLength(1);
    expect((await a.cloud.push(sim.save)).kind).toBe('ok');
    expect(await a.cloud.outbox()).toHaveLength(0);                                      // acknowledged
    const pulled = await a.cloud.pull();
    expect(diffProtected(pulled!.save, sim.save)).toEqual([]);
    expect(pulled!.save.rngNonce).toBe(sim.save.rngNonce);
  });

  it('reports offline when the network is down, keeps the transactions, and catches up later', async () => {
    const app = makeApp(T0); const state = { offline: false }; const a = device(app, state); const sim = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, sim.save);
    state.offline = true;
    await earn(sim, a.cloud, T0 + 60_000);
    expect((await a.cloud.push(sim.save)).kind).toBe('offline');
    expect(a.cloud.status).toBe('offline');
    await earn(sim, a.cloud, T0 + 120_000);
    expect(await a.cloud.outbox()).toHaveLength(2);
    state.offline = false;
    expect((await a.cloud.push(sim.save)).kind).toBe('ok');
    expect(a.cloud.status).toBe('saved');
    expect(diffProtected((await a.cloud.pull())!.save, sim.save)).toEqual([]);
  });

  it('login on a second device adopts the cloud save (mapped to the local id), never the device save', async () => {
    const app = makeApp(T0); const a = device(app); const simA = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, simA.save);
    await earn(simA, a.cloud, T0 + 60_000); await a.cloud.push(simA.save);
    const b = device(app); const simB = new Sim(newId(), T0);
    const out = await b.cloud.login('a@example.com', PASSWORD, simB.save);
    expect(out.kind).toBe('adopted_cloud');
    expect(out.save.accountId).toBe(simB.id); expect(out.save.economyId).toBe(simA.id);   // seeds keep following the cloud account
    expect(diffProtected(out.save, simA.save)).toEqual([]);
  });

  it('a device whose save was edited is corrected, and its forged transaction is rejected', async () => {
    const app = makeApp(T0); const a = device(app); const sim = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, sim.save);
    sim.at(T0 + 60_000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
    const forged = JSON.parse(JSON.stringify(sim.txns));
    forged[0].deltas.diamonds += 9000;
    await a.cloud.noteTxns(forged);
    const r = await a.cloud.push(sim.save);
    expect(r.kind).toBe('corrected');
    if (r.kind === 'corrected') { expect(r.reason).toContain('summon'); expect(r.save.rngNonce).toBe(0); }   // back to the server's record
    expect(await a.cloud.outbox()).toHaveLength(0);
  });

  it('a stale device is told to adopt the server save', async () => {
    const app = makeApp(T0); const a = device(app); const simA = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, simA.save);
    const b = device(app); const simB = new Sim(newId(), T0);
    const login = await b.cloud.login('a@example.com', PASSWORD, simB.save);
    if (login.kind !== 'adopted_cloud') throw new Error('expected adopt');
    simB.save = login.save;
    simB.econ = (await import('../../src/services/economy')).createLocalEconomy({ clock: simB.clock, content: (await import('../src/content')).CONTENT });
    await earn(simB, b.cloud, T0 + 60_000); expect((await b.cloud.push(simB.save)).kind).toBe('ok');
    simA.at(T0 + 90_000);                                                                // device A never saw that: it still sits at nonce 0
    const r = await a.cloud.push(simA.save);
    expect(r.kind).toBe('remote_won');
    if (r.kind === 'remote_won') expect(r.save.rngNonce).toBe(simB.save.rngNonce);
  });

  it('restoreBackup returns a save under the local id', async () => {
    const app = makeApp(T0); const a = device(app); const sim = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, sim.save);
    await a.cloud.push({ ...sim.save, displayName: 'Changed' });
    const restored = await a.cloud.restoreBackup(0, 'acc_local');
    expect(restored.accountId).toBe('acc_local');
  });

  it('logout clears the session; a new CloudService restores a live session from the store', async () => {
    const app = makeApp(T0); const a = device(app); const sim = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, undefined, sim.save);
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
    const app = makeApp(T0); const state = { offline: false }; const a = device(app, state); const sim = new Sim(newId(), T0);
    await a.cloud.register('a@example.com', PASSWORD, 'Hero123', sim.save);
    const issued = await a.cloud.bossStart(sim.save, [sim.save.squad[0]!]);
    expect(issued.seed).toBeTypeOf('number'); expect(issued.attemptsLeft).toBe(2);
    state.offline = true;
    await expect(a.cloud.bossStart(sim.save, [sim.save.squad[0]!])).rejects.toMatchObject({ code: 'network' });   // the UI then runs a local, unranked fight
    state.offline = false;
    await expect(a.cloud.submitBoss(123456789)).rejects.toMatchObject({ code: 'invalid_seed' });                   // a locally chosen seed is refused
  });
});
