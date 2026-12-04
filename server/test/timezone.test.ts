import { describe, expect, it } from 'vitest';
import { bearer, makeApp, registerUser } from './helpers';
import { Sim } from './sim';
import { TZ_CHANGE_COOLDOWN_MS } from '../src/auth';
import { DAY_MS } from '../../src/engine/rewards';

const T0 = Date.UTC(2026, 11, 4, 12);   // noon UTC: a free-energy window is open in UTC
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-aaaa-bbbb-cccc-dddddddddddd`;
async function setup(tzOffsetMin?: number) {
  const app = makeApp(T0); const sim = new Sim(newId(), T0);
  const r = await registerUser(app, `tz${n}@example.com`, { displayName: `Zoner${n}`, guestSave: sim.save, ...(tzOffsetMin !== undefined ? { tzOffsetMin } : {}) });
  const h = bearer(r.token);
  const claim = () => app.call('POST', '/v1/economy/claim', { txns: sim.txns }, h);
  const logs = (kind: string) => (app.env.DB as any).raw.prepare('SELECT detail FROM security_log WHERE kind = ?').all(kind) as { detail: string }[];
  return { app, sim, r, h, claim, logs };
}

describe('time zone', () => {
  it('is stored at registration (default UTC) and shown on the profile', async () => {
    const a = await setup(); expect(a.r.body.tzOffsetMin).toBe(0);
    const b = await setup(-300); expect(b.r.body.tzOffsetMin).toBe(-300);
    expect((await b.app.call('GET', '/v1/profile', undefined, b.h)).body.tzOffsetMin).toBe(-300);
    const bad = await registerUser(b.app, 'bad@example.com', { tzOffsetMin: 99999 });
    expect(bad.body.error).toBe('invalid_tz');
  });

  it('a free energy claim must use the stored zone; the device offset is not trusted', async () => {
    const { sim, claim } = await setup(0);
    sim.at(T0 + 60_000); sim.do((e, s) => e.startStage(s, sim.stage('c1s1')));              // spend some energy so a refill has room
    sim.do((e, s) => e.claimFreeEnergy(s, 0));                                               // the stored zone: accepted
    expect((await claim()).body.rejected).toBeNull();
  });
  it('rejects and logs a claim made with some other offset (shopping for extra windows)', async () => {
    const { sim, claim, logs } = await setup(0);
    sim.at(T0 + 60_000); sim.do((e, s) => e.startStage(s, sim.stage('c1s1')));
    sim.do((e, s) => e.claimFreeEnergy(s, 360));                                             // a zone where it is already evening
    const r = await claim();
    expect(r.body.rejected?.reason).toBe('tz_mismatch');
    expect(JSON.parse(logs('txn_rejected')[0]!.detail)).toMatchObject({ reason: 'tz_mismatch', detail: { sent: 360, stored: 0 } });
  });

  it('can change at most once every 7 days, and every change is logged', async () => {
    const { app, h, logs } = await setup(0);
    const put = (tz: number) => app.call('PUT', '/v1/profile/tz', { tzOffsetMin: tz }, h);
    const early = await put(-300);
    expect(early.status).toBe(429); expect(early.body.error).toBe('tz_change_too_soon'); expect(early.body.retryAfterSec).toBeGreaterThan(0);
    app.clock.t += TZ_CHANGE_COOLDOWN_MS - 1000;
    expect((await put(-300)).status).toBe(429);                                              // 6 days 23h 59m 59s
    app.clock.t += 2000;
    const ok = await put(-300);
    expect(ok.status).toBe(200); expect(ok.body.tzOffsetMin).toBe(-300);
    expect((await put(60)).status).toBe(429);                                                // the clock restarted
    app.clock.t += 7 * DAY_MS;
    expect((await put(60)).status).toBe(200);
    expect(logs('tz_change').map((x) => JSON.parse(x.detail))).toEqual([{ from: 0, to: -300 }, { from: -300, to: 60 }]);
    expect((await app.call('PUT', '/v1/profile/tz', { tzOffsetMin: 'x' }, h)).body.error).toBe('invalid_tz');
    expect((await app.call('PUT', '/v1/profile/tz', { tzOffsetMin: 60 })).status).toBe(401);
  });

  it('after a change, claims must use the new zone', async () => {
    const { app, sim, h, claim } = await setup(0);
    app.clock.t += 8 * DAY_MS; sim.at(app.clock.t);
    await app.call('PUT', '/v1/profile/tz', { tzOffsetMin: 120 }, h);
    sim.do((e, s) => e.startStage(s, sim.stage('c1s1')));
    sim.do((e, s) => e.claimFreeEnergy(s, 120));
    expect((await claim()).body.rejected).toBeNull();
    void h;
  });
});
