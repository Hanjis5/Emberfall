import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index';
import type { Env } from '../src/env';
import { createEmptySave } from '../../src/services/save';
import type { PlayerSave } from '../../src/core/types';

/** Minimal D1 over node:sqlite so the real Worker code runs under vitest with the real schema.sql. */
class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private params: unknown[] = []) {}
  bind(...v: unknown[]) { return new Stmt(this.db, this.sql, v); }
  async first<T>() { return (this.db.prepare(this.sql).get(...(this.params as never[])) as T | undefined) ?? null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...(this.params as never[])) as T[] }; }
  async run() { const r = this.db.prepare(this.sql).run(...(this.params as never[])); return { success: true, meta: { changes: Number(r.changes) } }; }
}
export function createD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  return {
    raw: db,
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec('BEGIN');
      try { const out = []; for (const s of stmts) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export interface TestApp {
  env: Env; clock: { t: number }; host: string;
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any }>;
}
export function makeApp(startAt = Date.UTC(2026, 11, 4, 12, 0, 0)): TestApp {
  const clock = { t: startAt };
  const env = { DB: createD1() as unknown as D1Database, FILES: {} as R2Bucket, ALLOWED_ORIGINS: '', CONTENT_PREFIX: 'content/', NOW: () => clock.t } as Env;
  const self: TestApp = {
    env, clock, host: 'api.test',
    async call(method, path, body, headers = {}) {
      const res = await worker.fetch(new Request(`https://${self.host}${path}`, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
  };
  return self;
}
export const bearer = (token: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${token}`, ...extra });

export const PASSWORD = 'correct horse battery';
export async function registerUser(app: TestApp, email: string, extra: Record<string, unknown> = {}) {
  const gs = extra.guestSave as PlayerSave | undefined;
  const body = { email, password: PASSWORD, ...(gs && !('genesis' in extra) ? { genesis: { createdAt: gs.createdAt } } : {}), ...extra };
  const r = await app.call('POST', '/v1/auth/register', body, { 'CF-Connecting-IP': `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  return { ...r, token: r.body?.token as string, accountId: r.body?.accountId as string };
}
export function guestSave(accountId = 'acc_11111111-2222-3333-4444-555555555555', mutate?: (s: PlayerSave) => PlayerSave): PlayerSave {
  const s = createEmptySave(accountId, 'Guest');
  return mutate ? mutate(s) : s;
}

/** An ApiClient-compatible fetch that talks straight to the Worker (optionally "offline"). */
export function workerFetch(app: TestApp, state: { offline?: boolean } = {}): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    if (state.offline) throw new TypeError('network down');
    const u = new URL(url);
    return worker.fetch(new Request(`https://api.test${u.pathname}${u.search}`, init), app.env);
  }) as unknown as typeof fetch;
}

/** Test seeding only: overwrite an account's server-side state directly (the way a database fixture would), so a test can start from a strong squad. */
export function seedAuth(app: TestApp, save: PlayerSave): void {
  const raw = (app.env.DB as any).raw, text = JSON.stringify(save);
  raw.prepare('UPDATE auth_state SET nonce = ?, last_at = 0, baseline_json = ?, json = ? WHERE account_id = ?').run(save.rngNonce, text, text, save.accountId);
  raw.prepare('UPDATE saves SET json = ? WHERE account_id = ?').run(text, save.accountId);
}
