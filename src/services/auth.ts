/**
 * Authentication service (local implementation).
 *
 * HONEST SECURITY NOTE: this is local-only auth. Accounts, password hashes, sessions and the
 * admin flag all live on the user's device. PBKDF2 + salts + lockout protect against casual
 * snooping and make the flows realistic, but anyone with device access (devtools, rooted phone,
 * editing storage, patching the JS bundle, or reading VITE_* build config out of the bundle) can
 * bypass every check here, including the admin role. The real guarantee (server-verified
 * identity, server-side role checks, server-authoritative economy) only arrives with the online
 * backend; this interface is shaped so a remote implementation can drop in unchanged.
 */
import { systemClock, type Clock } from '../core/clock';
import { newAccountId, type LinkedIdentity } from '../core/identity';
import { addIdentity } from './identity';
import { getDefaultStore, type KeyValueStore } from './storage';

export type Role = 'player' | 'admin';

export interface Session {
  token: string;
  accountId: string;
  username: string;
  role: Role;
  guest: boolean;
  createdAt: number;
  expiresAt: number;
}

export interface AccountSummary { accountId: string; username: string; role: Role; guest: boolean; createdAt: number; }

export type AuthErrorCode =
  | 'invalid_input' | 'username_taken' | 'bad_credentials' | 'locked'
  | 'no_session' | 'forbidden' | 'not_found' | 'not_configured' | 'identity_taken';

export class AuthError extends Error {
  constructor(public readonly code: AuthErrorCode, message: string, public readonly retryAfterMs?: number) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface AuthService {
  register(username: string, password: string): Promise<Session>;
  login(username: string, password: string): Promise<Session>;
  /** Quick-play account with no password. Upgrade later with upgradeGuest (keeps accountId, hence the save). */
  loginAsGuest(): Promise<Session>;
  upgradeGuest(username: string, password: string): Promise<Session>;
  logout(): Promise<void>;
  currentSession(): Promise<Session | null>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;
  /** Guests need no password; registered accounts must confirm it. */
  deleteAccount(password?: string): Promise<void>;
  /** Local-only, admin sessions only. */
  listAccounts(): Promise<AccountSummary[]>;
  promoteToAdmin(username: string, adminSecret: string): Promise<void>;
}

interface AccountRecord {
  id: string;
  username: string;      // display casing
  role: Role;
  guest: boolean;
  salt: string;          // base64
  hash: string;          // base64
  iterations: number;
  createdAt: number;
  failedAttempts: number;
  lockedUntil: number;
  /** Linked sign-in methods. accountId (`id`) never changes; identities/username may. Missing on pre-v2 records. */
  identities?: LinkedIdentity[];
}

export interface LocalAuthOptions {
  store?: KeyValueStore;
  now?: () => number;
  /** Preferred: injected game clock (used when `now` is not given). */
  clock?: Clock;
  sessionTtlMs?: number;
  /** Defaults to import.meta.env.VITE_ADMIN_BOOTSTRAP_PASSWORD. Empty/undefined => no admin is seeded. */
  adminBootstrapPassword?: string;
  /** PBKDF2 iterations; clamped to >=150000 unless allowWeakHashingForTests is set. */
  iterations?: number;
  allowWeakHashingForTests?: boolean;
  onAccountDeleted?: (accountId: string) => Promise<void> | void;
}

export const PBKDF2_ITERATIONS = 150_000;
export const DEFAULT_SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
export const MAX_FREE_ATTEMPTS = 5;
export const ADMIN_USERNAME = 'admin';
const ACCOUNTS_KEY = 'auth:accounts';
const SESSION_KEY = 'auth:session';

const enc = new TextEncoder();

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return b64(new Uint8Array(bits));
}

export function validateUsername(u: string): void {
  if (typeof u !== 'string' || !/^[A-Za-z0-9_]{3,20}$/.test(u))
    throw new AuthError('invalid_input', 'Username must be 3-20 letters, digits or underscores.');
}
export function validatePassword(p: string, username?: string): void {
  if (typeof p !== 'string' || p.length < 8 || p.length > 128)
    throw new AuthError('invalid_input', 'Password must be 8-128 characters.');
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p))
    throw new AuthError('invalid_input', 'Password must contain a letter and a digit.');
  if (username && p.toLowerCase() === username.toLowerCase())
    throw new AuthError('invalid_input', 'Password must differ from the username.');
}

