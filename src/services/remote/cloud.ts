/**
 * CloudService: the online account and cloud-save client (only exists when VITE_ONLINE=1).
 * The game stays local-first: the device save is the working copy, and this service mirrors it to the Worker on
 * stage clear, summon and app close, and loads it on login. A failed or offline push never blocks play.
 * The cloud account has its own id; the save's accountId is rewritten at the boundary (toCloud / fromCloud).
 */
import type { PlayerSave } from '../../core/types';
import { compareProgress } from '../../engine/progress';
import type { KeyValueStore } from '../storage';
import { ApiClient, ApiError } from './api';

export type CloudStatus = 'signed_out' | 'idle' | 'saving' | 'saved' | 'offline' | 'error';
export interface CloudSession { token: string; accountId: string; email: string; displayName: string | null; expiresAt: number }
export interface CloudBackup { slot: number; savedAt: number; reason: string }
export type PushResult = { kind: 'ok'; conflict?: 'local_won' } | { kind: 'remote_won'; save: PlayerSave } | { kind: 'offline' } | { kind: 'error'; code: string };
export interface BossStartResult { seed: number; expiresAt: number; day: number; bossId: string; attemptsLeft: number }
export interface BossSubmitResult { day: number; bossId: string; damage: number; best: number; improved: boolean; rank: number; total: number }
export interface BossBoard { day: number; bossId: string; resetsAt: number; total: number; rewards: boolean; top: { rank: number; name: string; damage: number; you: boolean }[]; me: { rank: number; damage: number; name: string | null } | null }
export type LoginOutcome = { kind: 'adopted_cloud'; save: PlayerSave } | { kind: 'kept_local' | 'created' };

const SESSION_KEY = 'cloud:session';
const revKey = (id: string) => `cloud:rev:${id}`;

export class CloudService {
  private sess: CloudSession | null = null;
  private st: CloudStatus = 'signed_out';
  private lastSavedAt = 0;
  private listeners = new Set<() => void>();
  private inFlight: Promise<PushResult> | null = null;
  api!: ApiClient;
  constructor(private readonly store: KeyValueStore, private readonly now: () => number) {}

