/**
 * Promo codes. The app only ever holds salted PBKDF2 hashes of codes (never the codes), checks the dates and the
 * total-use cap, and hands the reward to the economy as an inbox message. Once the backend exists a
 * RemoteHashedPromoProvider (POST /v1/promo/redeem) replaces the local list and the app holds no list at all.
 *
 * Guessing is slowed by AttemptLimiter: 5 invalid tries, then a 60 second wait.
 */
import type { PromoGrant } from '../core/economy';
import type { KeyValueStore } from './storage';
import { rewardFromSimple, type SimpleReward } from './mail';

export type PromoErrorCode = 'invalid' | 'not_started' | 'expired' | 'exhausted' | 'locked';
export class PromoError extends Error {
  constructor(public readonly code: PromoErrorCode, message: string, public readonly retryAfterMs?: number) { super(message); this.name = 'PromoError'; }
}
export const PROMO_MESSAGES: Record<PromoErrorCode | 'used' | 'empty', string> = {
  invalid: "That code isn't valid. Check the spelling and try again.",
  not_started: "This code isn't active yet.",
  expired: 'This code has expired.',
  exhausted: 'This code has reached its use limit.',
  used: "You've already used this code.",
  locked: 'Too many tries. Please wait a moment.',
  empty: 'Enter a code first.',
};

// ---- hashing --------------------------------------------------------------------
export const PROMO_SALT = 'emberfall.promo.v1';
export const PROMO_ITERATIONS = 100_000;
export const normalizeCode = (code: string): string => code.toUpperCase().replace(/[\s-]+/g, '');
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export async function hashCode(code: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(normalizeCode(code)), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(PROMO_SALT), iterations: PROMO_ITERATIONS }, key, 256));
}

// ---- definitions ----------------------------------------------------------------
/** One entry of public/promo/codes.json. Dates are ISO strings. `codeHash` is hashCode(code). */
export interface PromoEntry {
  id: string; codeHash: string; title: string; body: string; reward: SimpleReward;
  startsAt: string; endsAt: string; maxUses?: number; mailExpiresInDays?: number;
}
export interface PromoFile { codes: PromoEntry[] }

export interface PromoProvider {
  readonly name: string;
  /** Validates the code (format, hash, dates, total cap, attempt limit) and returns what to grant. Does not consume it. */
  lookup(code: string, accountId: string, now: number): Promise<PromoGrant>;
  /** Called after the economy accepted the redemption (counts toward the total-use cap). */
  confirm(promoId: string): Promise<void>;
}

// ---- attempt limiter ------------------------------------------------------------
export interface LimiterOpts { maxFails?: number; lockMs?: number; decayMs?: number }
export class AttemptLimiter {
  private readonly max: number; private readonly lock: number; private readonly decay: number;
  constructor(private readonly store: KeyValueStore, private readonly key: string, o: LimiterOpts = {}) {
    this.max = o.maxFails ?? 5; this.lock = o.lockMs ?? 60_000; this.decay = o.decayMs ?? 10 * 60_000;
  }
  private async load(): Promise<{ fails: number; lockedUntil: number; last: number }> {
    try { const raw = await this.store.get(this.key); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
    return { fails: 0, lockedUntil: 0, last: 0 };
  }
  /** Milliseconds the caller must still wait (0 = free to try). */
  async waitMs(now: number): Promise<number> { return Math.max(0, (await this.load()).lockedUntil - now); }
  async fail(now: number): Promise<number> {
    const s = await this.load();
    const fails = now - s.last > this.decay && s.lockedUntil <= now ? 1 : s.fails + 1;
    const lockedUntil = fails >= this.max ? now + this.lock : 0;
    await this.store.set(this.key, JSON.stringify({ fails: lockedUntil ? 0 : fails, lockedUntil, last: now }));
    return lockedUntil ? this.lock : 0;
  }
  async success(): Promise<void> { await this.store.remove(this.key); }
}

// ---- local provider -------------------------------------------------------------
export interface LocalPromoDeps { store: KeyValueStore; fetchFn?: typeof fetch; url: string; adminCodes?: boolean }
const USAGE_KEY = 'promo:usage';
export const ADMIN_PROMOS_KEY = 'admin:promos';

export class LocalHashedPromoProvider implements PromoProvider {
  readonly name = 'local-hashed (codes.json)';
  private cache: PromoEntry[] | null = null;
  constructor(private readonly d: LocalPromoDeps) {}