function envAdminPassword(): string | undefined {
  try {
    const v = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ADMIN_BOOTSTRAP_PASSWORD;
    return v || undefined;
  } catch { return undefined; }
}

export class LocalAuthService implements AuthService {
  private readonly store: KeyValueStore;
  private readonly now: () => number;
  private readonly ttl: number;
  private readonly iterations: number;
  private readonly secret: string | undefined;
  private readonly onDeleted?: (id: string) => Promise<void> | void;
  private chain: Promise<unknown> = Promise.resolve();
  private bootstrapped = false;

  constructor(opts: LocalAuthOptions = {}) {
    this.store = opts.store ?? getDefaultStore();
    this.now = opts.now ?? (() => (opts.clock ?? systemClock).now());
    this.ttl = opts.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    const it = opts.iterations ?? PBKDF2_ITERATIONS;
    this.iterations = opts.allowWeakHashingForTests ? it : Math.max(it, PBKDF2_ITERATIONS);
    this.secret = (opts.adminBootstrapPassword ?? envAdminPassword()) || undefined;
    this.onDeleted = opts.onAccountDeleted;
  }

  // ---- internals -------------------------------------------------------
  /** Serialise all mutating operations so read-modify-write on storage can't interleave. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(async () => { await this.bootstrap(); return fn(); });
    this.chain = p.catch(() => undefined);
    return p;
  }
  private async readAccounts(): Promise<AccountRecord[]> {
    const raw = await this.store.get(ACCOUNTS_KEY);
    if (!raw) return [];
    try { const v = JSON.parse(raw); return Array.isArray(v) ? (v as AccountRecord[]) : []; } catch { return []; }
  }
  private writeAccounts(a: AccountRecord[]): Promise<void> { return this.store.set(ACCOUNTS_KEY, JSON.stringify(a)); }
  private find(accts: AccountRecord[], username: string): AccountRecord | undefined {
    const u = username.toLowerCase();
    return accts.find((a) => a.username.toLowerCase() === u);
  }
  private async hashNew(password: string): Promise<{ salt: string; hash: string; iterations: number }> {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    return { salt: b64(salt), hash: await derive(password, salt, this.iterations), iterations: this.iterations };
  }
  private async verify(acct: AccountRecord, password: string): Promise<boolean> {
    const h = await derive(password, unb64(acct.salt), acct.iterations);
    return safeEqual(h, acct.hash);
  }
  private toSession(a: AccountRecord): Session {
    const t = this.now();
    return { token: randomHex(32), accountId: a.id, username: a.username, role: a.role, guest: a.guest, createdAt: t, expiresAt: t + this.ttl };
  }
  private async startSession(a: AccountRecord): Promise<Session> {
    const s = this.toSession(a);
    await this.store.set(SESSION_KEY, JSON.stringify(s));
    return s;
  }
  private async readSession(accts?: AccountRecord[]): Promise<{ session: Session; acct: AccountRecord } | null> {
    const raw = await this.store.get(SESSION_KEY);
    if (!raw) return null;
    let s: Session;
    try { s = JSON.parse(raw) as Session; } catch { return null; }
    if (!s || typeof s.expiresAt !== 'number' || s.expiresAt <= this.now()) {
      await this.store.remove(SESSION_KEY);
      return null;
    }
    const acct = (accts ?? (await this.readAccounts())).find((a) => a.id === s.accountId);
    if (!acct) { await this.store.remove(SESSION_KEY); return null; }
    // Role/username always come from the account record, not the stored session blob.
    return { session: { ...s, role: acct.role, username: acct.username, guest: acct.guest }, acct };
  }
  private async requireSession(): Promise<{ session: Session; acct: AccountRecord; accts: AccountRecord[] }> {
    const accts = await this.readAccounts();
    const cur = await this.readSession(accts);
    if (!cur) throw new AuthError('no_session', 'Not signed in.');
    return { ...cur, accts };
  }
  private async bootstrap(): Promise<void> {
    if (this.bootstrapped) return;
    this.bootstrapped = true;
    if (!this.secret) return;
    const accts = await this.readAccounts();
    if (this.find(accts, ADMIN_USERNAME)) return;
    const h = await this.hashNew(this.secret);
    accts.push({
      id: newAccountId(), username: ADMIN_USERNAME, role: 'admin', guest: false, ...h, identities: [this.pwIdentity(ADMIN_USERNAME)],
      createdAt: this.now(), failedAttempts: 0, lockedUntil: 0,
    });
    await this.writeAccounts(accts);
  }

  private pwIdentity(username: string): LinkedIdentity {
    return { provider: 'local_password', externalId: username.toLowerCase(), linkedAt: this.now() };
  }

  // ---- identities (accountId is stable; these attach/detach sign-in methods) -------------
  /** Idempotent. Throws identity_taken if provider+externalId belongs to a different account. */
  linkIdentity(accountId: string, identity: Omit<LinkedIdentity, 'linkedAt'> & { linkedAt?: number }): Promise<LinkedIdentity[]> {
    return this.run(async () => {
      const accts = await this.readAccounts();
      const acct = accts.find((a) => a.id === accountId);
      if (!acct) throw new AuthError('not_found', 'No such account.');
      const taken = accts.find((a) => a.id !== accountId && (a.identities ?? []).some((i) => i.provider === identity.provider && i.externalId === identity.externalId));
      if (taken) throw new AuthError('identity_taken', 'That sign-in method is already linked to another account.');
      acct.identities = addIdentity(acct.identities ?? [], { ...identity, linkedAt: identity.linkedAt ?? this.now() });
      await this.writeAccounts(accts);
      return acct.identities;
    });
  }
  listIdentities(accountId: string): Promise<LinkedIdentity[]> {
    return this.run(async () => (await this.readAccounts()).find((a) => a.id === accountId)?.identities ?? []);
  }
  /** Finds the account an external identity maps to (sign-in with Google Play Games, local mock). */
  findAccountByIdentity(provider: LinkedIdentity['provider'], externalId: string): Promise<string | null> {
    return this.run(async () => (await this.readAccounts()).find((a) => (a.identities ?? []).some((i) => i.provider === provider && i.externalId === externalId))?.id ?? null);
  }
  /** Rename the signed-in registered account. accountId, identities' owner and the save are unchanged. */
  changeUsername(newUsername: string): Promise<Session> {
    return this.run(async () => {
      const { acct, accts } = await this.requireSession();
      if (acct.guest) throw new AuthError('forbidden', 'Register first.');
      validateUsername(newUsername);
      const clash = this.find(accts, newUsername);
      if (clash && clash.id !== acct.id) throw new AuthError('username_taken', 'That username is taken.');
      acct.identities = (acct.identities ?? []).filter((i) => i.provider !== 'local_password');
      acct.username = newUsername;
      acct.identities = addIdentity(acct.identities, this.pwIdentity(newUsername));
      await this.writeAccounts(accts);
      return this.startSession(acct);
    });
  }

