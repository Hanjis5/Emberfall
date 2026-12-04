/**
 * CloudService: the online account and cloud-save client (only exists when VITE_ONLINE=1).
 * The game stays local-first: the device save is the working copy, and this service mirrors it to the Worker on
 * stage clear, summon and app close, and loads it on login. A failed or offline push never blocks play.
 * The cloud account has its own id; the save's accountId is rewritten at the boundary (toCloud / fromCloud).
 */
import type { EconomyTxn, VerifiedReceipt } from '../../core/economy';
import type { PlayerSave, RewardItem } from '../../core/types';
import { localOffsetMin } from '../../core/clock';
import type { ArenaSnapshot } from '../../engine/arena';
import type { EventInstance } from '../../engine/events';
import type { TxnHistoryData } from '../history';
import type { KeyValueStore } from '../storage';
import { ApiClient, ApiError } from './api';

export type CloudStatus = 'signed_out' | 'idle' | 'saving' | 'saved' | 'offline' | 'error';
export interface CloudSession { token: string; accountId: string; email: string; displayName: string | null; expiresAt: number; /** the zone free-energy windows use; the server's copy, never the device's */ tzOffsetMin: number }
export interface CloudBackup { slot: number; savedAt: number; reason: string }
/** `corrected`: the server did not accept something (a rejected transaction, or a save that did not match its ledger) and sent its own state back. */
export type PushResult = { kind: 'ok' } | { kind: 'remote_won'; save: PlayerSave } | { kind: 'corrected'; save: PlayerSave; reason: string } | { kind: 'offline' } | { kind: 'error'; code: string };
export interface BossStartResult { seed: number; expiresAt: number; day: number; bossId: string; attemptsLeft: number }
export interface BossSubmitResult { day: number; bossId: string; damage: number; best: number; improved: boolean; rank: number; total: number }
/** `shopLive`: the server's EVENT_SHOP_REWARDS switch (Cinders paid and the Cinder Shop open). Absent from older servers = off. */
/** `bannerLive`: the server's FEATURED_BANNER switch (Featured Ultra banner pulls allowed). Absent from older servers = off. */
/** `bossRushLive`: the server's BOSS_RUSH_REWARDS switch (Boss Rush milestones and placement paid). Absent from older servers = off. */
export interface EventsView { now: number; events: EventInstance[]; upcoming: EventInstance[]; rewardsLive: boolean; shopLive?: boolean; bannerLive?: boolean; bossRushLive?: boolean }
export interface BossRushMilestoneView { stages: number; reward: RewardItem[]; cinders: number; reached: boolean; claimed: boolean }
export interface BossRushView {
  now: number; rewardsLive: boolean; unlocked: boolean; attemptsPerDay: number; stages: { bossId: string; level: number }[]; tiers: { id: string; label: string; reward: RewardItem[] }[];
  event: EventInstance | null; next: EventInstance | null;
  attemptsLeft?: number; resetsAt?: number; startsCloseAt?: number; best?: { stages: number; score: number; turns: number; rank: number } | null; total?: number;
  milestones?: BossRushMilestoneView[]; top?: { rank: number; name: string; score: number; stages: number; you: boolean }[];
}
export interface BossRushStart { seed: number; event: string; expiresAt: number; attemptsLeft: number; squad: string[] }
export interface BossRushFinish { event: string; result: { stagesCleared: number; turns: number; turnsToClear: number; score: number; victory: boolean; stages: { bossId: string; cleared: boolean; turn: number | null }[] }; improved: boolean; best: { stages: number; score: number; rank: number } | null; total: number }
export interface ArenaOpponent { id: string; name: string; rating: number; tier: string; bot: boolean; power: number; heroes: { defId: string; level: number; stars: number }[] }
export interface ArenaMe {
  unlocked: boolean; unlockStage: string; rewards: boolean;
  rating?: number; tier?: string; nextTierAt?: number | null; wins?: number; losses?: number; week?: number; weekEndsAt?: number;
  attacksLeft?: number; attacksPerDay?: number; refreshAvailable?: boolean;
  defense?: (ArenaSnapshot & { power: number; setAt: number }) | null;
  log?: { attacker: string; result: 'lost' | 'defended'; ratingChange: number; at: number; forfeit: boolean }[];
}
export interface ArenaStart { seed: number; expiresAt: number; attacksLeft: number; attacker: ArenaSnapshot; defender: ArenaSnapshot; opponent: ArenaOpponent }
export interface ArenaFinish { result: 'win' | 'loss'; turns: number; ratingBefore: number; rating: number; delta: number; tier: string; bot: boolean; attacksLeft: number }
export interface ArenaBoard { week: number; weekEndsAt: number; total: number; rewards: boolean; top: { rank: number; name: string; rating: number; tier: string; record: string; you: boolean }[]; me: { rank: number; rating: number; name: string | null } | null }
export interface BossBoard { day: number; bossId: string; resetsAt: number; total: number; rewards: boolean; top: { rank: number; name: string; damage: number; you: boolean }[]; me: { rank: number; damage: number; name: string | null } | null }
/** Logging in always takes the cloud save: a device save that was not replayed by the server proves nothing. */
export type LoginOutcome = { kind: 'adopted_cloud'; save: PlayerSave };
export interface RegisterOutcome {
  /** The server's state after replaying the history. Keep playing from this. */
  save: PlayerSave;
  replay: { total: number; accepted: number; rejected: { nonce: number; kind: string; reason: string } | null; freshStart: boolean };
}