  private async entries(): Promise<PromoEntry[]> {
    if (!this.cache) {
      let list: PromoEntry[] = [];
      try {
        const res = await (this.d.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a)))(this.d.url, { cache: 'no-store' });
        if (res.ok) { const f = (await res.json()) as PromoFile; if (Array.isArray(f.codes)) list = f.codes; }
      } catch { /* no file */ }
      this.cache = list;
    }
    if (!this.d.adminCodes) return this.cache;
    try { const raw = await this.d.store.get(ADMIN_PROMOS_KEY); return raw ? [...this.cache, ...(JSON.parse(raw) as PromoEntry[])] : this.cache; } catch { return this.cache; }
  }
  invalidate(): void { this.cache = null; }
  private async usage(): Promise<Record<string, number>> {
    try { const raw = await this.d.store.get(USAGE_KEY); return raw ? (JSON.parse(raw) as Record<string, number>) : {}; } catch { return {}; }
  }

  async lookup(code: string, accountId: string, now: number): Promise<PromoGrant> {
    const limiter = new AttemptLimiter(this.d.store, `promo:attempts:${accountId}`);
    const wait = await limiter.waitMs(now);
    if (wait > 0) throw new PromoError('locked', `Too many tries. Try again in ${Math.ceil(wait / 1000)} seconds.`, wait);
    const norm = normalizeCode(code);
    const h = norm.length >= 3 && norm.length <= 40 ? await hashCode(norm) : '';
    const entry = h ? (await this.entries()).find((e) => e.codeHash === h) : undefined;
    if (!entry) {
      const lock = await limiter.fail(now);
      if (lock) throw new PromoError('locked', `Too many tries. Try again in ${Math.ceil(lock / 1000)} seconds.`, lock);
      throw new PromoError('invalid', PROMO_MESSAGES.invalid);
    }
    await limiter.success();
    const start = Date.parse(entry.startsAt), end = Date.parse(entry.endsAt);
    if (Number.isFinite(start) && now < start) throw new PromoError('not_started', PROMO_MESSAGES.not_started);
    if (Number.isFinite(end) && now >= end) throw new PromoError('expired', PROMO_MESSAGES.expired);
    if (entry.maxUses !== undefined && ((await this.usage())[entry.id] ?? 0) >= entry.maxUses) throw new PromoError('exhausted', PROMO_MESSAGES.exhausted);
    const reward = rewardFromSimple(entry.reward);
    if (!reward) throw new PromoError('invalid', PROMO_MESSAGES.invalid);
    return { id: entry.id, title: entry.title, body: entry.body, reward, mailExpiresInDays: entry.mailExpiresInDays };
  }
  async confirm(promoId: string): Promise<void> {
    const u = await this.usage();
    u[promoId] = (u[promoId] ?? 0) + 1;
    await this.d.store.set(USAGE_KEY, JSON.stringify(u));
  }
}
/** Used by the admin panel and scripts/promo-hash.mjs to author an entry. */
export async function makePromoEntry(o: { id: string; code: string; title: string; body: string; reward: SimpleReward; startsAt: string; endsAt: string; maxUses?: number; mailExpiresInDays?: number }): Promise<PromoEntry> {
  const { code, ...rest } = o;
  return { ...rest, codeHash: await hashCode(code) };
}

/**
 * Server-side redemption. Contract: POST /v1/promo/redeem { code } (Bearer session) -> 200 PromoGrant, or 4xx
 * { code: 'invalid'|'not_started'|'expired'|'exhausted'|'locked', retryAfterMs? }. The server hashes the code, checks
 * dates, per-account and total caps and rate limits per account/IP; the app never holds the list of codes.
 */
export class RemotePromoProvider implements PromoProvider {
  readonly name = 'remote (server checks codes)';
  constructor(private readonly api: { post<T>(path: string, body: unknown): Promise<T> }) {}
  async lookup(code: string): Promise<PromoGrant> {
    try { return await this.api.post<PromoGrant>('/v1/promo/redeem', { code }); }
    catch (e) {
      const body = (e as { body?: { code?: PromoErrorCode; retryAfterMs?: number } }).body;
      const c = body?.code ?? 'invalid';
      throw new PromoError(c, PROMO_MESSAGES[c], body?.retryAfterMs);
    }
  }
  async confirm(): Promise<void> { /* the server counts the use when it grants */ }
}