  // ---- AuthService -----------------------------------------------------
  register(username: string, password: string): Promise<Session> {
    return this.run(async () => {
      validateUsername(username);
      validatePassword(password, username);
      const accts = await this.readAccounts();
      if (this.find(accts, username)) throw new AuthError('username_taken', 'That username is taken.');
      const acct: AccountRecord = {
        id: newAccountId(), username, role: 'player', guest: false, ...(await this.hashNew(password)), identities: [this.pwIdentity(username)],
        createdAt: this.now(), failedAttempts: 0, lockedUntil: 0,
      };
      accts.push(acct);
      await this.writeAccounts(accts);
      return this.startSession(acct);
    });
  }

  login(username: string, password: string): Promise<Session> {
    return this.run(async () => {
      if (typeof username !== 'string' || typeof password !== 'string' || !username || !password)
        throw new AuthError('invalid_input', 'Enter a username and password.');
      const accts = await this.readAccounts();
      const acct = this.find(accts, username);
      if (!acct || acct.guest) {
        await derive(password, new Uint8Array(16), this.iterations); // equalise timing
        throw new AuthError('bad_credentials', 'Wrong username or password.');
      }
      const t = this.now();
      if (acct.lockedUntil > t)
        throw new AuthError('locked', 'Too many attempts. Try again later.', acct.lockedUntil - t);
      if (!(await this.verify(acct, password))) {
        acct.failedAttempts += 1;
        if (acct.failedAttempts >= MAX_FREE_ATTEMPTS) {
          const backoff = Math.min(30_000 * 2 ** (acct.failedAttempts - MAX_FREE_ATTEMPTS), 15 * 60_000);
          acct.lockedUntil = t + backoff;
        }
        await this.writeAccounts(accts);
        throw new AuthError('bad_credentials', 'Wrong username or password.');
      }
      acct.failedAttempts = 0;
      acct.lockedUntil = 0;
      if (acct.iterations < this.iterations) Object.assign(acct, await this.hashNew(password));
      await this.writeAccounts(accts);
      return this.startSession(acct);
    });
  }

