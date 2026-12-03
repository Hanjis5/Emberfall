/**
 * Save service: versioned, checksummed, atomic local saves with rolling backups.
 * Local-only caveat: a determined user can edit storage (and recompute checksums); the checksum
 * detects accidental corruption and casual edits, not tampering. Server-side validation is the real fix.
 */
import type { MailState, PlayerSave } from '../core/types';
import { systemClock } from '../core/clock';
import { CONFIG } from '../core/config';
import { getDefaultStore, type KeyValueStore } from './storage';

export const CURRENT_SAVE_VERSION: number = CONFIG.saveVersion;
export const BACKUP_SLOTS = 3;
export const LEDGER_CAP = 50;
export const EXPORT_FORMAT = 'emberfall-save';

export class SaveError extends Error {
  constructor(public readonly code: 'corrupt' | 'invalid' | 'not_found' | 'not_implemented', message: string) {
    super(message);
    this.name = 'SaveError';
  }
}
export class NotImplemented extends Error {
  constructor(what: string) { super(`NotImplemented: ${what}`); this.name = 'NotImplemented'; }
}

export interface BackupInfo { slot: number; savedAt: number; }
export interface LoadResult { save: PlayerSave | null; source: 'main' | 'backup' | 'none'; backupSlot?: number; }

export interface SaveService {
  load(accountId: string): Promise<PlayerSave | null>;
  save(accountId: string, save: PlayerSave): Promise<void>;
  delete(accountId: string): Promise<void>;
  exportSave(accountId: string): Promise<string>;
  /** Validates checksum + migrates; stores under accountId (overriding save.accountId) and returns it. */
  importSave(accountId: string, json: string): Promise<PlayerSave>;
  listBackups(accountId: string): Promise<BackupInfo[]>;
  restoreBackup(accountId: string, slot: number): Promise<PlayerSave>;
}

// ---- defaults & migration ------------------------------------------------
export function createEmptySave(accountId: string, displayName: string, now: number = systemClock.now()): PlayerSave {
  return {
    version: CURRENT_SAVE_VERSION, accountId, displayName, createdAt: now, lastSeen: now,
    currencies: { gold: 2000, diamonds: 300 }, // arch:allow-currency-init
    energy: { value: 100, updatedAt: now },
    heroes: [], gear: [], squad: [],
    progress: { clearedStages: {}, chapterUnlocked: 1 },
    quests: { completed: [], claimed: [], counters: {}, dailyResetAt: 0 },
    summon: { pityRare: 0, pityUltra: 0, totalSummons: 0 },
    purchases: [], flags: { isAdmin: false, tutorialDone: false }, rngNonce: 0, identities: [], ledger: [],
  };
}

type Raw = Record<string, unknown>;
/** Each step upgrades version N -> N+1. Add new steps at the end and bump CURRENT_SAVE_VERSION. */
const MIGRATIONS: Record<number, (r: Raw) => Raw> = {
  // v0 (pre-release prototypes): flat `gold`/`diamonds`, no flags/purchases/summon.
  0: (r) => {
    const out: Raw = { ...r, version: 1 };
    if (!out.currencies) out.currencies = { gold: Number(r.gold ?? 0), diamonds: Number(r.diamonds ?? 0) }; // arch:allow-currency-init (v0 migration shape)
    delete out.gold; delete out.diamonds;
    return out;
  },
  // v1 -> v2: economy determinism + account identity. Nothing existing is touched; new fields get defaults.
  1: (r) => ({ ...r, version: 2, rngNonce: typeof r.rngNonce === 'number' ? r.rngNonce : 0,
    identities: Array.isArray(r.identities) ? r.identities : [], ledger: Array.isArray(r.ledger) ? r.ledger : [] }),
};

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

