// Full-body battle sprites (transparent WebP in public/art) and per-chapter arena backgrounds.
// Units without a sprite yet fall back to a feathered procedural portrait (no frame).
const BASE: string = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

export const spriteUrl = (side: 'player' | 'enemy', id: string): string => `${BASE}art/${side === 'player' ? 'heroes' : 'enemies'}/${id}.webp`;
/** Pre-cropped 5:7 card art: sm = 128x180 (grids), lg = 256x358 (detail, summon). Painted from the battle sprites. */
export const thumbUrl = (side: 'player' | 'enemy', id: string, size: 'sm' | 'lg' = 'sm'): string => `${BASE}art/thumbs/${size}/${side === 'player' ? 'heroes' : 'enemies'}/${id}.webp`;
export const arenaUrl = (chapter: number): string => `${BASE}art/bg/ch${chapter}.jpg`;

// Height multiplier so small creatures do not stand as tall as people (sprites are cropped to their bounding box).
export const SPRITE_SCALE: Record<string, number> = {
  soot_hound: 0.62, dimmer_wisp: 0.86, hedge_mender: 0.8, lampless_brigand: 0.94, ash_crow: 0.96, tollgate_bogle: 0.92,
  do_abbot_percival_whiskerby: 0.92, thorn_sprout: 0.84, pip_hollowbell: 0.86, clockwork_cherub: 0.86, tidepool_mimic: 0.9, cinderbeak_the_greedy: 0.92, moss_brute: 1.06, old_kelpjaw: 1.08, ashen_titan: 1.1, hc_seneschal_ormund_nil: 0.92,
};
export const BOSS_SCALE = 1.3;

export interface ArmLayer { file: string; ox: number; oy: number; windup: number; strike: number }

/** Seam-verified selective pseudo-layer melee heroes (body.webp + rotatable arm layer(s)). Other heroes stay flat. */
export const LAYERED_HEROES: Record<string, ArmLayer[]> = {
  ct_vesper_kilnblade: [{ file: 'arm', ox: 41.54, oy: 22.33, windup: 38, strike: -48 }],
  do_dame_ysolde_kettle: [{ file: 'arm', ox: 46.67, oy: 28.0, windup: 36, strike: -48 }],
  do_sister_pell: [{ file: 'arm', ox: 30.92, oy: 35.33, windup: -30, strike: 42 }],
  hc_chamberlain_brass: [{ file: 'arm', ox: 77.81, oy: 41.67, windup: -40, strike: 24 }],
  hc_sabine_nightfall: [
    { file: 'arm_l', ox: 37.76, oy: 25.67, windup: -26, strike: 42 },
    { file: 'arm_r', ox: 63.87, oy: 34.33, windup: 30, strike: -38 },
  ],
  wr_rhea_skyfang: [{ file: 'arm', ox: 63.13, oy: 36.67, windup: -32, strike: 38 }],
};
export const layerUrl = (id: string, file: string): string => `${BASE}art/heroes/layers/${id}/${file}.webp`;

/** Mounts a sprite <img> in `host`; on 404 swaps in `fallbackSvg` (feathered portrait). */
export function mountSprite(host: HTMLElement, url: string, fallbackSvg: string, cls: string): void {
  const img = new Image();
  img.className = cls; img.alt = ''; img.draggable = false; img.decoding = 'async';
  img.addEventListener('error', () => { host.innerHTML = `<div class="${cls} efb-u__fallback">${fallbackSvg}</div>`; }, { once: true });
  img.src = url;
  host.replaceChildren(img);
}