  loginAsGuest(): Promise<Session> {
    return this.run(async () => {
      const accts = await this.readAccounts();
      const id = randomHex(4);
      const acct: AccountRecord = {
        id: newAccountId(), username: `guest_${id}`, role: 'player', guest: true, salt: '', hash: '', identities: [],
        iterations: 0, createdAt: this.now(), failedAttempts: 0, lockedUntil: 0,
      };
      accts.push(acct);
      await this.writeAccounts(accts);
      return this.startSession(acct);
    });
  }

  upgradeGuest(username: string, password: string): Promise<Session> {
    return this.run(async () => {
      const { acct, accts } = await this.requireSession();
      if (!acct.guest) throw new AuthError('forbidden', 'Only guest accounts can be upgraded.');
      validateUsername(username);
      validatePassword(password, username);
      if (this.find(accts, username)) throw new AuthError('username_taken', 'That username is taken.');
      Object.assign(acct, await this.hashNew(password), { username, guest: false });
      acct.identities = addIdentity(acct.identities ?? [], this.pwIdentity(username));
      await this.writeAccounts(accts);
      return this.startSession(acct); // accountId unchanged => save is kept
    });
  }

  logout(): Promise<void> { return this.run(() => this.store.remove(SESSION_KEY)); }

  currentSession(): Promise<Session | null> {
    return this.run(async () => (await this.readSession())?.session ?? null);
  }

  changePassword(oldPassword: string, newPassword: string): Promise<void> {
    return this.run(async () => {
      const { acct, accts } = await this.requireSession();
      if (acct.guest) throw new AuthError('forbidden', 'Guests have no password; register first.');
      if (!(await this.verify(acct, oldPassword))) throw new AuthError('bad_credentials', 'Wrong password.');
      validatePassword(newPassword, acct.username);
      Object.assign(acct, await this.hashNew(newPassword));
      await this.writeAccounts(accts);
    });
  }

  deleteAccount(password?: string): Promise<void> {
    return this.run(async () => {
      const { acct, accts } = await this.requireSession();
      if (!acct.guest && !(await this.verify(acct, password ?? '')))
        throw new AuthError('bad_credentials', 'Wrong password.');
      await this.writeAccounts(accts.filter((a) => a.id !== acct.id));
      await this.store.remove(SESSION_KEY);
      await this.onDeleted?.(acct.id);
    });
  }

  listAccounts(): Promise<AccountSummary[]> {
    return this.run(async () => {
      const { session, accts } = await this.requireSession();
      if (session.role !== 'admin') throw new AuthError('forbidden', 'Admin only.');
      return accts.map((a) => ({ accountId: a.id, username: a.username, role: a.role, guest: a.guest, createdAt: a.createdAt }));
    });
  }

  promoteToAdmin(username: string, adminSecret: string): Promise<void> {
    return this.run(async () => {
      if (!this.secret) throw new AuthError('not_configured', 'No admin secret is configured for this build.');
      if (typeof adminSecret !== 'string' || !safeEqual(adminSecret, this.secret))
        throw new AuthError('forbidden', 'Invalid admin secret.');
      const accts = await this.readAccounts();
      const acct = this.find(accts, username);
      if (!acct || acct.guest) throw new AuthError('not_found', 'No such registered account.');
      acct.role = 'admin';
      await this.writeAccounts(accts);
    });
  }
}