function cleanMail(raw: unknown): PlayerSave['mail'] {
  if (!isObj(raw)) return undefined;
  const inbox = (Array.isArray(raw.inbox) ? raw.inbox : []).filter((m): m is Record<string, unknown> => isObj(m) && typeof m.id === 'string' && typeof m.title === 'string') as unknown as MailState['inbox'];
  const done: Record<string, number> = {};
  if (isObj(raw.done)) for (const [k, v] of Object.entries(raw.done)) if (typeof v === 'number') done[k] = v;
  const promoUsed = (Array.isArray(raw.promoUsed) ? raw.promoUsed : []).filter((x): x is string => typeof x === 'string');
  return { inbox, done, promoUsed };
}

export function migrate(raw: unknown): PlayerSave {
  if (!isObj(raw)) throw new SaveError('invalid', 'Save is not an object.');
  let cur: Raw = { ...raw };
  let v = typeof cur.version === 'number' ? cur.version : 0;
  if (v > CURRENT_SAVE_VERSION) throw new SaveError('invalid', `Save version ${v} is newer than this game (${CURRENT_SAVE_VERSION}).`);
  while (v < CURRENT_SAVE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new SaveError('invalid', `No migration from version ${v}.`);
    cur = step(cur);
    v = cur.version as number;
  }
  return normalise(cur);
}

/** Fill any missing/ill-typed fields with defaults so the rest of the game can trust the shape. */
function normalise(r: Raw): PlayerSave {
  const accountId = typeof r.accountId === 'string' && r.accountId ? r.accountId : '';
  if (!accountId) throw new SaveError('invalid', 'Save has no accountId.');
  const d = createEmptySave(accountId, typeof r.displayName === 'string' ? r.displayName : 'Lantern-Bearer',
    typeof r.createdAt === 'number' ? r.createdAt : systemClock.now());
  const o = (k: keyof PlayerSave, def: unknown) => (isObj(r[k]) ? { ...(def as object), ...(r[k] as object) } : def);
  const arr = (k: keyof PlayerSave) => (Array.isArray(r[k]) ? (r[k] as unknown[]) : []);
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
  const q = isObj(r.quests) ? r.quests : {};
  return {
    ...d,
    version: CURRENT_SAVE_VERSION,
    lastSeen: num(r.lastSeen, d.lastSeen),
    currencies: o('currencies', d.currencies) as PlayerSave['currencies'],
    energy: o('energy', d.energy) as PlayerSave['energy'],
    heroes: arr('heroes') as PlayerSave['heroes'],
    gear: arr('gear') as PlayerSave['gear'],
    squad: arr('squad') as PlayerSave['squad'],
    progress: o('progress', d.progress) as PlayerSave['progress'],
    quests: {
      completed: Array.isArray(q.completed) ? (q.completed as string[]) : [],
      claimed: Array.isArray(q.claimed) ? (q.claimed as string[]) : [],
      counters: isObj(q.counters) ? (q.counters as Record<string, number>) : {},
      dailyResetAt: num(q.dailyResetAt, 0),
    },
    summon: o('summon', d.summon) as PlayerSave['summon'],
    purchases: arr('purchases') as PlayerSave['purchases'],
    mail: cleanMail(r.mail),
    flags: o('flags', d.flags) as PlayerSave['flags'],
    rngNonce: Math.max(0, Math.floor(num(r.rngNonce, 0))),
    identities: arr('identities') as PlayerSave['identities'],
    ledger: (arr('ledger') as PlayerSave['ledger']).slice(-LEDGER_CAP),
  };
}

