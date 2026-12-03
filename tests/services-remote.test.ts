import { describe, expect, it } from 'vitest';
import { OffsetClock, FakeClock } from '../src/core/clock';
import { ApiClient, ApiError, KeyValueOfflineQueue } from '../src/services/remote/api';
import { RemoteSaveService } from '../src/services/remote/saveService';
import { LocalSaveService } from '../src/services/save';
import { MemoryStore } from '../src/services/storage';
import { makeSave } from './services-fixtures';

const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: h });
const noSleep = async () => undefined;

describe('ApiClient', () => {
  it('sends bearer + JSON, syncs clock from Date header and serverTime', async () => {
    const seen: RequestInit[] = [];
    const clock = new OffsetClock(new FakeClock(1000));
    const api = new ApiClient({ baseUrl: 'https://api.test', getToken: () => 'tok', clock, sleep: noSleep,
      fetch: (async (_u: string, i: RequestInit) => { seen.push(i); return json({ ok: 1 }, 200, { Date: new Date(5_000_000).toUTCString() }); }) as never });
    await api.post('/v1/x', { a: 1 });
    expect((seen[0]!.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(seen[0]!.body).toBe('{"a":1}');
    expect(clock.now()).toBe(5_000_000);
    const api2 = new ApiClient({ clock, fetch: (async () => json({ serverTime: 9_000_000 })) as never });
    await api2.get('/v1/y');
    expect(clock.now()).toBe(9_000_000);
  });
  it('retries GET with backoff on 5xx/network, not on 4xx or POST', async () => {
    let n = 0; const sleeps: number[] = [];
    const api = new ApiClient({ sleep: async (ms) => { sleeps.push(ms); }, fetch: (async () => { n++; if (n === 1) throw new TypeError('net'); if (n === 2) return json({}, 503); return json({ v: 1 }); }) as never });
    expect(await api.get('/a')).toEqual({ v: 1 });
    expect(n).toBe(3); expect(sleeps).toEqual([300, 600]);
    let m = 0;
    const bad = new ApiClient({ sleep: noSleep, fetch: (async () => { m++; return json({ error: 'nope' }, 400); }) as never });
    await expect(bad.get('/a')).rejects.toMatchObject({ status: 400, code: 'nope' });
    expect(m).toBe(1);
    let p = 0;
    const post = new ApiClient({ sleep: noSleep, fetch: (async () => { p++; return json({}, 500); }) as never });
    await expect(post.post('/a', {})).rejects.toBeInstanceOf(ApiError);
    expect(p).toBe(1);
  });
  it('queues when offline and flushes later', async () => {
    const q = new KeyValueOfflineQueue(new MemoryStore(), () => 1);
    let online = false; const got: string[] = [];
    const api = new ApiClient({ queue: q, sleep: noSleep, retries: 1, fetch: (async (u: string) => { if (!online) throw new TypeError('x'); got.push(u); return json({}); }) as never });
    await expect(api.request('PUT', '/v1/save', { a: 1 }, { queueIfOffline: true })).rejects.toMatchObject({ queued: true });
    expect(await q.size()).toBe(1);
    online = true;
    expect(await api.flushQueue()).toBe(1);
    expect(got).toHaveLength(1); expect(await q.size()).toBe(0);
  });
});

/** Tiny in-memory Worker for /v1/save with If-Match revisions. */
function fakeServer() {
  let row: { save: unknown; rev: number } | null = null;
  const log: string[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const m = init.method ?? 'GET'; log.push(m);
    const ifm = (init.headers as Record<string, string>)['If-Match'];
    if (m === 'GET') return row ? json({ save: row.save, revision: String(row.rev) }) : json({ error: 'not_found' }, 404);
    if (m === 'PUT') {
      const cur = row ? String(row.rev) : '*';
      if (ifm !== cur && !(ifm === '*' && !row)) return json({ save: row!.save, revision: String(row!.rev) }, 409);
      row = { save: JSON.parse(init.body as string).save, rev: (row?.rev ?? 0) + 1 };
      return json({ revision: String(row.rev) });
    }
    if (m === 'DELETE') { row = null; return new Response(null, { status: 204 }); }
    return json({}, 404);
  }) as never as typeof fetch;
  return { f, log, set: (save: unknown) => { row = { save, rev: (row?.rev ?? 0) + 1 }; }, get row() { return row; } };
}

describe('RemoteSaveService', () => {
  it('creates, loads, updates with If-Match', async () => {
    const srv = fakeServer();
    const svc = new RemoteSaveService(new ApiClient({ fetch: srv.f, sleep: noSleep }));
    expect(await svc.load('a')).toBeNull();
    await svc.save('a', makeSave('a', { lastSeen: 5 }));
    await svc.save('a', makeSave('a', { lastSeen: 6 }));
    expect(srv.row!.rev).toBe(2);
    expect((await svc.load('a'))!.accountId).toBe('a');
  });
  it('conflict: newer remote wins (lastWriteWins) and is mirrored; newer local re-PUTs', async () => {
    const srv = fakeServer();
    const events: string[] = [];
    const clock = new FakeClock(10);
    const mirror = new LocalSaveService({ store: new MemoryStore(), clock, backupMinIntervalMs: 0 });
    const svc = new RemoteSaveService(new ApiClient({ fetch: srv.f, sleep: noSleep }), { mirror, now: () => clock.now(), onResolved: (_w, who) => events.push(who) });
    await svc.save('a', makeSave('a'));       // rev 1
    srv.set(makeSave('a', { lastSeen: 500, displayName: 'FromOtherDevice' }));                   // another device wrote rev 2
    clock.t = 20;
    await svc.save('a', makeSave('a'));       // stale revision -> 409 -> remote wins
    expect(events).toEqual(['remote']);
    expect((await mirror.load('a'))!.displayName).toBe('FromOtherDevice');
    srv.set(makeSave('a', { lastSeen: 30 }));                    // rev 3, older than the next local
    clock.t = 99999;
    await svc.save('a', makeSave('a', { displayName: 'LocalWins' }));
    expect(events).toEqual(['remote', 'local']);
    expect((srv.row!.save as { displayName: string }).displayName).toBe('LocalWins');
  });
  it('offline: save lands in the mirror, load falls back to it', async () => {
    const mirror = new LocalSaveService({ store: new MemoryStore(), clock: new FakeClock(7), backupMinIntervalMs: 0 });
    const svc = new RemoteSaveService(new ApiClient({ retries: 0, fetch: (async () => { throw new TypeError('offline'); }) as never, sleep: noSleep }), { mirror });
    await svc.save('a', makeSave('a', { displayName: 'Offline' }));
    expect((await svc.load('a'))!.displayName).toBe('Offline');
  });
});
