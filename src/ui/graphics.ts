// Graphics quality (High / Medium / Low). Default is Medium on weaker phones, High otherwise.
export type Gfx = 'high' | 'medium' | 'low';
const KEY = 'emberfall:gfx';

function weakDevice(): boolean {
  const n = navigator as Navigator & { deviceMemory?: number };
  return (n.hardwareConcurrency ?? 8) <= 6 || (n.deviceMemory ?? 8) <= 4;
}

export function getGraphics(): Gfx {
  try { const v = localStorage.getItem(KEY); if (v === 'high' || v === 'medium' || v === 'low') return v; } catch { /* ignore */ }
  return weakDevice() ? 'medium' : 'high';
}
export function setGraphics(g: Gfx): void { try { localStorage.setItem(KEY, g); } catch { /* ignore */ } }

/** Particle multiplier, rim-glow baking and screen flashes per level. */
export const GFX = {
  high: { particles: 1, rim: true, flash: true, maxFx: 10 },
  medium: { particles: 0.5, rim: true, flash: false, maxFx: 6 },
  low: { particles: 0.25, rim: false, flash: false, maxFx: 4 },
} as const;