  bind(api: ApiClient): void { this.api = api; }
  token = (): string | null => this.sess?.token ?? null;
  get session(): CloudSession | null { return this.sess; }
  get status(): CloudStatus { return this.st; }
  get savedAt(): number { return this.lastSavedAt; }
  onChange(cb: () => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private set(status: CloudStatus): void { this.st = status; this.listeners.forEach((f) => f()); }

  async init(): Promise<void> {
    try {
      const raw = await this.store.get(SESSION_KEY);
      const s = raw ? JSON.parse(raw) as CloudSession : null;
      if (s && s.expiresAt > this.now()) { this.sess = s; this.st = 'idle'; } else if (s) await this.store.remove(SESSION_KEY);
    } catch { /* corrupt entry: stay signed out */ }
  }
  private async adopt(r: { token: string; accountId: string; expiresAt: number; displayName?: string | null }, email: string): Promise<void> {
    this.sess = { token: r.token, accountId: r.accountId, email, displayName: r.displayName ?? null, expiresAt: r.expiresAt };
    await this.store.set(SESSION_KEY, JSON.stringify(this.sess));
    this.set('idle');
  }

  /** The cloud copy of a local save, stamped with the cloud account id. */
  toCloud = (save: PlayerSave): PlayerSave => ({ ...save, accountId: this.sess!.accountId });
  /** The local copy of a cloud save, keeping this device's profile id. */
  fromCloud = (save: PlayerSave, localId: string): PlayerSave => ({ ...save, accountId: localId });

  /** Creates the online account; the current device save becomes its first cloud save (nothing is lost). */
  async register(email: string, password: string, displayName: string | undefined, local: PlayerSave): Promise<void> {
    const r = await this.api.post<{ token: string; accountId: string; expiresAt: number; displayName: string | null }>('/v1/auth/register', { email, password, ...(displayName ? { displayName } : {}), guestSave: local }, { idempotent: false });
    await this.adopt(r, email.trim().toLowerCase());
    await this.store.set(revKey(r.accountId), '1');
    this.lastSavedAt = this.now(); this.set('saved');
  }

  /** Logs in, then reconciles with the device save: the one with more progress wins, the other is backed up server-side. */
  async login(email: string, password: string, local: PlayerSave): Promise<LoginOutcome> {
    const r = await this.api.post<{ token: string; accountId: string; expiresAt: number; displayName: string | null }>('/v1/auth/login', { email, password }, { idempotent: false });
    await this.adopt(r, email.trim().toLowerCase());
    const cloud = await this.pull();
    if (!cloud) { await this.push(local); return { kind: 'created' }; }
    const remote = this.fromCloud(cloud.save, local.accountId);
    if (compareProgress(remote, local) > 0) { this.lastSavedAt = this.now(); this.set('saved'); return { kind: 'adopted_cloud', save: remote }; }
    await this.push(local);
    return { kind: 'kept_local' };
  }

  async logout(): Promise<void> {
    try { await this.api.post('/v1/auth/logout', undefined, { idempotent: false }); } catch { /* token expires on its own */ }
    this.sess = null; await this.store.remove(SESSION_KEY); this.set('signed_out');
  }

  async pull(): Promise<{ save: PlayerSave; revision: string } | null> {
    if (!this.sess) return null;
    try {
      const r = await this.api.get<{ save: PlayerSave; revision: string }>('/v1/save');
      await this.store.set(revKey(this.sess.accountId), r.revision);
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  /** Mirrors the device save to the cloud. Never throws; the result says what happened. Concurrent calls share one request. */
  push(local: PlayerSave, opts: { keepalive?: boolean } = {}): Promise<PushResult> {
    if (!this.sess) return Promise.resolve({ kind: 'error', code: 'signed_out' });
    if (this.inFlight) return this.inFlight;
    const run = this.doPush(local, opts).finally(() => { this.inFlight = null; });
    this.inFlight = run;
    return run;
  }
  private async doPush(local: PlayerSave, opts: { keepalive?: boolean }): Promise<PushResult> {
    const id = this.sess!.accountId;
    this.set('saving');
    try {
      const rev = (await this.store.get(revKey(id))) ?? '*';
      const r = await this.api.put<{ revision: string; conflict?: 'local_won' }>('/v1/save', { save: this.toCloud(local) }, { headers: { 'If-Match': rev }, keepalive: opts.keepalive });
      await this.store.set(revKey(id), r.data.revision);
      this.lastSavedAt = this.now(); this.set('saved');
      return { kind: 'ok', conflict: r.data.conflict };
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) { this.set('offline'); return { kind: 'offline' }; }
      if (e instanceof ApiError && e.status === 409) {
        const body = e.body as { save: PlayerSave; revision: string };
        await this.store.set(revKey(id), body.revision);
        this.lastSavedAt = this.now(); this.set('saved');
        return { kind: 'remote_won', save: this.fromCloud(body.save, local.accountId) };
      }
      if (e instanceof ApiError && e.status === 401) { this.sess = null; await this.store.remove(SESSION_KEY); this.set('signed_out'); return { kind: 'error', code: 'unauthorized' }; }
      this.set('error');
      return { kind: 'error', code: e instanceof ApiError ? e.code : 'unknown' };
    }
  }

  async setDisplayName(name: string): Promise<void> {
    const r = await this.api.request<{ displayName: string }>('PUT', '/v1/profile/name', { displayName: name });
    if (this.sess) { this.sess = { ...this.sess, displayName: r.data.displayName }; await this.store.set(SESSION_KEY, JSON.stringify(this.sess)); this.set(this.st); }
  }
  async listBackups(): Promise<CloudBackup[]> { return (await this.api.get<{ backups: CloudBackup[] }>('/v1/save/backups')).backups; }
  async restoreBackup(slot: number, localId: string): Promise<PlayerSave> {
    const r = await this.api.post<{ save: PlayerSave; revision: string }>(`/v1/save/backups/${slot}/restore`, undefined, { idempotent: false });
    if (this.sess) await this.store.set(revKey(this.sess.accountId), r.revision);
    return this.fromCloud(r.save, localId);
  }

  /** Asks the server for this attempt's battle seed (random, single use, 30 minutes). Throws when offline or out of attempts. */
  bossStart(): Promise<BossStartResult> { return this.api.post<BossStartResult>('/v1/boss/start', undefined, { idempotent: false }); }

  /** Sends the saved squad and the seed the server issued. The server replays the fight itself and answers with the damage it computed. */
  async submitBoss(local: PlayerSave, seed: number, squad: string[]): Promise<BossSubmitResult> {
    if (this.inFlight) await this.inFlight;
    const pushed = await this.push(local);                       // the server replays from its copy of the save, so it must be current
    if (pushed.kind === 'offline') throw new ApiError(0, 'network', 'offline');
    return this.api.post<BossSubmitResult>('/v1/leaderboard/boss', { seed, squad }, { idempotent: false });
  }
  bossBoard(day?: number): Promise<BossBoard> { return this.api.get<BossBoard>(`/v1/leaderboard/boss${day !== undefined ? `?day=${day}` : ''}`); }
}
