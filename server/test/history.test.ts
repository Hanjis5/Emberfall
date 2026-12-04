import { describe, expect, it } from 'vitest';
import { ApiClient } from '../../src/services/remote/api';
import { CloudService } from '../../src/services/remote/cloud';
import { TxnHistory } from '../../src/services/history';
import { MemoryStore } from '../../src/services/storage';
import { diffProtected } from '../../src/engine/ledgerGuard';
import type { PlayerSave } from '../../src/core/types';
import { makeApp, PASSWORD, workerFetch, type TestApp } from './helpers';
import { Sim } from './sim';

const T0 = Date.UTC(2026, 11, 4, 12);
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-7777-6666-5555-444444444444`;
const copy = (s: PlayerSave): PlayerSave => JSON.parse(JSON.stringify(s));

function device(app: TestApp) {
  const store = new MemoryStore();
  const cloud = new CloudService(store, () => app.clock.t);
  cloud.bind(new ApiClient({ fetch: workerFetch(app), getToken: cloud.token, retries: 0, sleep: async () => undefined }));
  return { cloud, store };
}
/** A player who has only ever played offline: every txn goes into the complete history, exactly as the app records it. */
async function offline(play: (sim: Sim, snap: PlayerSave[]) => void) {
  const app = makeApp(T0 + 3 * 86_400_000); const sim = new Sim(newId(), T0);
  const hist = new TxnHistory(new MemoryStore(), sim.id); await hist.begin(sim.save.createdAt);
  const snaps: PlayerSave[] = [copy(sim.save)];                                           // snaps[k] = the state after k txns
  const orig = sim.do.bind(sim);
  sim.do = (f) => { const r = orig(f); snaps.push(copy(sim.save)); return r; };
  play(sim, snaps);
  await hist.append(sim.txns);
  return { app, sim, snaps, hist, dev: device(app), log: (kind: string) => ((app.env.DB as any).raw.prepare('SELECT detail FROM security_log WHERE kind = ?').all(kind) as { detail: string }[]).map((x) => JSON.parse(x.detail)) };
}
const session = (sim: Sim) => {
  let t = T0;
  sim.at(t += 60_000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
  sim.at(t += 60_000); sim.clear('c1s1', 11);
  sim.at(t += 60_000); sim.clear('c1s2', 12, 'manual');
  sim.at(t += 60_000); sim.do((e, s) => e.spendOnHero(s, { kind: 'level_up', heroUid: s.heroes[0]!.uid, levels: 3 }));
};

describe('registering replays the complete offline history', () => {
  it('an honest offline history registers cleanly and the account ends exactly where the device was', async () => {
    const { sim, hist, dev, log } = await offline((sim) => { session(sim); for (let i = 0; i < 230; i++) { sim.at(T0 + 600_000 + i * 1000); sim.do((e, s) => e.visitShop(s)); } });   // 230+ txns: more than one upload batch
    const history = await hist.read();
    expect(history!.txns.length).toBe(sim.txns.length);
    const out = await dev.cloud.register('a@example.com', PASSWORD, 'Hero123', sim.save, history);
    expect(out.replay).toMatchObject({ total: sim.txns.length, accepted: sim.txns.length, rejected: null, freshStart: false });
    expect(out.save.rngNonce).toBe(sim.save.rngNonce);
    expect(diffProtected(out.save, sim.save)).toEqual([]);
    expect(log('genesis')[0]).toMatchObject({ why: 'history_pending' });
  });

  it('an edited pre-registration save gains nothing: the account is what the history replays to', async () => {
    const { sim, snaps, hist, dev } = await offline(session);
    const honest = copy(sim.save);
    const edited = copy(sim.save); edited.currencies.diamonds += 50_000; edited.heroes[0]!.level = 50; edited.gear.push({ uid: 'g_forged', slot: 'weapon', rarity: 'ultra_rare', level: 15, set: 'x', main: { stat: 'atk', value: 200 }, subs: [] });
    const out = await dev.cloud.register('a@example.com', PASSWORD, undefined, edited, await hist.read());
    expect(out.replay.rejected).toBeNull();
    expect(diffProtected(out.save, honest)).toEqual([]);                                  // the honest state
    expect(diffProtected(out.save, edited)).not.toEqual([]);                              // not the edited one
    expect(out.save.currencies.diamonds).toBe(honest.currencies.diamonds);
    void snaps;
  });

  it('a history with a forged txn stops replaying at it: the account keeps the last valid state', async () => {
    const { sim, snaps, hist, dev, log } = await offline(session);
    const history = (await hist.read())!;
    const k = history.txns.findIndex((t) => t.kind === 'summon');
    (history.txns[k]!.result as any).pulls[0].rarity = 'ultra_rare';                      // forge a better pull
    const out = await dev.cloud.register('a@example.com', PASSWORD, undefined, sim.save, history);
    expect(out.replay.rejected).toMatchObject({ nonce: k, kind: 'summon', reason: 'result_mismatch' });
    expect(out.replay.accepted).toBe(k);
    expect(out.save.rngNonce).toBe(k);
    expect(diffProtected(out.save, snaps[k]!)).toEqual([]);                               // exactly the state before the forged txn
    expect(log('txn_rejected')[0]).toMatchObject({ nonce: k, kind: 'summon' });
  });

  it('a forged currency grant in the middle of a history drops it and everything after it', async () => {
    const { sim, snaps, hist, dev } = await offline((sim) => {
      let t = T0;
      sim.at(t += 60_000); sim.clear('c1s1', 21);
      sim.at(t += 60_000); sim.do((e, s) => e.adminGrant(s, { items: [{ kind: 'diamonds', amount: 99_999 }] }, 'cheat'));
      sim.at(t += 60_000); sim.clear('c1s2', 22);
    });
    const out = await dev.cloud.register('a@example.com', PASSWORD, undefined, sim.save, await hist.read());
    const k = sim.txns.findIndex((x) => x.kind === 'admin');
    expect(out.replay.rejected).toMatchObject({ nonce: k, reason: 'unsupported_online' });
    expect(out.save.rngNonce).toBe(k);
    expect(out.save.currencies.diamonds).toBeLessThan(1000);
    expect(diffProtected(out.save, snaps[k]!)).toEqual([]);
  });

  it('a save with no complete history starts fresh and replaces the device progress (logged)', async () => {
    const { sim, dev, log } = await offline(session);
    const out = await dev.cloud.register('a@example.com', PASSWORD, undefined, sim.save, null);       // an older build: no history
    expect(out.replay).toEqual({ total: 0, accepted: 0, rejected: null, freshStart: true });
    expect(out.save.rngNonce).toBe(0); expect(out.save.progress.clearedStages).toEqual({});
    expect(out.save.currencies).toEqual({ gold: 5000, diamonds: 600 });
    expect(log('genesis')[0]).toMatchObject({ why: 'fresh_start_no_history', deviceNonce: sim.save.rngNonce });
  });

  it('skipping the tutorial is part of the history, so the first summon replays the same', async () => {
    const { sim, hist, dev } = await offline((sim) => {
      let t = T0;
      sim.at(t += 60_000); sim.do((e, s) => e.skipTutorial(s));
      sim.at(t += 60_000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
    });
    const out = await dev.cloud.register('a@example.com', PASSWORD, undefined, sim.save, await hist.read());
    expect(out.replay).toMatchObject({ rejected: null, accepted: 2 });
    expect(diffProtected(out.save, sim.save)).toEqual([]);
  });

  it('a history created at a time in the future is refused as history (fresh start)', async () => {
    const app = makeApp(T0); const dev = device(app); const sim = new Sim(newId(), T0 + 30 * 86_400_000);
    const out = await dev.cloud.register('a@example.com', PASSWORD, undefined, sim.save, { createdAt: sim.save.createdAt, txns: [] });
    expect(out.replay.freshStart).toBe(true);
  });
});
