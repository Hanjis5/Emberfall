/**
 * ApiClient: fetch wrapper for the Cloudflare Worker (CONFIG.apiBase = https://api.hemiller.com).
 *  - Authorization: Bearer <token>, JSON in/out
 *  - retries with exponential backoff on network errors / 5xx / 429 (only for idempotent requests)
 *  - optional offline queue for fire-and-forget writes
 *  - syncs the game clock from the HTTP `Date` header or a `serverTime` (ms) field in the JSON body
 * Used only when CONFIG.onlineEnabled (see services/bootstrap.ts).
 */
import { CONFIG } from '../../core/config';
import type { KeyValueStore } from '../storage';

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly body?: unknown, public readonly queued = false) {
    super(message); this.name = 'ApiError';
  }
  get isNetwork(): boolean { return this.status === 0; }
}

export interface QueuedRequest { id: string; method: string; path: string; body?: unknown; headers?: Record<string, string>; queuedAt: number }
/** Offline queue contract. drain() calls send() per request in order; stops at the first one that returns false. */
export interface OfflineQueue {
  enqueue(r: Omit<QueuedRequest, 'id' | 'queuedAt'>): Promise<void>;
  drain(send: (r: QueuedRequest) => Promise<boolean>): Promise<number>;
  size(): Promise<number>;
}
export class KeyValueOfflineQueue implements OfflineQueue {
  constructor(private readonly store: KeyValueStore, private readonly now: () => number, private readonly key = 'api:queue', private readonly cap = 100) {}
  private async read(): Promise<QueuedRequest[]> { try { return JSON.parse((await this.store.get(this.key)) ?? '[]') as QueuedRequest[]; } catch { return []; } }
  async enqueue(r: Omit<QueuedRequest, 'id' | 'queuedAt'>): Promise<void> {
    const q = await this.read(); const t = this.now();
    q.push({ ...r, id: `${t}-${q.length}`, queuedAt: t });
    await this.store.set(this.key, JSON.stringify(q.slice(-this.cap)));
  }
  async drain(send: (r: QueuedRequest) => Promise<boolean>): Promise<number> {
    const q = await this.read(); let done = 0;
    for (const r of q) { if (!(await send(r))) break; done++; }
    await this.store.set(this.key, JSON.stringify(q.slice(done)));
    return done;
  }
  async size(): Promise<number> { return (await this.read()).length; }
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  getToken?: () => string | null;
  /** Receives server time (ms) after every response: pass an OffsetClock. */
  clock?: { sync(serverNowMs: number): void };
  retries?: number;       // default 3 (so up to 4 attempts)
  backoffMs?: number;     // default 300; delay = backoffMs * 2^attempt
  sleep?: (ms: number) => Promise<void>;
  queue?: OfflineQueue;
}
export interface RequestOpts { headers?: Record<string, string>; /** default: GET/PUT/DELETE true, POST false */ idempotent?: boolean; /** queue instead of failing when offline */ queueIfOffline?: boolean; /** let the request outlive the page (app close) */ keepalive?: boolean }
export interface ApiResponse<T> { status: number; data: T; headers: Headers }

export class ApiClient {
  private readonly o: Required<Pick<ApiClientOptions, 'retries' | 'backoffMs'>> & ApiClientOptions;
  constructor(o: ApiClientOptions = {}) { this.o = { retries: 3, backoffMs: 300, ...o }; }
  private get base(): string { return (this.o.baseUrl ?? CONFIG.apiBase).replace(/\/$/, ''); }
  private sleep = (ms: number) => (this.o.sleep ? this.o.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms)));

  async request<T = unknown>(method: string, path: string, body?: unknown, opts: RequestOpts = {}): Promise<ApiResponse<T>> {
    const idem = opts.idempotent ?? method !== 'POST';
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    const token = this.o.getToken?.();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const f = this.o.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
    const attempts = idem ? this.o.retries + 1 : 1;
    let last: ApiError | null = null;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await this.sleep(this.o.backoffMs * 2 ** (i - 1));
      let res: Response;
      try { res = await f(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), ...(opts.keepalive ? { keepalive: true } : {}) }); }
      catch (e) { last = new ApiError(0, 'network', e instanceof Error ? e.message : 'network error'); continue; }
      const data = await this.parse(res);
      this.syncClock(res, data);
      if (res.ok) return { status: res.status, data: data as T, headers: res.headers };
      const err = new ApiError(res.status, (data as { error?: string } | null)?.error ?? `http_${res.status}`, `HTTP ${res.status} ${method} ${path}`, data);
      if (res.status >= 500 || res.status === 429) { last = err; continue; }
      throw err;
    }
    if (last?.isNetwork && opts.queueIfOffline && this.o.queue) {
      await this.o.queue.enqueue({ method, path, body, headers: opts.headers });
      throw new ApiError(0, 'queued', 'Offline: request queued.', undefined, true);
    }
    throw last ?? new ApiError(0, 'network', 'request failed');
  }
  private async parse(res: Response): Promise<unknown> {
    const text = await res.text().catch(() => '');
    if (!text) return null;
    try { return JSON.parse(text); } catch { return text; }
  }
  private syncClock(res: Response, data: unknown): void {
    if (!this.o.clock) return;
    const st = (data as { serverTime?: unknown } | null)?.serverTime;
    if (typeof st === 'number' && Number.isFinite(st)) return this.o.clock.sync(st);
    const d = Date.parse(res.headers.get('Date') ?? '');
    if (Number.isFinite(d)) this.o.clock.sync(d);
  }

  get<T>(path: string, opts?: RequestOpts) { return this.request<T>('GET', path, undefined, opts).then((r) => r.data); }
  post<T>(path: string, body?: unknown, opts?: RequestOpts) { return this.request<T>('POST', path, body, opts).then((r) => r.data); }
  put<T>(path: string, body?: unknown, opts?: RequestOpts) { return this.request<T>('PUT', path, body, opts); }
  del<T>(path: string, opts?: RequestOpts) { return this.request<T>('DELETE', path, undefined, opts); }

  /** Replays queued requests (call on app resume / connectivity change). */
  flushQueue(): Promise<number> {
    if (!this.o.queue) return Promise.resolve(0);
    return this.o.queue.drain(async (r) => {
      try { await this.request(r.method, r.path, r.body, { headers: r.headers, idempotent: true }); return true; }
      catch (e) { return e instanceof ApiError && !e.isNetwork && e.status < 500; } // drop poison 4xx, keep on network/5xx
    });
  }
}
