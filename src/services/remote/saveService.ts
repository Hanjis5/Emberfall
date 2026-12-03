/**
 * RemoteSaveService: SaveService backed by the Worker (D1 `saves` row per account). Used only when CONFIG.onlineEnabled.
 *
 * REST contract (Bearer token identifies the account; there is no :accountId in the path):
 *   GET  /v1/save            -> 200 { save, revision, serverTime } | 404
 *   PUT  /v1/save            If-Match: <revision> | '*' (first write)   body { save }
 *                            -> 200 { revision, serverTime } | 409 { save: remote, revision } (revision mismatch)
 *   DELETE /v1/save          -> 204
 *   GET  /v1/save/backups    -> 200 [{slot, savedAt}]      POST /v1/save/backups/:slot/restore -> 200 { save, revision }
 * The server ALSO validates economy deltas via the ledger (never trusts client currency).
 *
 * CONFLICT POLICY (409): resolved with a SyncStrategy (default `lastWriteWins`, keyed on save.lastSeen; a custom
 * `onConflict` hook may pick a merge). If local wins we re-PUT once with the server's revision; if remote wins we
 * adopt it, update the local mirror and notify `onResolved` so the UI can reload state.
 * Local-first: every save() is mirrored to `mirror` (a LocalSaveService) so the game works offline; load() falls back
 * to the mirror when the network is down.
 */
import type { PlayerSave } from '../../core/types';
import { systemClock } from '../../core/clock';
import { SaveError, buildExport, lastWriteWins, readExport, type BackupInfo, type SaveService, type SyncStrategy } from '../save';
import { ApiClient, ApiError } from './api';

export interface RemoteSaveOptions {
  mirror?: SaveService;
  strategy?: SyncStrategy;
  onConflict?: (local: PlayerSave, remote: PlayerSave) => PlayerSave | null;
  onResolved?: (winner: PlayerSave, who: 'local' | 'remote') => void;
  now?: () => number;
}
interface SaveEnvelope { save: PlayerSave; revision: string }

export class RemoteSaveService implements SaveService {
  private revisions = new Map<string, string>();
  constructor(private readonly api: ApiClient, private readonly o: RemoteSaveOptions = {}) {}
  private get strategy() { return this.o.strategy ?? lastWriteWins; }

  async load(accountId: string): Promise<PlayerSave | null> {
    try {
      const r = await this.api.get<SaveEnvelope>('/v1/save');
      this.revisions.set(accountId, r.revision);
      const local = await this.o.mirror?.load(accountId);
      const winner = local ? this.strategy.resolve(local, r.save, this.o.onConflict) : r.save;
      if (winner !== r.save) { this.o.onResolved?.(winner, 'local'); return winner; } // local newer: pushed on next save()
      await this.o.mirror?.save(accountId, r.save);
      return r.save;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return (await this.o.mirror?.load(accountId)) ?? null;
      if (e instanceof ApiError && e.isNetwork) return (await this.o.mirror?.load(accountId)) ?? null;
      throw e;
    }
  }

  async save(accountId: string, save: PlayerSave): Promise<void> {
    // Stamp like LocalSaveService does: lastSeen is the lastWriteWins key.
    const stamped = { ...save, accountId, lastSeen: (this.o.now ?? (() => systemClock.now()))() };
    await this.o.mirror?.save(accountId, stamped);
    await this.push(accountId, stamped, true);
  }

  private async push(accountId: string, save: PlayerSave, allowRetry: boolean): Promise<void> {
    try {
      const r = await this.api.put<{ revision: string }>('/v1/save', { save }, { headers: { 'If-Match': this.revisions.get(accountId) ?? '*' } });
      this.revisions.set(accountId, r.data.revision);
    } catch (e) {
      if (e instanceof ApiError && e.isNetwork) return;           // offline: mirror holds it; next save retries
      if (!(e instanceof ApiError) || (e.status !== 409 && e.status !== 412)) throw e;
      const remote = e.body as SaveEnvelope;
      this.revisions.set(accountId, remote.revision);
      const winner = this.strategy.resolve(save, remote.save, this.o.onConflict);
      if (winner === remote.save) {
        await this.o.mirror?.save(accountId, remote.save);
        this.o.onResolved?.(remote.save, 'remote');
        return;
      }
      this.o.onResolved?.(winner, 'local');
      if (allowRetry) await this.push(accountId, winner, false);
      else throw new SaveError('invalid', 'Save conflict persisted after retry.');
    }
  }

  async delete(accountId: string): Promise<void> {
    await this.api.del('/v1/save');
    this.revisions.delete(accountId);
    await this.o.mirror?.delete(accountId);
  }
  async exportSave(accountId: string): Promise<string> {
    const s = await this.load(accountId);
    if (!s) throw new SaveError('not_found', 'Nothing to export.');
    return buildExport(s, (this.o.now ?? (() => systemClock.now()))());
  }
  async importSave(accountId: string, json: string): Promise<PlayerSave> {
    const s = { ...(await readExport(json)), accountId };
    await this.save(accountId, s);
    return s;
  }
  listBackups(_accountId: string): Promise<BackupInfo[]> { return this.api.get<BackupInfo[]>('/v1/save/backups'); }
  async restoreBackup(accountId: string, slot: number): Promise<PlayerSave> {
    const r = await this.api.post<SaveEnvelope>(`/v1/save/backups/${slot}/restore`, undefined, { idempotent: true });
    this.revisions.set(accountId, r.revision);
    await this.o.mirror?.save(accountId, r.save);
    return r.save;
  }
}