// ---- checksum ---------------------------------------------------------------
export async function checksum(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface Envelope { savedAt: number; checksum: string; payload: string; }

async function seal(save: PlayerSave, now: number): Promise<string> {
  const payload = JSON.stringify(save);
  const env: Envelope = { savedAt: now, checksum: await checksum(payload), payload };
  return JSON.stringify(env);
}
async function unseal(text: string | null): Promise<{ save: PlayerSave; savedAt: number } | null> {
  if (!text) return null;
  try {
    const env = JSON.parse(text) as Envelope;
    if (typeof env.payload !== 'string' || (await checksum(env.payload)) !== env.checksum) return null;
    return { save: migrate(JSON.parse(env.payload)), savedAt: env.savedAt };
  } catch { return null; }
}

// ---- export / import envelope (shared by Local and Remote services) ---------
export async function buildExport(save: PlayerSave, now: number): Promise<string> {
  const body = JSON.stringify(save);
  return JSON.stringify({ format: EXPORT_FORMAT, version: save.version, exportedAt: now, checksum: await checksum(body), save: body });
}
/** Validates format + checksum and migrates; throws SaveError. */
export async function readExport(json: string): Promise<PlayerSave> {
  let env: { format?: string; checksum?: string; save?: unknown };
  try { env = JSON.parse(json); } catch { throw new SaveError('invalid', 'Not valid JSON.'); }
  if (!isObj(env) || env.format !== EXPORT_FORMAT || typeof env.save !== 'string')
    throw new SaveError('invalid', 'Not an Emberfall save export.');
  if ((await checksum(env.save)) !== env.checksum) throw new SaveError('corrupt', 'Checksum mismatch; file was modified or damaged.');
  try { return migrate(JSON.parse(env.save)); } catch (e) {
    throw e instanceof SaveError ? e : new SaveError('invalid', 'Save data is malformed.');
  }
}

// ---- local implementation ------------------------------------------------
export interface LocalSaveOptions {
  store?: KeyValueStore;
  now?: () => number;
  /** Preferred: injected game clock (used when `now` is not given). */
  clock?: { now(): number };
  /** Minimum gap between backup rotations so autosave doesn't flush all 3 slots in seconds. Default 60s; 0 = every save. */
  backupMinIntervalMs?: number;
}

export class LocalSaveService implements SaveService {
  private readonly store: KeyValueStore;
  private readonly now: () => number;
  private readonly gap: number;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(opts: LocalSaveOptions = {}) {
    this.store = opts.store ?? getDefaultStore();
    this.now = opts.now ?? (() => (opts.clock ?? systemClock).now());
    this.gap = opts.backupMinIntervalMs ?? 60_000;
  }
  private k = (id: string) => `save:${id}`;
  private tmp = (id: string) => `save:${id}:tmp`;
  private bak = (id: string, n: number) => `save:${id}:bak${n}`;

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => undefined);
    return p;
  }

  load(accountId: string): Promise<PlayerSave | null> {
    return this.loadDetailed(accountId).then((r) => r.save);
  }

  /** Like load, but reports whether we had to fall back to a backup (so the UI can tell the player). */
  loadDetailed(accountId: string): Promise<LoadResult> {
    return this.run(async () => {
      const main = await unseal(await this.store.get(this.k(accountId)));
      if (main) return { save: main.save, source: 'main' as const };
      // Interrupted write: a valid temp file is newer than a damaged main.
      const tmp = await unseal(await this.store.get(this.tmp(accountId)));
      if (tmp) return { save: tmp.save, source: 'main' as const };
      for (let n = 1; n <= BACKUP_SLOTS; n++) {
        const b = await unseal(await this.store.get(this.bak(accountId, n)));
        if (b) return { save: b.save, source: 'backup' as const, backupSlot: n };
      }
      return { save: null, source: 'none' as const };
    });
  }

  save(accountId: string, save: PlayerSave): Promise<void> {
    return this.run(async () => {
      const t = this.now();
      const sealed = await seal({ ...save, accountId, version: CURRENT_SAVE_VERSION, lastSeen: t }, t);
      await this.store.set(this.tmp(accountId), sealed);              // 1. write temp
      if (!(await unseal(await this.store.get(this.tmp(accountId))))) // 2. verify it reads back
        throw new SaveError('corrupt', 'Write verification failed.');
      const prev = await this.store.get(this.k(accountId));
      const prevOk = await unseal(prev);
      if (prev && prevOk && t - prevOk.savedAt >= this.gap) await this.rotate(accountId, prev);
      await this.store.set(this.k(accountId), sealed);                // 3. swap in
      await this.store.remove(this.tmp(accountId));                   // 4. clean up
    });
  }

  private async rotate(accountId: string, prev: string): Promise<void> {
    for (let n = BACKUP_SLOTS; n > 1; n--) {
      const older = await this.store.get(this.bak(accountId, n - 1));
      if (older) await this.store.set(this.bak(accountId, n), older);
    }
    await this.store.set(this.bak(accountId, 1), prev);
  }

  delete(accountId: string): Promise<void> {
    return this.run(async () => {
      await this.store.remove(this.k(accountId));
      await this.store.remove(this.tmp(accountId));
      for (let n = 1; n <= BACKUP_SLOTS; n++) await this.store.remove(this.bak(accountId, n));
    });
  }

  async exportSave(accountId: string): Promise<string> {
    const save = await this.load(accountId);
    if (!save) throw new SaveError('not_found', 'Nothing to export.');
    return buildExport(save, this.now());
  }

  async importSave(accountId: string, json: string): Promise<PlayerSave> {
    const result = { ...(await readExport(json)), accountId };
    await this.save(accountId, result);
    return result;
  }

  listBackups(accountId: string): Promise<BackupInfo[]> {
    return this.run(async () => {
      const out: BackupInfo[] = [];
      for (let n = 1; n <= BACKUP_SLOTS; n++) {
        const b = await unseal(await this.store.get(this.bak(accountId, n)));
        if (b) out.push({ slot: n, savedAt: b.savedAt });
      }
      return out;
    });
  }

  async restoreBackup(accountId: string, slot: number): Promise<PlayerSave> {
    const b = await this.run(async () => unseal(await this.store.get(this.bak(accountId, slot))));
    if (!b) throw new SaveError('not_found', `Backup ${slot} is missing or corrupt.`);
    await this.save(accountId, b.save);
    return b.save;
  }
}

