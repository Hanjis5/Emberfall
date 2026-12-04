import { describe, expect, it } from 'vitest';
import type { EconomyTxn } from '../src/core/economy';
import { HISTORY_CAP, HISTORY_SEGMENT, TxnHistory } from '../src/services/history';
import { MemoryStore } from '../src/services/storage';

const tx = (nonce: number): EconomyTxn => ({ id: `a:${nonce}`, kind: 'shop_visit', at: nonce, nonce, seed: nonce, input: {}, deltas: { gold: 0, diamonds: 0 }, result: {} });
const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => tx(from + i));

describe('TxnHistory (the complete log a new cloud account is replayed from)', () => {
  it('records every txn from the first, across segments, and reads them back in order', async () => {
    const h = new TxnHistory(new MemoryStore(), 'a'); await h.begin(1234);
    await h.append(many(0, HISTORY_SEGMENT + 50));
    const d = await h.read();
    expect(d!.createdAt).toBe(1234); expect(d!.txns).toHaveLength(HISTORY_SEGMENT + 50);
    expect(d!.txns.every((t, i) => t.nonce === i)).toBe(true);
  });
  it('ignores repeats and out-of-order batches, and keeps appending later', async () => {
    const h = new TxnHistory(new MemoryStore(), 'a'); await h.begin(1);
    await h.append([tx(1), tx(0)]); await h.append([tx(0), tx(1), tx(2)]);
    expect((await h.read())!.txns.map((t) => t.nonce)).toEqual([0, 1, 2]);
  });
  it('serialises concurrent appends', async () => {
    const h = new TxnHistory(new MemoryStore(), 'a'); await h.begin(1);
    await Promise.all(many(0, 30).map((t) => h.append([t])));
    expect((await h.read())!.txns).toHaveLength(30);
  });
  it('a missing txn makes the history incomplete: never sent', async () => {
    const h = new TxnHistory(new MemoryStore(), 'a'); await h.begin(1);
    await h.append([tx(0), tx(1)]); await h.append([tx(3)]);                      // 2 never arrived
    expect(await h.read()).toBeNull();
  });
  it('an account that never had a log (an older build, or an adopted cloud save) has none', async () => {
    const h = new TxnHistory(new MemoryStore(), 'a');
    await h.append(many(0, 5));
    expect(await h.read()).toBeNull();
  });
  it('outgrowing the cap makes it incomplete', async () => {
    const store = new MemoryStore(); const h = new TxnHistory(store, 'a'); await h.begin(1);
    await store.set('history:a:meta', JSON.stringify({ v: 1, createdAt: 1, next: HISTORY_CAP, broken: false, truncated: false }));
    await h.append([tx(HISTORY_CAP)]);
    expect(await h.read()).toBeNull();
  });
  it('begin() starts over, and accounts do not share logs', async () => {
    const store = new MemoryStore(); const a = new TxnHistory(store, 'a'), b = new TxnHistory(store, 'b');
    await a.begin(1); await a.append(many(0, 3)); await b.begin(2); await b.append(many(0, 1));
    expect((await a.read())!.txns).toHaveLength(3); expect((await b.read())!.txns).toHaveLength(1);
    await a.begin(9);
    expect((await a.read())!.txns).toHaveLength(0);
  });
});
