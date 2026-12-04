import { describe, expect, it } from 'vitest';
import { OffsetClock, FakeClock } from '../src/core/clock';
import { ApiClient, ApiError, KeyValueOfflineQueue } from '../src/services/remote/api';
import { MemoryStore } from '../src/services/storage';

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
