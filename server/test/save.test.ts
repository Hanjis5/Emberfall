import { describe, expect, it } from 'vitest';
import { bearer, guestSave, makeApp, registerUser, type TestApp } from './helpers';
import type { PlayerSave } from '../../src/core/types';

const ID = 'acc_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const withProgress = (n: number, nonce = n): PlayerSave => guestSave(ID, (s) => ({ ...s, rngNonce: nonce, progress: { ...s.progress, clearedStages: Object.fromEntries(Array.from({ length: n }, (_, i) => [`c1s${i + 1}`, 3])) } }));
async function setup() {
  const app = makeApp();
  const r = await registerUser(app, 'a@example.com', { guestSave: withProgress(1) });
  return { app, h: (extra: Record<string, string> = {}) => bearer(r.token, extra), token: r.token };
}
const put = (app: TestApp, h: Record<string, string>, save: PlayerSave) => app.call('PUT', '/v1/save', { save }, h);

describe('save revisions', () => {
  it('requires If-Match and a matching account', async () => {
    const { app, h } = await setup();
    expect((await put(app, h(), withProgress(2))).status).toBe(428);
    expect((await put(app, h({ 'If-Match': '1' }), { ...withProgress(2), accountId: 'acc_zzzzzzzz-0000' })).body.error).toBe('account_mismatch');
    expect((await app.call('PUT', '/v1/save', undefined, h({ 'If-Match': '1' }))).status).toBe(400);
    expect((await app.call('GET', '/v1/save')).status).toBe(401);
  });
  it('accepts a matching If-Match and bumps the revision', async () => {
    const { app, h } = await setup();
    const r = await put(app, h({ 'If-Match': '1' }), withProgress(2));
    expect(r.status).toBe(200); expect(r.body.revision).toBe('2');
    const g = await app.call('GET', '/v1/save', undefined, h());
    expect(g.body.revision).toBe('2'); expect(g.body.save.rngNonce).toBe(2);
  });
  it('writes the first save with If-Match: * for an account that has none', async () => {
    const app = makeApp(); const r = await registerUser(app, 'n@example.com');
    expect((await app.call('GET', '/v1/save', undefined, bearer(r.token))).status).toBe(404);
    const s = withProgress(1); s.accountId = r.accountId;
    const p = await app.call('PUT', '/v1/save', { save: s }, bearer(r.token, { 'If-Match': '*' }));
    expect(p.status).toBe(200); expect(p.body.revision).toBe('1');
  });
});

describe('conflicts', () => {
  it('keeps the remote save when it has more progress, backs up the loser, and says so (409)', async () => {
    const { app, h } = await setup();
    await put(app, h({ 'If-Match': '1' }), withProgress(5));           // device A: rev 2, 5 stages
    const stale = withProgress(2);                                      // device B still on rev 1 with 2 stages
    const r = await put(app, h({ 'If-Match': '1' }), stale);
    expect(r.status).toBe(409);
    expect(r.body.conflict).toBe('remote_won'); expect(r.body.backedUp).toBe(true);
    expect(r.body.save.rngNonce).toBe(5); expect(r.body.revision).toBe('2');
    const live = await app.call('GET', '/v1/save', undefined, h());
    expect(live.body.save.rngNonce).toBe(5);                            // nothing overwritten
    const b = await app.call('GET', '/v1/save/backups', undefined, h());
    expect(b.body.backups[0].reason).toBe('conflict_loser');
    const restored = await app.call('POST', '/v1/save/backups/0/restore', undefined, h());
    expect(restored.body.save.rngNonce).toBe(2);                        // the loser is recoverable
  });
  it('lets the incoming save win when it has more progress, and backs up the old remote', async () => {
    const { app, h } = await setup();
    await put(app, h({ 'If-Match': '1' }), withProgress(2));            // rev 2
    const r = await put(app, h({ 'If-Match': '1' }), withProgress(9));  // stale revision but far ahead
    expect(r.status).toBe(200); expect(r.body.conflict).toBe('local_won'); expect(r.body.backedUp).toBe(true);
    expect((await app.call('GET', '/v1/save', undefined, h())).body.save.rngNonce).toBe(9);
    const b = (await app.call('GET', '/v1/save/backups', undefined, h())).body.backups;
    expect(b.some((x: { reason: string }) => x.reason === 'conflict_loser')).toBe(true);
  });
  it('treats equal progress as remote-wins (never a silent overwrite)', async () => {
    const { app, h } = await setup();
    await put(app, h({ 'If-Match': '1' }), withProgress(3));
    const r = await put(app, h({ 'If-Match': '1' }), withProgress(3, 3));
    expect(r.status).toBe(409);
  });
});

describe('backups', () => {
  it('keeps only the last 3 replaced saves, newest in slot 0', async () => {
    const { app, h } = await setup();
    for (let n = 2; n <= 7; n++) { app.clock.t += 1000; await put(app, h({ 'If-Match': String(n - 1) }), withProgress(n)); }
    const b = (await app.call('GET', '/v1/save/backups', undefined, h())).body.backups;
    expect(b.map((x: { slot: number }) => x.slot)).toEqual([0, 1, 2]);
    const nonces = [];
    for (const slot of [0, 1, 2]) {
      const r = await app.call('POST', `/v1/save/backups/${slot}/restore`, undefined, h());
      nonces.push(r.body.save.rngNonce);
    }
    expect(nonces.length).toBe(3);
  });
  it('restore swaps the backup in, backs the current save up first, and bumps the revision', async () => {
    const { app, h } = await setup();
    await put(app, h({ 'If-Match': '1' }), withProgress(4));            // rev 2 ; backup0 = progress 1
    await put(app, h({ 'If-Match': '2' }), withProgress(6));            // rev 3 ; backup0 = 4, backup1 = 1
    const r = await app.call('POST', '/v1/save/backups/1/restore', undefined, h());   // restore the 1-stage save
    expect(r.status).toBe(200); expect(r.body.save.rngNonce).toBe(1); expect(r.body.revision).toBe('4');
    const live = await app.call('GET', '/v1/save', undefined, h());
    expect(live.body.save.rngNonce).toBe(1);
    const b = (await app.call('GET', '/v1/save/backups', undefined, h())).body.backups;
    expect(b[0].reason).toBe('restore');                                // the 6-stage save is recoverable too
    const back = await app.call('POST', '/v1/save/backups/0/restore', undefined, h());
    expect(back.body.save.rngNonce).toBe(6);
  });
  it('rejects bad slots and missing backups; other accounts cannot see them', async () => {
    const { app, h } = await setup();
    expect((await app.call('POST', '/v1/save/backups/7/restore', undefined, h())).status).toBe(400);
    expect((await app.call('POST', '/v1/save/backups/2/restore', undefined, h())).status).toBe(404);
    await put(app, h({ 'If-Match': '1' }), withProgress(2));
    const other = await registerUser(app, 'b@example.com');
    expect((await app.call('GET', '/v1/save/backups', undefined, bearer(other.token))).body.backups).toEqual([]);
    expect((await app.call('POST', '/v1/save/backups/0/restore', undefined, bearer(other.token))).status).toBe(404);
  });
  it('DELETE removes the save and its backups', async () => {
    const { app, h } = await setup();
    await put(app, h({ 'If-Match': '1' }), withProgress(2));
    expect((await app.call('DELETE', '/v1/save', undefined, h())).status).toBe(204);
    expect((await app.call('GET', '/v1/save', undefined, h())).status).toBe(404);
    expect((await app.call('GET', '/v1/save/backups', undefined, h())).body.backups).toEqual([]);
  });
});
