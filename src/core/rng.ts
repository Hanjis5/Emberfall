// Seeded, reproducible randomness. A server can replay any result from (seed, inputs).
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hashSeed(...parts: (string | number)[]): number {
  let h = 2166136261;
  for (const c of parts.join('|')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** Seed for one economy transaction: stable for (account, kind, nonce); nonce increments per transaction and is stored in the save. */
export const txnSeed = (accountId: string, kind: string, nonce: number): number => hashSeed(accountId, kind, nonce);
