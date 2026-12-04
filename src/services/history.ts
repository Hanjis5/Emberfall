/**
 * The complete transaction history of one local account, from its very first txn.
 * The economy keeps only the last 50 txns on the save; this log keeps all of them (the same txns the server ledger replays), so a
 * new cloud account can be built by replaying the whole history from the fixed new-player baseline (engine/genesis.ts).
 * It is written in segments so appending stays cheap. A history that has a gap, or outgrew the cap, is "incomplete" and is never sent.
 */
import type { EconomyTxn } from '../core/economy';
import type { KeyValueStore } from './storage';

export const HISTORY_SEGMENT = 200;
export const HISTORY_CAP = 20_000;
interface Meta { v: 1; createdAt: number; next: number; broken: boolean; truncated: boolean }
export interface TxnHistoryData { createdAt: number; txns: EconomyTxn[] }

export class TxnHistory {
  constructor(private readonly store: KeyValueStore, private readonly accountId: string) {}
  private metaKey = () => `history:${this.accountId}:meta`;
  private segKey = (i: number) => `history:${this.accountId}:seg:${i}`;
  private async meta(): Promise<Meta | null> {
    try { const raw = await this.store.get(this.metaKey()); return raw ? JSON.parse(raw) as Meta : null; } catch { return null; }
  }
  /** Starts the log for a brand-new account. Call once, right after the genesis save is created. */
  async begin(createdAt: number): Promise<void> {
    for (const k of await this.store.keys(`history:${this.accountId}:`)) await this.store.remove(k);
    await this.store.set(this.metaKey(), JSON.stringify({ v: 1, createdAt, next: 0, broken: false, truncated: false } satisfies Meta));
  }
  /** Adds committed txns in nonce order. Accounts that never had a log (older builds, adopted cloud saves) are left alone. */
  append(txns: EconomyTxn[]): Promise<void> {
    this.queue = this.queue.then(() => this.doAppend(txns), () => this.doAppend(txns));
    return this.queue;
  }
  private queue: Promise<void> = Promise.resolve();
  private async doAppend(txns: EconomyTxn[]): Promise<void> {
    const m = await this.meta();
    if (!m || m.broken || m.truncated || !txns.length) return;
    for (const t of [...txns].sort((a, b) => a.nonce - b.nonce)) {
      if (t.nonce < m.next) continue;                                  // already recorded
      if (t.nonce > m.next) { m.broken = true; break; }                // a missing txn: the history can never be replayed
      if (m.next >= HISTORY_CAP) { m.truncated = true; break; }
      const seg = Math.floor(m.next / HISTORY_SEGMENT), cur = JSON.parse((await this.store.get(this.segKey(seg))) ?? '[]') as EconomyTxn[];
      cur.push(t); await this.store.set(this.segKey(seg), JSON.stringify(cur));
      m.next++;
    }
    await this.store.set(this.metaKey(), JSON.stringify(m));
  }
  /** The full history, or null when there is none or it is incomplete. */
  async read(): Promise<TxnHistoryData | null> {
    const m = await this.meta();
    if (!m || m.broken || m.truncated) return null;
    const txns: EconomyTxn[] = [];
    for (let i = 0; i * HISTORY_SEGMENT < m.next; i++) txns.push(...JSON.parse((await this.store.get(this.segKey(i))) ?? '[]') as EconomyTxn[]);
    if (txns.length !== m.next || txns.some((t, i) => t.nonce !== i)) return null;
    return { createdAt: m.createdAt, txns };
  }
}