// ---- autosave -------------------------------------------------------------
export interface Autosaver { schedule(): void; flush(): Promise<void>; cancel(): void; }

/** Debounced autosave. Call schedule() after every state change; call flush() on visibilitychange/pagehide. */
export function createAutosaver(
  svc: SaveService, getState: () => PlayerSave | null,
  opts: { debounceMs?: number; onError?: (e: unknown) => void } = {},
): Autosaver {
  const wait = opts.debounceMs ?? 1500;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const write = async () => {
    timer = null;
    const s = getState();
    if (!s) return;
    try { await svc.save(s.accountId, s); } catch (e) { opts.onError?.(e); }
  };
  return {
    schedule() { if (timer) clearTimeout(timer); timer = setTimeout(() => void write(), wait); },
    async flush() { if (timer) { clearTimeout(timer); await write(); } },
    cancel() { if (timer) clearTimeout(timer); timer = null; },
  };
}

// ---- online future ----------------------------------------------------------
/**
 * SyncStrategy (planned): last-write-wins keyed on `lastSeen`. On login the client fetches the
 * remote save; if remote.lastSeen > local.lastSeen the remote wins, else local is pushed. When both
 * changed since the last common sync point (a genuine conflict) call `onConflict` so the UI can let
 * the player choose. The server must additionally validate economy deltas (never trust client currency).
 */
export interface SyncStrategy {
  resolve(local: PlayerSave, remote: PlayerSave, onConflict?: (l: PlayerSave, r: PlayerSave) => PlayerSave | null): PlayerSave;
}
export const lastWriteWins: SyncStrategy = {
  resolve(local, remote, onConflict) {
    if (local.lastSeen === remote.lastSeen) return local;
    const chosen = onConflict?.(local, remote);
    if (chosen) return chosen;
    return remote.lastSeen > local.lastSeen ? remote : local;
  },
};

/** REST contract + RemoteSaveService live in ./remote/saveService.ts (used only when CONFIG.onlineEnabled). */
