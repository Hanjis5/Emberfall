// Seeded PRNG + tiny colour helpers shared by the art generators. Pure, no deps.

export interface Rng {
  next(): number;
  range(a: number, b: number): number;
  int(a: number, b: number): number; // inclusive
  chance(p: number): boolean;
  pick<T>(arr: readonly T[]): T;
  sign(): 1 | -1;
}

export function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

export function makeRng(seed: number): Rng {
  let a = (seed >>> 0) ^ 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // warm up so near seeds diverge
  for (let i = 0; i < 4; i++) next();
  const r: Rng = {
    next,
    range: (lo, hi) => lo + next() * (hi - lo),
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p) => next() < p,
    pick: <T,>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)] as T,
    sign: () => (next() < 0.5 ? -1 : 1),
  };
  return r;
}

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const c2 = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
export function rgbToHex(r: number, g: number, b: number): string { return '#' + c2(r) + c2(g) + c2(b); }
export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a); const [r2, g2, b2] = hexToRgb(b);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}
export const shade = (c: string, t: number) => mix(c, '#05030a', t);
export const lighten = (c: string, t: number) => mix(c, '#ffffff', t);
export function saturate(c: string, amt: number): string {
  const [r, g, b] = hexToRgb(c); const l = 0.3 * r + 0.59 * g + 0.11 * b;
  return rgbToHex(l + (r - l) * amt, l + (g - l) * amt, l + (b - l) * amt);
}
export const f = (n: number) => Math.round(n * 10) / 10;

let counter = 0;
/** unique, id-safe prefix for one rendered SVG */
export function uniquePrefix(tag: string): string { counter = (counter + 1) % 1e9; return `${tag}${counter.toString(36)}`; }