const SESSION_KEY = 'cloud:session';
const revKey = (id: string) => `cloud:rev:${id}`;
const outboxKey = (id: string) => `cloud:outbox:${id}`;
const OUTBOX_CAP = 5000;
const CLAIM_BATCH = 200;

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
  private async adopt(r: { token: string; accountId: string; expiresAt: number; displayName?: string | null; tzOffsetMin?: number }, email: string): Promise<void> {
    this.sess = { token: r.token, accountId: r.accountId, email, displayName: r.displayName ?? null, expiresAt: r.expiresAt, tzOffsetMin: r.tzOffsetMin ?? 0 };
    await this.store.set(SESSION_KEY, JSON.stringify(this.sess));
    this.set('idle');
  }

  /** The cloud copy of a local save, stamped with the cloud account id. */
  toCloud = (save: PlayerSave): PlayerSave => ({ ...save, accountId: this.sess!.accountId, economyId: this.sess!.accountId });
  /** The local copy of a cloud save: this device's profile id, but economy seeds keep deriving from the cloud account id. */
  fromCloud = (save: PlayerSave, localId: string): PlayerSave => ({ ...save, accountId: localId, economyId: save.economyId ?? this.sess?.accountId });

  /** Remembers transactions the economy committed so they can be replayed on the server. Only called while signed in. */
  async noteTxns(txns: EconomyTxn[]): Promise<void> {
    if (!this.sess || !txns.length) return;
    const key = outboxKey(this.sess.accountId), have = await this.outbox();
    const seen = new Set(have.map((t) => t.nonce));
    const next = [...have, ...txns.filter((t) => !seen.has(t.nonce))].sort((a, b) => a.nonce - b.nonce).slice(-OUTBOX_CAP);
    await this.store.set(key, JSON.stringify(next));
  }
  async outbox(): Promise<EconomyTxn[]> {
    if (!this.sess) return [];
    try { return JSON.parse((await this.store.get(outboxKey(this.sess.accountId))) ?? '[]') as EconomyTxn[]; } catch { return []; }
  }
  private setOutbox(txns: EconomyTxn[]): Promise<void> { return this.store.set(outboxKey(this.sess!.accountId), JSON.stringify(txns)); }

  /**
   * Creates the online account from the fixed new-player baseline and, when the device kept its complete transaction history, replays
   * that history on the server (batches of POST /v1/economy/claim). Nothing in the device save is trusted: the account ends where the
   * replay ends. A history that stops replaying (a forged or unsupported txn) leaves the account at the last valid state. Without a
   * complete history the account starts fresh. Returns the server's state; the caller must keep playing from it.
   */
  async register(email: string, password: string, displayName: string | undefined, local: PlayerSave, history: TxnHistoryData | null = null): Promise<RegisterOutcome> {
    const r = await this.api.post<{ token: string; accountId: string; expiresAt: number; displayName: string | null; tzOffsetMin?: number; save: PlayerSave; freshStart: boolean }>('/v1/auth/register',
      { email, password, tzOffsetMin: localOffsetMin(), ...(displayName ? { displayName } : {}), guestSave: local, genesis: history ? { createdAt: history.createdAt } : null }, { idempotent: false });
    await this.adopt(r, email.trim().toLowerCase());
    await this.store.set(revKey(r.accountId), '1');
    await this.setOutbox([]);
    let save = r.save, accepted = 0, rejected: RegisterOutcome['replay']['rejected'] = null;
    const txns = history?.txns ?? [];
    for (let i = 0; i < txns.length && !rejected; i += CLAIM_BATCH) {
      const c = await this.api.post<{ accepted: number[]; skipped: number; rejected: { nonce: number; kind: string; reason: string } | null; save: PlayerSave }>(
        '/v1/economy/claim', { txns: txns.slice(i, i + CLAIM_BATCH) }, { idempotent: false });
      accepted += c.accepted.length + c.skipped; rejected = c.rejected; save = c.save;
    }
    this.lastSavedAt = this.now(); this.set('saved');
    return { save: this.fromCloud(save, local.accountId), replay: { total: txns.length, accepted, rejected, freshStart: r.freshStart } };
  }

  /** Logs in and takes the cloud save. A device save cannot prove how it got its gems and heroes, so it never replaces the cloud copy. */
  async login(email: string, password: string, local: PlayerSave): Promise<LoginOutcome> {
    const r = await this.api.post<{ token: string; accountId: string; expiresAt: number; displayName: string | null; tzOffsetMin?: number }>('/v1/auth/login', { email, password }, { idempotent: false });
    await this.adopt(r, email.trim().toLowerCase());
    await this.setOutbox([]);
    const cloud = (await this.pull())!;
    this.lastSavedAt = this.now(); this.set('saved');
    return { kind: 'adopted_cloud', save: this.fromCloud(cloud.save, local.accountId) };
  }

  /**
   * Google sign-in with an ID token from the device (services/googleSignIn.ts). The server verifies it. A Google account already linked
   * signs in like login (the cloud save is taken); a new one creates an account like register (the device history is replayed).
   */
  async googleSignIn(idToken: string, local: PlayerSave, history: TxnHistoryData | null = null): Promise<RegisterOutcome & { created: boolean }> {
    const r = await this.api.request<{ token: string; accountId: string; expiresAt: number; displayName: string | null; tzOffsetMin?: number; save?: PlayerSave; freshStart?: boolean; created: boolean }>('POST', '/v1/auth/google',
      { idToken, tzOffsetMin: localOffsetMin(), guestSave: local, genesis: history ? { createdAt: history.createdAt } : null }, { idempotent: false });
    await this.adopt(r.data, '');
    const p = await this.api.get<{ email: string | null }>('/v1/profile').catch(() => ({ email: null })) as { email: string | null };
    if (this.sess) { this.sess = { ...this.sess, email: p.email ?? 'Google account' }; await this.store.set(SESSION_KEY, JSON.stringify(this.sess)); }
    if (!r.data.created) {
      await this.setOutbox([]);
      const cloud = (await this.pull())!;
      this.lastSavedAt = this.now(); this.set('saved');
      return { created: false, save: this.fromCloud(cloud.save, local.accountId), replay: { total: 0, accepted: 0, rejected: null, freshStart: false } };
    }
    await this.store.set(revKey(r.data.accountId), '1');
    await this.setOutbox([]);
    const out = await this.replayHistory(r.data.save!, history);
    this.lastSavedAt = this.now(); this.set('saved');
    return { created: true, save: this.fromCloud(out.save, local.accountId), replay: { ...out.replay, freshStart: !!r.data.freshStart } };
  }
  /** Links a Google account to the signed-in account (one per account). */
  async linkGoogle(idToken: string): Promise<void> {
    await this.api.post('/v1/auth/google', { idToken }, { idempotent: false });
  }
  private async replayHistory(start: PlayerSave, history: TxnHistoryData | null): Promise<{ save: PlayerSave; replay: { total: number; accepted: number; rejected: { nonce: number; kind: string; reason: string } | null } }> {
    let save = start, accepted = 0, rejected: RegisterOutcome['replay']['rejected'] = null;
    const txns = history?.txns ?? [];
    for (let i = 0; i < txns.length && !rejected; i += CLAIM_BATCH) {
      const c = await this.api.post<{ accepted: number[]; skipped: number; rejected: { nonce: number; kind: string; reason: string } | null; save: PlayerSave }>(
        '/v1/economy/claim', { txns: txns.slice(i, i + CLAIM_BATCH) }, { idempotent: false });
      accepted += c.accepted.length + c.skipped; rejected = c.rejected; save = c.save;
    }
    return { save, replay: { total: txns.length, accepted, rejected } };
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

  /**
   * Mirrors the device to the cloud: first the transactions (the server replays each one and keeps the ledger), then the player-owned
   * parts of the save. Never throws; the result says what happened. Concurrent calls share one request.
   */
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
      const pending = await this.outbox();
      if (pending.length || !(await this.store.get(revKey(id)))) {
        const c = await this.api.post<{ accepted: number[]; rejected: { nonce: number; kind: string; reason: string } | null; nonce: number; save: PlayerSave }>(
          '/v1/economy/claim', { txns: pending, squad: local.squad }, { idempotent: false });
        await this.setOutbox(pending.filter((t) => t.nonce >= c.nonce));
        if (c.rejected) {                                        // the server's ledger wins; everything after the rejected transaction is void
          await this.setOutbox([]);
          this.lastSavedAt = this.now(); this.set('saved');
          return { kind: 'corrected', save: this.fromCloud(c.save, local.accountId), reason: `${c.rejected.kind}: ${c.rejected.reason}` };
        }
      }
      const rev = (await this.store.get(revKey(id))) ?? '*';
      const r = await this.api.put<{ revision: string }>('/v1/save', { save: this.toCloud(local) }, { headers: { 'If-Match': rev }, keepalive: opts.keepalive });
      await this.store.set(revKey(id), r.data.revision);
      this.lastSavedAt = this.now(); this.set('saved');
      return { kind: 'ok' };
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) { this.set('offline'); return { kind: 'offline' }; }
      if (e instanceof ApiError && e.status === 409) {
        const body = e.body as { error?: string; save?: PlayerSave; revision?: string; fields?: string[] };
        if (body.revision) await this.store.set(revKey(id), body.revision);
        if (body.error === 'ledger_behind') { this.set('idle'); return { kind: 'error', code: 'ledger_behind' }; }
        if (body.save) {
          await this.setOutbox([]);
          this.lastSavedAt = this.now(); this.set('saved');
          const save = this.fromCloud(body.save, local.accountId);
          return body.error === 'ledger_mismatch' ? { kind: 'corrected', save, reason: `save: ${(body.fields ?? []).join(', ')}` } : { kind: 'remote_won', save };
        }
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
  /** The server stores the time zone; it can be changed once every 7 days. Throws ApiError(429, 'tz_change_too_soon') otherwise. */
  async setTimeZone(tzOffsetMin: number): Promise<{ tzChangeAllowedAt: number }> {
    const r = await this.api.request<{ tzOffsetMin: number; tzChangeAllowedAt: number }>('PUT', '/v1/profile/tz', { tzOffsetMin });
    if (this.sess) { this.sess = { ...this.sess, tzOffsetMin: r.data.tzOffsetMin }; await this.store.set(SESSION_KEY, JSON.stringify(this.sess)); this.set(this.st); }
    return { tzChangeAllowedAt: r.data.tzChangeAllowedAt };
  }
  async profile(): Promise<{ tzOffsetMin: number; tzChangeAllowedAt: number }> {
    const r = await this.api.get<{ tzOffsetMin: number; tzChangeAllowedAt: number }>('/v1/profile');
    if (this.sess && r.tzOffsetMin !== this.sess.tzOffsetMin) { this.sess = { ...this.sess, tzOffsetMin: r.tzOffsetMin }; await this.store.set(SESSION_KEY, JSON.stringify(this.sess)); }
    return r;
  }
  async listBackups(): Promise<CloudBackup[]> { return (await this.api.get<{ backups: CloudBackup[] }>('/v1/save/backups')).backups; }
  async restoreBackup(slot: number, localId: string): Promise<PlayerSave> {
    const r = await this.api.post<{ save: PlayerSave; revision: string }>(`/v1/save/backups/${slot}/restore`, undefined, { idempotent: false });
    if (this.sess) await this.store.set(revKey(this.sess.accountId), r.revision);
    return this.fromCloud(r.save, localId);
  }

  /** Asks the server for this attempt's battle seed (random, single use, 30 minutes) and locks in the squad. The server snapshots our cloud save, so push first. */
  async bossStart(local: PlayerSave, squad: string[]): Promise<BossStartResult> {
    if (this.inFlight) await this.inFlight;
    const pushed = await this.push(local);
    if (pushed.kind === 'offline') throw new ApiError(0, 'network', 'offline');
    return this.api.post<BossStartResult>('/v1/boss/start', { squad }, { idempotent: false });
  }

  /** Posts the fight. Only the seed is sent: the server replays the squad and save it stored when it issued the seed, and answers with the damage it computed. */
  submitBoss(seed: number): Promise<BossSubmitResult> {
    return this.api.post<BossSubmitResult>('/v1/leaderboard/boss', { seed }, { idempotent: false });
  }
  bossBoard(day?: number): Promise<BossBoard> { return this.api.get<BossBoard>(`/v1/leaderboard/boss${day !== undefined ? `?day=${day}` : ''}`); }

  // ---- Arena. The server snapshots our heroes from its own ledger state, so our transactions go first.
  private async synced(local: PlayerSave): Promise<void> {
    if (this.inFlight) await this.inFlight;
    const r = await this.push(local);
    if (r.kind === 'offline') throw new ApiError(0, 'network', 'offline');
  }
  arenaMe(): Promise<ArenaMe> { return this.api.get<ArenaMe>('/v1/arena/me'); }
  async arenaSetDefense(local: PlayerSave, squad: string[]): Promise<void> { await this.synced(local); await this.api.request('PUT', '/v1/arena/defense', { squad }); }
  arenaOpponents(): Promise<{ opponents: ArenaOpponent[]; refreshAvailable: boolean }> { return this.api.get('/v1/arena/opponents'); }
  arenaRefresh(): Promise<{ opponents: ArenaOpponent[]; refreshAvailable: boolean }> { return this.api.post('/v1/arena/refresh', undefined, { idempotent: false }); }
  async arenaStart(local: PlayerSave, squad: string[], opponent: string): Promise<ArenaStart> { await this.synced(local); return this.api.post<ArenaStart>('/v1/arena/start', { squad, opponent }, { idempotent: false }); }
  /** Only the seed is sent: the server replays the locked fight and decides. */
  arenaFinish(seed: number): Promise<ArenaFinish> { return this.api.post<ArenaFinish>('/v1/arena/finish', { seed }, { idempotent: false }); }
  arenaBoard(): Promise<ArenaBoard> { return this.api.get<ArenaBoard>('/v1/arena/leaderboard'); }

  // ---- Play purchases. The server grants into its own ledger at its current nonce, so our pending transactions go first, then we adopt its state.
  async verifyPurchase(local: PlayerSave, sku: string, purchaseToken: string): Promise<{ receipt: VerifiedReceipt; save: PlayerSave; txn: EconomyTxn | null; duplicate: boolean }> {
    await this.synced(local);
    try {
      const r = await this.api.post<VerifiedReceipt & { save: PlayerSave; txn: EconomyTxn; acknowledged: boolean }>('/v1/purchases/verify', { sku, purchaseToken }, { idempotent: false });
      const { save, txn, acknowledged: _a, ...rest } = r as VerifiedReceipt & { save: PlayerSave; txn: EconomyTxn; acknowledged: boolean; test?: boolean; nonce?: number; serverTime?: number };
      const receipt: VerifiedReceipt = { sku: rest.sku, receiptId: rest.receiptId, provider: rest.provider, verifiedBy: rest.verifiedBy, at: rest.at };
      await this.setOutbox([]);
      return { receipt, save: this.fromCloud(save, local.accountId), txn, duplicate: false };
    } catch (e) {
      const body = (e as ApiError).body as { error?: string; receipt?: VerifiedReceipt; save?: PlayerSave } | undefined;
      if (e instanceof ApiError && body?.error === 'already_granted' && body.receipt && body.save) { await this.setOutbox([]); return { receipt: body.receipt, save: this.fromCloud(body.save, local.accountId), txn: null, duplicate: true }; }
      throw e;
    }
  }

  /** The active and upcoming events by SERVER time. The client never decides what is open from its own clock. */
  events(): Promise<EventsView> { return this.api.get<EventsView>('/v1/events'); }

  // ---- Boss Rush. The server locks the squad from its own ledger state, so our transactions go first; it replays every run itself.
  bossRush(): Promise<BossRushView> { return this.api.get<BossRushView>('/v1/bossrush'); }
  async bossRushStart(local: PlayerSave, squad: string[]): Promise<BossRushStart> { await this.synced(local); return this.api.post<BossRushStart>('/v1/bossrush/start', { squad }, { idempotent: false }); }
  /** Only the seed is sent: the server replays the locked run and answers with the stages and score it computed. */
  bossRushFinish(seed: number): Promise<BossRushFinish> { return this.api.post<BossRushFinish>('/v1/bossrush/finish', { seed }, { idempotent: false }); }
}
