import { describe, expect, it, vi } from 'vitest';
import { LocalSaveService, RemoteSaveService, SaveError, createAutosaver, createEmptySave, lastWriteWins, migrate } from '../src/services/save';
import { MemoryStore } from '../src/services/storage';
import { makeSave } from './services-fixtures';

const mk = () => {
  const store = new MemoryStore();
  const clock = { t: 10_000 };
  const svc = new LocalSaveService({ store, now: () => clock.t, backupMinIntervalMs: 0 });
  return { store, clock, svc };
};

describe('save', () => {
  it('round-trips and returns null when absent', async () => {
    const { svc } = mk();
    expect(await svc.load('a')).toBeNull();
    const s = makeSave('a');
    s.currencies.gold = 777;
    await svc.save('a', s);
    expect((await svc.load('a'))?.currencies.gold).toBe(777);
  });

  it('migrates v0 saves and fills defaults', () => {
    const m = migrate({ accountId: 'old', gold: 55, diamonds: 7, displayName: 'Old' });
    expect(m.version).toBe(1);
    expect(m.currencies).toEqual({ gold: 55, diamonds: 7 });
    expect(m.purchases).toEqual([]);
    expect(m.progress.chapterUnlocked).toBe(1);
    expect(() => migrate({ accountId: 'x', version: 99 })).toThrow(SaveError);
    expect(() => migrate('nope')).toThrow(SaveError);
    expect(createEmptySave('z', 'Z').version).toBe(1);
  });

  it('keeps 3 rolling backups, newest first', async () => {
    const { svc, clock } = mk();
    for (let i = 1; i <= 6; i++) {
      clock.t += 1000;
      await svc.save('a', makeSave('a', { currencies: { gold: i, diamonds: 0 } }));
    }
    const list = await svc.listBackups('a');
    expect(list.map((b) => b.slot)).toEqual([1, 2, 3]);
    expect((await svc.restoreBackup('a', 3)).currencies.gold).toBe(3); // restoring is itself a save (rotates)
    expect((await svc.load('a'))?.currencies.gold).toBe(3);
  });

  it('falls back to latest backup on corruption', async () => {
    const { svc, store, clock } = mk();
    await svc.save('a', makeSave('a', { currencies: { gold: 1, diamonds: 0 } }));
    clock.t += 1000;
    await svc.save('a', makeSave('a', { currencies: { gold: 2, diamonds: 0 } }));
    await store.set('save:a', '{"garbage');
    const r = await svc.loadDetailed('a');
    expect(r.source).toBe('backup');
    expect(r.save?.currencies.gold).toBe(1);
    // tampered payload (checksum mismatch) is also detected
    clock.t += 1000;
    await svc.save('a', makeSave('a', { currencies: { gold: 3, diamonds: 0 } }));
    const env = JSON.parse((await store.get('save:a'))!);
    env.payload = env.payload.replace('"gold":3', '"gold":999999');
    await store.set('save:a', JSON.stringify(env));
    expect((await svc.load('a'))?.currencies.gold).not.toBe(999999);
  });

  it('recovers an interrupted write from the temp key', async () => {
    const { svc, store } = mk();
    await svc.save('a', makeSave('a', { currencies: { gold: 1, diamonds: 0 } }));
    const good = await store.get('save:a');
    await svc.save('a', makeSave('a', { currencies: { gold: 2, diamonds: 0 } }));
    const newer = await store.get('save:a');
    await store.set('save:a', good!.slice(0, 20)); // torn main
    await store.set('save:a:tmp', newer!);
    expect((await svc.load('a'))?.currencies.gold).toBe(2);
  });

  it('exports/imports with checksum and rejects tampering', async () => {
    const { svc } = mk();
    await svc.save('a', makeSave('a', { currencies: { gold: 42, diamonds: 1 } }));
    const json = await svc.exportSave('a');
    const imported = await svc.importSave('b', json);
    expect(imported.accountId).toBe('b');
    expect((await svc.load('b'))?.currencies.gold).toBe(42);
    const bad = JSON.parse(json);
    bad.save = bad.save.replace('"gold":42', '"gold":4200000');
    await expect(svc.importSave('b', JSON.stringify(bad))).rejects.toThrow(SaveError);
    await expect(svc.importSave('b', 'not json')).rejects.toThrow(SaveError);
  });

  it('autosaver debounces and flushes', async () => {
    vi.useFakeTimers();
    try {
      const { svc } = mk();
      const spy = vi.spyOn(svc, 'save');
      let state = makeSave('a');
      const auto = createAutosaver(svc, () => state, { debounceMs: 500 });
      auto.schedule(); auto.schedule(); state = { ...state, displayName: 'Latest' }; auto.schedule();
      await vi.advanceTimersByTimeAsync(600);
      expect(spy).toHaveBeenCalledTimes(1);
      auto.schedule();
      await auto.flush();
      expect(spy).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('remote stub throws NotImplemented; lastWriteWins picks newer', async () => {
    expect(() => new RemoteSaveService().load('a')).toThrow(/NotImplemented/);
    const a = makeSave('a', { lastSeen: 1 }), b = makeSave('a', { lastSeen: 2 });
    expect(lastWriteWins.resolve(a, b)).toBe(b);
    expect(lastWriteWins.resolve(a, b, () => a)).toBe(a);
  });
});
