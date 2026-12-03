// Async key-value storage abstraction. Local build uses localStorage; tests/SSR use MemoryStore.
// A future online build can add an IndexedDB / Capacitor Preferences store behind the same interface.

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

export class MemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  async get(key: string): Promise<string | null> { return this.map.get(key) ?? null; }
  async set(key: string, value: string): Promise<void> { this.map.set(key, value); }
  async remove(key: string): Promise<void> { this.map.delete(key); }
  async keys(prefix = ''): Promise<string[]> { return [...this.map.keys()].filter((k) => k.startsWith(prefix)); }
}

export class LocalStorageStore implements KeyValueStore {
  constructor(private readonly namespace = 'emberfall:') {}
  private get ls(): Storage { return globalThis.localStorage; }
  async get(key: string): Promise<string | null> { return this.ls.getItem(this.namespace + key); }
  async set(key: string, value: string): Promise<void> { this.ls.setItem(this.namespace + key, value); }
  async remove(key: string): Promise<void> { this.ls.removeItem(this.namespace + key); }
  async keys(prefix = ''): Promise<string[]> {
    const out: string[] = [];
    for (let i = 0; i < this.ls.length; i++) {
      const k = this.ls.key(i);
      if (k && k.startsWith(this.namespace + prefix)) out.push(k.slice(this.namespace.length));
    }
    return out;
  }
}

let defaultStore: KeyValueStore | null = null;

/** localStorage when available, otherwise a process-wide MemoryStore. */
export function getDefaultStore(): KeyValueStore {
  if (!defaultStore) {
    let ok = false;
    try { ok = typeof globalThis.localStorage !== 'undefined' && !!globalThis.localStorage; } catch { ok = false; }
    defaultStore = ok ? new LocalStorageStore() : new MemoryStore();
  }
  return defaultStore;
}

/** Test helper / DI hook. */
export function setDefaultStore(store: KeyValueStore | null): void { defaultStore = store; }
