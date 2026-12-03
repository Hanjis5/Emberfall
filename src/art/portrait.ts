// Procedural hero / enemy portraits ("Ember & Ink"). Pure: (HeroArt, opts) -> SVG string.
// viewBox is 200x240. Everything is derived from art.seed (+ palette/silhouette/eyes/motif/weapon).
import type { HeroArt, Rarity } from '../core/types';
import { makeRng, hashStr, mix, shade, lighten, saturate, f, uniquePrefix, type Rng } from './rng';

export interface PortraitOpts { size?: number; rarity?: Rarity }

const INK = '#0b0710';
const GOLD = '#f2c14e';
const RARITY_N: Record<Rarity, number> = { common: 0, uncommon: 1, rare: 2, ultra_rare: 3 };
const SKINS = ['#f3d2b3', '#e0ac82', '#c08560', '#8a5a40', '#5b3a2c', '#d7e0e4', '#a9c4a0', '#9aa6d6', '#caa0c8'];
const ENEMY_SKINS = ['#8fa58a', '#a58f9a', '#b9b4a0', '#6f8a8f', '#9c6f62', '#7d7aa0', '#c9c2b0'];

interface Ctx {
  p: string; r: Rng; art: HeroArt; c0: string; c1: string; c2: string; defs: string[];
  skin: string; hair: string; metal: string; w: number; rx: number; ry: number; hy: number;
  chin: number; enemy: boolean; rar: number; eyeY: number; ex: number; side: 1 | -1;
}
const ol = (w = 3) => `stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const ref = (c: Ctx, id: string) => `url(#${c.p}${id})`;
function lg(c: Ctx, id: string, stops: [number, string, number?][], x2 = 0, y2 = 1, x1 = 0, y1 = 0) {
  c.defs.push(`<linearGradient id="${c.p}${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops.map(([o, col, a]) => `<stop offset="${o}" stop-color="${col}"${a !== undefined ? ` stop-opacity="${a}"` : ''}/>`).join('')}</linearGradient>`);
}
function rg(c: Ctx, id: string, stops: [number, string, number?][], cx = 0.5, cy = 0.5, r = 0.5) {
  c.defs.push(`<radialGradient id="${c.p}${id}" cx="${cx}" cy="${cy}" r="${r}">${stops.map(([o, col, a]) => `<stop offset="${o}" stop-color="${col}"${a !== undefined ? ` stop-opacity="${a}"` : ''}/>`).join('')}</radialGradient>`);
}

/* ---------------------------------------------------------------- motifs */
type MotifKind = 'moth' | 'rune' | 'ember' | 'bubble' | 'leaf' | 'star' | 'feather';
const KINDS: MotifKind[] = ['moth', 'rune', 'ember', 'bubble', 'leaf', 'star', 'feather'];
function motifKinds(motif: string): [MotifKind, MotifKind] {
  const m = motif.toLowerCase(); const h = hashStr(motif);
  const rules: [RegExp, MotifKind][] = [
    [/moth|wing|butterfl|bat\b/, 'moth'], [/rune|sigil|glyph|script|ward|seal/, 'rune'],
    [/ember|flame|fire|cinder|ash|spark|coal|forge|burn/, 'ember'], [/bubble|tide|wave|water|sea|pearl|foam|rain|drown|coral/, 'bubble'],
    [/leaf|vine|root|thorn|petal|moss|bloom|forest|seed|fern/, 'leaf'], [/star|moon|dawn|sun|light|halo|constell|gleam/, 'star'],
    [/feather|wind|gale|bird|crow|raven|storm/, 'feather'],
  ];
  const hit = rules.find(([re]) => re.test(m));
  const first = hit ? hit[1] : (KINDS[h % KINDS.length] as MotifKind);
  const second = KINDS[(h >>> 5) % KINDS.length] as MotifKind;
  return [first, second];
}
function particle(kind: MotifKind, r: Rng, x: number, y: number, s: number, col: string, ink: boolean): string {
  const rot = f(r.range(-60, 60)); const o = f(r.range(0.55, 0.95));
  const t = `transform="translate(${f(x)} ${f(y)}) rotate(${rot}) scale(${f(s)})" opacity="${o}"`;
  switch (kind) {
    case 'moth': {
      const w = lighten(col, 0.25);
      return `<g ${t} class="ef-flutter"><path d="M0 0C-6-9-16-8-14 0C-13 5-6 6 0 2Z M0 0C6-9 16-8 14 0C13 5 6 6 0 2Z" fill="${w}" ${ink ? ol(1.4) : ''}/><path d="M-1 4C-8 9-12 8-10 4M1 4C8 9 12 8 10 4" fill="${mix(col, '#fff', 0.7)}" opacity=".7"/><rect x="-1" y="-3" width="2" height="9" rx="1" fill="${INK}"/></g>`;
    }
    case 'rune': {
      const segs = Array.from({ length: r.int(3, 4) }, () => `M${f(r.range(-5, 5))} ${f(r.range(-6, 6))}L${f(r.range(-5, 5))} ${f(r.range(-6, 6))}`).join('');
      return `<g ${t}><circle r="8" fill="${INK}" fill-opacity=".35" stroke="${col}" stroke-width="1.2" stroke-dasharray="3 2"/><path d="${segs}M0 -7V7" stroke="${lighten(col, 0.4)}" stroke-width="1.6" stroke-linecap="round" fill="none"/></g>`;
    }
    case 'ember':
      return `<g ${t} class="ef-rise"><path d="M0-7C4-2 5 2 0 6C-5 2-3-2 0-7Z" fill="${mix(col, '#ff7a1a', 0.5)}"/><path d="M0-3C2 0 2 2 0 4C-2 2-1 0 0-3Z" fill="#fff1b8"/></g>`;
    case 'bubble':
      return `<g ${t}><circle r="6" fill="${col}" fill-opacity=".18" stroke="${lighten(col, 0.5)}" stroke-width="1.2"/><path d="M-3-2A4 4 0 0 1 0-4" stroke="#fff" stroke-width="1.4" fill="none" stroke-linecap="round"/></g>`;
    case 'leaf':
      return `<g ${t}><path d="M0-8C9-4 9 5 0 9C-9 5-9-4 0-8Z" fill="${mix(col, '#58c46a', 0.45)}" ${ink ? ol(1.3) : ''}/><path d="M0-7V9" stroke="${INK}" stroke-opacity=".5" stroke-width="1"/></g>`;
    case 'star':
      return `<g ${t} class="ef-twinkle"><path d="M0-9C1-3 3-1 9 0C3 1 1 3 0 9C-1 3-3 1-9 0C-3-1-1-3 0-9Z" fill="${lighten(col, 0.55)}"/><circle r="1.6" fill="#fff"/></g>`;
    default:
      return `<g ${t}><path d="M0-10C7-6 8 4 0 11C-1 4-1-4 0-10Z" fill="${lighten(col, 0.3)}" ${ink ? ol(1.2) : ''}/><path d="M0-10V11M0-2L5-5M0 3L5 0M0-2L-4-4" stroke="${INK}" stroke-opacity=".45" stroke-width=".9" fill="none"/></g>`;
  }
}
function particles(c: Ctx, n: number, front: boolean): string {
  const [k1, k2] = motifKinds(c.art.motif);
  let out = '';
  for (let i = 0; i < n; i++) {
    const kind = c.r.chance(0.7) ? k1 : k2;
    // keep clear of the face: sample the periphery
    let x = c.r.range(8, 192); let y = c.r.range(10, 215);
    if (Math.abs(x - 100) < 52 && y > 40 && y < 175) x = x < 100 ? x - 52 : x + 52;
    x = Math.max(8, Math.min(192, x));
    out += particle(kind, c.r, x, y, front ? c.r.range(0.9, 1.5) : c.r.range(0.6, 1.1), c.c2, !front);
  }
  return out;
}

/* ---------------------------------------------------------------- backdrop */
function backdrop(c: Ctx): string {
  const { c0, c1, c2, r, enemy } = c;
  const top = enemy ? mix(shade(c0, 0.45), '#3a0c14', 0.45) : mix(c0, '#0a1424', 0.45);
  const bot = enemy ? '#0a0307' : mix(c1, '#05030a', 0.78);
  const aura = enemy ? mix(c2, '#ff3b30', 0.4) : c2;
  lg(c, 'bg', [[0, lighten(top, 0.08)], [0.55, top], [1, bot]]);
  rg(c, 'aura', [[0, lighten(aura, 0.45), 0.95], [0.25, aura, 0.65], [1, aura, 0]], 0.5, 0.42, 0.55);
  rg(c, 'vig', [[0.55, '#000', 0], [1, '#000', 0.65]], 0.5, 0.45, 0.78);
  const style = r.int(0, 3);
  let s = `<rect width="200" height="240" fill="${ref(c, 'bg')}"/>`;
  const rayN = r.int(9, 15); const rot0 = r.range(0, 30);
  if (style === 0) {
    let rays = '';
    for (let i = 0; i < rayN; i++) {
      const a = ((i / rayN) * 360 + rot0) * Math.PI / 180; const w = Math.PI / rayN * 0.55;
      rays += `<path d="M100 95L${f(100 + 260 * Math.cos(a - w))} ${f(95 + 260 * Math.sin(a - w))}L${f(100 + 260 * Math.cos(a + w))} ${f(95 + 260 * Math.sin(a + w))}Z"/>`;
    }
    s += `<g fill="${aura}" opacity="${enemy ? 0.16 : 0.2}">${rays}</g>`;
  } else if (style === 1) {
    const mr = r.range(46, 66);
    s += `<circle cx="100" cy="92" r="${f(mr)}" fill="${lighten(aura, 0.5)}" opacity=".5"/><circle cx="${f(100 + r.range(8, 18))}" cy="${f(86)}" r="${f(mr * 0.93)}" fill="${top}" opacity=".5"/>`;
    s += `<path d="M0 170L28 138L48 156L78 120L110 160L140 130L170 158L200 140V240H0Z" fill="${shade(c0, 0.7)}" opacity=".75" ${ol(2)}/>`;
  } else if (style === 2) {
    let ticks = '';
    for (let i = 0; i < 36; i++) { const a = i * 10 * Math.PI / 180; const l = i % 3 ? 4 : 9; ticks += `M${f(100 + 66 * Math.cos(a))} ${f(95 + 66 * Math.sin(a))}L${f(100 + (66 + l) * Math.cos(a))} ${f(95 + (66 + l) * Math.sin(a))}`; }
    s += `<g fill="none" stroke="${aura}" opacity=".5"><circle cx="100" cy="95" r="62" stroke-width="2"/><circle cx="100" cy="95" r="48" stroke-width="1" stroke-dasharray="4 5"/><circle cx="100" cy="95" r="90" stroke-width="1" stroke-dasharray="1 6"/><path d="${ticks}" stroke-width="1.5"/><path d="M100 33L${f(100 + 54)} ${f(95 + 31)}L${f(100 - 54)} ${f(95 + 31)}Z" stroke-width="1.2" opacity=".6"/></g>`;
  } else {
    const col = shade(c0, 0.62);
    s += `<g fill="${col}" ${ol(2)} opacity=".85"><path d="M-4 240V70Q22 20 48 70V240Z"/><path d="M152 240V70Q178 20 204 70V240Z"/><path d="M60 240V110Q100 30 140 110V240Z" fill="${shade(c0, 0.8)}"/></g>`;
    s += `<path d="M72 112Q100 56 128 112" fill="none" stroke="${aura}" stroke-width="1.5" opacity=".5"/>`;
  }
  s += `<rect width="200" height="240" fill="${ref(c, 'aura')}"/>`;
  if (enemy) {
    let sp = '';
    const n = r.int(10, 16);
    for (let i = 0; i < n; i++) { const x = (i / n) * 200 + r.range(-6, 6); const h = r.range(14, 46); sp += `M${f(x - 7)} 240L${f(x + r.range(-4, 4))} ${f(240 - h)}L${f(x + 7)} 240Z`; }
    s += `<path d="${sp}" fill="#14040a" opacity=".85" ${ol(1.5)}/>`;
  }
  // ground mist
  s += `<ellipse cx="100" cy="236" rx="120" ry="26" fill="${mix(aura, '#fff', 0.2)}" opacity=".16"/>`;
  return s;
}

/* ---------------------------------------------------------------- body */
function neckAndBody(c: Ctx): string {
  const { c0, c1, c2, w, skin, r, art } = c;
  const L = 100 - 82 * w; const R = 100 + 82 * w;
  const armored = art.silhouette === 'helm' || art.silhouette === 'horns' || art.silhouette === 'crest' || art.silhouette === 'crown';
  lg(c, 'cloak', [[0, lighten(c0, 0.12)], [0.5, c0], [1, shade(c0, 0.55)]]);
  lg(c, 'torso', [[0, lighten(c1, 0.1)], [1, shade(c1, 0.6)]]);
  lg(c, 'neck', [[0, shade(skin, 0.5)], [1, shade(skin, 0.15)]]);
  const trim = mix(c2, GOLD, 0.35);
  let s = `<path d="M88 124H112V172H88Z" fill="${ref(c, 'neck')}" ${ol(2.5)}/>`;
  // torso
  s += `<path d="M${f(L + 12)} 245C${f(L + 14)} 205 ${f(L + 34)} 178 100 170C${f(R - 34)} 178 ${f(R - 14)} 205 ${f(R - 12)} 245Z" fill="${ref(c, 'torso')}" ${ol(3)}/>`;
  // chest decoration
  const deco = r.int(0, 3);
  if (deco === 0) {
    s += `<path d="M100 176L112 196L100 216L88 196Z" fill="${c2}" ${ol(2.2)}/><path d="M100 181L107 196L100 211L93 196Z" fill="${lighten(c2, 0.55)}" opacity=".85"/>`;
  } else if (deco === 1) {
    s += `<path d="M${f(L + 28)} 190L${f(R - 30)} 232" stroke="${trim}" stroke-width="7" ${ol(1)} opacity=".95"/><path d="M${f(L + 28)} 190L${f(R - 30)} 232" stroke="${INK}" stroke-width="10" opacity=".25"/><circle cx="100" cy="211" r="6" fill="${GOLD}" ${ol(2)}/>`;
  } else if (deco === 2) {
    s += `<path d="M84 190H116M88 200H112M92 210H108" stroke="${trim}" stroke-width="3" stroke-linecap="round"/><path d="M100 172V232" stroke="${INK}" stroke-opacity=".5" stroke-width="2"/>`;
  } else {
    s += `<circle cx="100" cy="202" r="14" fill="${shade(c1, 0.5)}" ${ol(2.5)}/><circle cx="100" cy="202" r="8" fill="${c2}" ${ol(2)}/><circle cx="97" cy="199" r="2.5" fill="#fff" opacity=".8"/>`;
  }
  // mantle
  s += `<path d="M100 158C${f(L + 22)} 160 ${f(L - 2)} 188 ${f(L - 8)} 245L${f(L + 36)} 245C${f(L + 36)} 205 ${f(L + 50)} 186 100 180C${f(R - 50)} 186 ${f(R - 36)} 205 ${f(R - 36)} 245L${f(R + 8)} 245C${f(R + 2)} 188 ${f(R - 22)} 160 100 158Z" fill="${ref(c, 'cloak')}" ${ol(3.2)}/>`;
  s += `<path d="M${f(L + 36)} 245C${f(L + 36)} 205 ${f(L + 50)} 186 100 180C${f(R - 50)} 186 ${f(R - 36)} 205 ${f(R - 36)} 245" fill="none" stroke="${trim}" stroke-width="2.4" opacity=".9"/>`;
  // fold lines
  s += `<path d="M${f(L + 6)} 200Q${f(L + 14)} 225 ${f(L + 10)} 245M${f(R - 6)} 200Q${f(R - 14)} 225 ${f(R - 10)} 245" stroke="${INK}" stroke-opacity=".35" stroke-width="2" fill="none"/>`;
  // shoulders
  if (armored) {
    lg(c, 'plate', [[0, lighten(c.metal, 0.4)], [0.5, c.metal], [1, shade(c.metal, 0.55)]], 1, 1);
    for (const sd of [-1, 1]) {
      const cx = 100 + sd * (60 * w + 6);
      s += `<g transform="translate(${f(cx)} 182) rotate(${sd * 18})"><path d="M-30 6C-28-14 28-14 30 6C30 20 18 24 0 24C-18 24-30 20-30 6Z" fill="${ref(c, 'plate')}" ${ol(3)}/><path d="M-22 4C-14-6 14-6 22 4" stroke="${trim}" stroke-width="2.4" fill="none"/><circle cx="-14" cy="14" r="2.4" fill="${trim}"/><circle cx="14" cy="14" r="2.4" fill="${trim}"/><circle cx="0" cy="8" r="3.4" fill="${c2}" ${ol(1.4)}/>${r.chance(0.5) ? `<path d="M-6-12L0-26L6-12Z" fill="${c.metal}" ${ol(2.4)}/>` : ''}</g>`;
    }
  } else {
    const col = r.int(0, 2);
    if (col === 0) { // fur / feather ruff
      let sc = '';
      for (let i = 0; i < 9; i++) { const x = 100 - 44 + i * 11; sc += `<path d="M${x} 168Q${x + 5} ${176 + (i % 2) * 5} ${x + 11} 168Z"/>`; }
      s += `<path d="M52 166C60 150 140 150 148 166C150 180 130 182 100 182C70 182 50 180 52 166Z" fill="${mix(c0, '#e8e0d0', 0.45)}" ${ol(3)}/><g fill="${mix(c0, '#fff', 0.7)}" ${ol(1)}>${sc}</g>`;
    } else if (col === 1) { // standing collar
      s += `<path d="M66 168L72 140L92 164L100 172L108 164L128 140L134 168L100 188Z" fill="${shade(c0, 0.2)}" ${ol(3)}/><path d="M72 142L92 164M128 142L108 164" stroke="${trim}" stroke-width="2.2"/>`;
    } else { // scarf
      s += `<path d="M64 164C80 182 120 182 136 164L140 176C120 196 80 196 60 176Z" fill="${c2}" ${ol(3)}/><path d="M118 184L126 222L112 214Z" fill="${shade(c2, 0.2)}" ${ol(2.4)}/><path d="M72 172Q100 188 128 172" stroke="${INK}" stroke-opacity=".3" stroke-width="2" fill="none"/>`;
    }
  }
  return s;
}

/* ---------------------------------------------------------------- head */
function headPath(c: Ctx, grow = 0): string {
  const { rx: rxx, ry: ryy, hy, chin } = c; const rx = rxx + grow; const ry = ryy + grow;
  return `M${f(100 - rx)} ${hy}C${f(100 - rx)} ${f(hy - ry * 1.05)} ${f(100 + rx)} ${f(hy - ry * 1.05)} ${f(100 + rx)} ${hy}C${f(100 + rx)} ${f(hy + ry * 0.62)} ${f(100 + rx * chin)} ${f(hy + ry)} 100 ${f(hy + ry + grow * 0.4)}C${f(100 - rx * chin)} ${f(hy + ry)} ${f(100 - rx)} ${f(hy + ry * 0.62)} ${f(100 - rx)} ${hy}Z`;
}
function face(c: Ctx): string {
  const { skin, rx, ry, hy, r, art, enemy } = c;
  lg(c, 'skin', [[0, lighten(skin, 0.18)], [0.6, skin], [1, shade(skin, 0.3)]], 1, 1);
  let s = '';
  // ears
  const pointed = r.chance(0.28) || art.silhouette === 'halo';
  for (const sd of [-1, 1]) {
    const x = 100 + sd * (rx - 1);
    s += pointed
      ? `<path d="M${f(x)} ${hy - 6}L${f(x + sd * 22)} ${hy - 20}L${f(x + sd * 3)} ${hy + 12}Z" fill="${skin}" ${ol(2.6)}/>`
      : `<ellipse cx="${f(x + sd * 2)}" cy="${hy + 2}" rx="5.5" ry="9" fill="${skin}" ${ol(2.6)}/>`;
  }
  s += `<path d="${headPath(c)}" fill="${ref(c, 'skin')}" ${ol(3.2)}/>`;
  // cheek shade + nose
  s += `<path d="M${f(100 - rx + 3)} ${hy + 6}Q${f(100 - rx * 0.6)} ${f(hy + ry * 0.9)} 100 ${f(hy + ry - 2)}Q${f(100 + rx * 0.6)} ${f(hy + ry * 0.9)} ${f(100 + rx - 3)} ${hy + 6}" fill="none" stroke="${shade(skin, 0.45)}" stroke-width="3" opacity=".25"/>`;
  s += `<path d="M100 ${f(hy + 2)}L${f(97)} ${f(hy + ry * 0.32)}Q100 ${f(hy + ry * 0.4)} ${f(103)} ${f(hy + ry * 0.32)}" fill="none" stroke="${shade(skin, 0.5)}" stroke-width="1.8" stroke-linecap="round" opacity=".7"/>`;
  s += `<ellipse cx="${f(100 - rx * 0.55)}" cy="${f(hy + ry * 0.42)}" rx="6" ry="3.5" fill="#ff6a5a" opacity="${enemy ? 0.06 : 0.16}"/><ellipse cx="${f(100 + rx * 0.55)}" cy="${f(hy + ry * 0.42)}" rx="6" ry="3.5" fill="#ff6a5a" opacity="${enemy ? 0.06 : 0.16}"/>`;
  return s;
}

function faceDetails(c: Ctx): string {
  const { rx, ry, hy, r, c2, skin, ex, eyeY, enemy, art } = c;
  let s = '';
  // mouth
  const my = hy + ry * 0.62; const mk = enemy ? r.pick([2, 2, 3, 1]) : r.int(0, 3);
  if (art.silhouette !== 'mask' || c.w < 0) {
    if (mk === 0) s += `<path d="M93 ${f(my)}H107" stroke="${shade(skin, 0.7)}" stroke-width="2.4" stroke-linecap="round"/>`;
    else if (mk === 1) s += `<path d="M92 ${f(my - 1)}Q100 ${f(my + 5)} 108 ${f(my - 2)}" fill="none" stroke="${shade(skin, 0.7)}" stroke-width="2.4" stroke-linecap="round"/>`;
    else if (mk === 2) s += `<path d="M90 ${f(my)}Q100 ${f(my + 8)} 110 ${f(my)}Q100 ${f(my + 3)} 90 ${f(my)}Z" fill="#2a0a12" ${ol(2)}/><path d="M94 ${f(my + 1.5)}L96 ${f(my + 6)}L98 ${f(my + 2.5)}M102 ${f(my + 2.5)}L104 ${f(my + 6)}L106 ${f(my + 1.5)}" fill="#f5efe0" stroke="${INK}" stroke-width="1"/>`;
    else s += `<path d="M93 ${f(my)}Q100 ${f(my - 3)} 107 ${f(my + 1)}" fill="none" stroke="${shade(skin, 0.7)}" stroke-width="2.4" stroke-linecap="round"/><circle cx="108" cy="${f(my + 1)}" r="1.4" fill="${shade(skin, 0.7)}"/>`;
  }
  // markings
  const mark = r.int(0, 5);
  if (mark === 1) s += `<g stroke="${c2}" stroke-width="2.6" stroke-linecap="round" opacity=".9"><path d="M${f(100 - ex - 8)} ${eyeY + 7}l-3 8M${f(100 - ex)} ${eyeY + 8}l-1 9M${f(100 + ex + 8)} ${eyeY + 7}l3 8M${f(100 + ex)} ${eyeY + 8}l1 9"/></g>`;
  else if (mark === 2) s += `<path d="M100 ${f(hy - ry * 0.6)}l4 6l-4 6l-4-6Z" fill="${c2}" ${ol(1.4)}/>`;
  else if (mark === 3) s += `<g stroke="${c2}" stroke-width="1.8" stroke-linecap="round" fill="none" opacity=".85"><path d="M${f(100 - rx + 6)} ${eyeY + 8}l7 0M${f(100 - rx + 8)} ${eyeY + 13}l8 0M${f(100 + rx - 6)} ${eyeY + 8}l-7 0M${f(100 + rx - 8)} ${eyeY + 13}l-8 0"/></g>`;
  else if (mark === 4) { let d = ''; for (let i = 0; i < 9; i++) d += `<circle cx="${f(100 + r.range(-20, 20))}" cy="${f(eyeY + r.range(5, 14))}" r="1" />`; s += `<g fill="${shade(skin, 0.5)}" opacity=".55">${d}</g>`; }
  else if (mark === 5) s += `<path d="M${f(100 + ex + 3)} ${f(eyeY - 16)}L${f(100 + ex - 2)} ${f(eyeY + 22)}" stroke="${c2}" stroke-width="2.6" stroke-linecap="round" opacity=".85"/>`;
  // scar
  if (r.chance(enemy ? 0.7 : 0.38)) {
    const sd = r.sign(); const x0 = 100 + sd * (ex + 8); const y0 = eyeY - 12;
    s += `<g stroke="${enemy ? '#3a0a12' : shade(skin, 0.55)}" stroke-linecap="round"><path d="M${f(x0)} ${f(y0)}L${f(x0 - sd * 10)} ${f(y0 + 30)}" stroke-width="2.2"/><path d="M${f(x0 - sd * 1.5)} ${f(y0 + 8)}l5 1M${f(x0 - sd * 4)} ${f(y0 + 16)}l5 1M${f(x0 - sd * 6)} ${f(y0 + 24)}l5 1" stroke-width="1.2"/></g>`;
  }
  return s;
}

function eyes(c: Ctx): string {
  const { ex, eyeY, c2, art, enemy, skin, rx } = c;
  const kind = art.eyes; const glow = enemy ? mix(c2, '#ff3b30', 0.35) : c2;
  const hot = lighten(glow, 0.7);
  c.defs.push(`<filter id="${c.p}eg" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="2.6"/></filter>`);
  let s = ''; const brow = c.r.range(-0.12, 0.16) + (enemy ? 0.32 : 0); const browCol = shade(c.hair, 0.2);
  for (const sd of [-1, 1]) {
    const x = 100 + sd * ex; const y = eyeY;
    if (kind !== 'visor') s += `<path d="M${f(x - sd * 11)} ${f(y - 10 + brow * 14)}L${f(x + sd * 11)} ${f(y - 10 - brow * 4)}" stroke="${browCol}" stroke-width="3.6" stroke-linecap="round"/>`;
    if (kind === 'glow') {
      s += `<ellipse cx="${x}" cy="${y}" rx="9" ry="5" fill="${glow}" opacity=".8" filter="url(#${c.p}eg)"/><path d="M${x - sd * 8} ${y + 1}Q${x} ${y - 7} ${x + sd * 8} ${y - 2}Q${x} ${y + 5} ${x - sd * 8} ${y + 1}Z" fill="${hot}" ${ol(2)}/><ellipse cx="${x + sd * 0.5}" cy="${y - 0.5}" rx="2.6" ry="2.2" fill="#fff"/>`;
    } else if (kind === 'slit') {
      s += `<path d="M${x - 9} ${y}Q${x} ${y - 8} ${x + 9} ${y}Q${x} ${y + 6} ${x - 9} ${y}Z" fill="${lighten(glow, 0.55)}" ${ol(2)}/><ellipse cx="${x}" cy="${y - 0.5}" rx="1.9" ry="5.3" fill="${INK}"/><path d="M${x - 9} ${y}Q${x} ${y - 8} ${x + 9} ${y}" fill="none" stroke="${INK}" stroke-width="3"/>`;
    } else if (kind === 'round') {
      s += `<circle cx="${x}" cy="${y}" r="6.6" fill="#fbf7ee" ${ol(2.2)}/><circle cx="${x + sd * 0.8}" cy="${y + 0.5}" r="3.9" fill="${glow}"/><circle cx="${x + sd * 0.8}" cy="${y + 0.5}" r="2" fill="${INK}"/><circle cx="${x - 1}" cy="${y - 1.8}" r="1.3" fill="#fff"/>`;
    } else if (kind === 'closed') {
      s += `<path d="M${x - 8} ${y - 1}Q${x} ${y + 6} ${x + 8} ${y - 1}" fill="none" stroke="${INK}" stroke-width="2.8" stroke-linecap="round"/><path d="M${x - 8} ${y - 1}l-2.5-2.2M${x + 8} ${y - 1}l2.5-2.2M${x - 3} ${y + 3}l-1 2.4M${x + 3} ${y + 3}l1 2.4" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>`;
    }
  }
  if (kind === 'visor') {
    const half = rx * 0.82; const y = eyeY;
    s += `<path d="M${100 - half} ${y - 5}H${100 + half}L${100 + half - 4} ${y + 5}H${100 - half + 4}Z" fill="#05030a" ${ol(2.4)}/><rect x="${100 - half + 4}" y="${y - 7}" width="${f((half - 4) * 2)}" height="9" rx="4" fill="${glow}" opacity=".7" filter="url(#${c.p}eg)"/><path d="M${100 - half + 4} ${y - 2}H${100 + half - 4}" stroke="${hot}" stroke-width="3.4" stroke-linecap="round"/><path d="M100 ${y - 5}V${y + 5}" stroke="#05030a" stroke-width="2"/>`;
  }
  void skin;
  return s;
}

/* ---------------------------------------------------------------- headgear */
function hairColor(c: Ctx) { return c.hair; }
function hairBack(c: Ctx, long: boolean): string {
  const { rx, ry, hy, hair } = c;
  lg(c, 'hair', [[0, lighten(hair, 0.2)], [1, shade(hair, 0.4)]]);
  const bot = long ? hy + ry + 62 + c.r.range(0, 14) : hy + 6;
  const wd = long ? rx + 16 : rx + 4;
  return `<path d="M${f(100 - wd)} ${f(bot)}C${f(100 - wd - 8)} ${hy - ry - 6} ${f(100 + wd + 8)} ${hy - ry - 6} ${f(100 + wd)} ${f(bot)}${long ? `Q${f(100 + wd - 6)} ${f(bot + 10)} ${f(100 + wd - 14)} ${f(bot - 6)}L${f(100 - wd + 14)} ${f(bot - 6)}Q${f(100 - wd + 6)} ${f(bot + 10)} ${f(100 - wd)} ${f(bot)}` : ''}Z" fill="${ref(c, 'hair')}" ${ol(3)}/>`;
}
function fringe(c: Ctx, spiky: boolean): string {
  const { rx, ry, hy, r } = c; const n = r.int(4, 6); const part = r.range(-10, 10);
  const top = hy - ry * 0.95;
  let d = `M${f(100 - rx - 3)} ${f(hy - 6)}C${f(100 - rx - 4)} ${f(top - 10)} ${f(100 + rx + 4)} ${f(top - 10)} ${f(100 + rx + 3)} ${f(hy - 6)}`;
  for (let i = n; i >= 0; i--) {
    const x = 100 - rx + (i / n) * rx * 2; const y = hy - ry * 0.35 + (spiky ? r.range(0, 12) : r.range(-2, 8));
    d += spiky ? `L${f(x + 4)} ${f(y - 8)}L${f(x - 2)} ${f(y + 6)}` : `Q${f(x + 6)} ${f(y - 10)} ${f(x)} ${f(y)}`;
  }
  return `<path d="${d}Z" fill="${ref(c, 'hair')}" ${ol(2.8)}/><path d="M${f(100 + part)} ${f(top - 4)}Q${f(100 + part - 8)} ${f(hy - ry * 0.55)} ${f(100 + part - 16)} ${f(hy - ry * 0.3)}" stroke="${INK}" stroke-opacity=".4" stroke-width="1.6" fill="none"/>`;
}
function helmShape(c: Ctx, crest: boolean): string {
  const { rx, ry, hy, c2, metal, r } = c;
  lg(c, 'helm', [[0, lighten(metal, 0.45)], [0.45, metal], [1, shade(metal, 0.55)]], 1, 1);
  const trim = mix(c2, GOLD, 0.4); const brow = hy - 7; const topY = hy - ry - (crest ? 14 : 10);
  let s = '';
  // cheek guards
  for (const sd of [-1, 1]) {
    s += `<path d="M${f(100 + sd * (rx + 5))} ${brow}L${f(100 + sd * (rx + 3))} ${f(hy + ry * 0.7)}L${f(100 + sd * (rx * 0.55))} ${f(hy + ry * 0.92)}L${f(100 + sd * (rx * 0.42))} ${f(hy + 6)}Z" fill="${ref(c, 'helm')}" ${ol(2.8)}/>`;
  }
  s += `<path d="M${f(100 - rx - 6)} ${brow}C${f(100 - rx - 10)} ${topY - 4} ${f(100 + rx + 10)} ${topY - 4} ${f(100 + rx + 6)} ${brow}L${f(100 + rx - 2)} ${brow + 4}L${f(100 + 12)} ${brow - 2}L100 ${brow + 6}L${f(100 - 12)} ${brow - 2}L${f(100 - rx + 2)} ${brow + 4}Z" fill="${ref(c, 'helm')}" ${ol(3.2)}/>`;
  s += `<path d="M${f(100 - rx - 4)} ${brow - 3}Q100 ${f(brow - 12)} ${f(100 + rx + 4)} ${brow - 3}" fill="none" stroke="${trim}" stroke-width="3"/>`;
  s += `<path d="M100 ${f(topY - 2)}V${brow + 5}" stroke="${INK}" stroke-opacity=".55" stroke-width="2"/><path d="M${f(100 - 6)} ${f(topY + 2)}Q100 ${f(topY - 6)} ${f(100 + 6)} ${f(topY + 2)}" stroke="#fff" stroke-opacity=".5" stroke-width="2" fill="none"/>`;
  if (r.chance(0.5)) s += `<path d="M95 ${brow + 4}H105V${f(hy + ry * 0.35)}L100 ${f(hy + ry * 0.42)}L95 ${f(hy + ry * 0.35)}Z" fill="${ref(c, 'helm')}" ${ol(2)}/>`;
  for (const sd of [-1, 1]) s += `<circle cx="${f(100 + sd * (rx - 2))}" cy="${f(brow - 12)}" r="2.2" fill="${trim}" ${ol(1)}/>`;
  s += `<path d="M100 ${f(brow - 6)}l4 5l-4 5l-4-5Z" fill="${c2}" ${ol(1.5)}/>`;
  return s;
}
function crestBack(c: Ctx): string {
  const { ry, hy, c2, r } = c; const n = r.int(5, 9); let s = '';
  lg(c, 'fin', [[0, lighten(c2, 0.35)], [1, shade(c2, 0.45)]]);
  const spread = r.range(70, 110);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1) - 0.5; const a = (-90 + t * spread) * Math.PI / 180; const len = r.range(46, 68) * (1 - Math.abs(t) * 0.4);
    const bx = 100; const by = hy - ry * 0.4; const tx = bx + Math.cos(a) * len; const ty = by + Math.sin(a) * len * 1.3 - 4;
    const px = -Math.sin(a) * 6;  const py = Math.cos(a) * 6;
    s += `<path d="M${f(bx - px)} ${f(by - py)}Q${f(tx - px * 1.6)} ${f(ty - py * 1.6)} ${f(tx)} ${f(ty)}Q${f(tx + px * 1.6)} ${f(ty + py * 1.6)} ${f(bx + px)} ${f(by + py)}Z" fill="${ref(c, 'fin')}" ${ol(2.4)}/>`;
  }
  return s;
}
function plume(c: Ctx): string {
  const { ry, hy, c2, r } = c; const sd = r.sign();
  lg(c, 'plume', [[0, lighten(c2, 0.3)], [1, shade(c2, 0.35)]], 1, 1);
  return `<path d="M100 ${f(hy - ry - 12)}C${f(100 + sd * 30)} ${f(hy - ry - 36)} ${f(100 + sd * 62)} ${f(hy - ry - 10)} ${f(100 + sd * 66)} ${f(hy + 20)}C${f(100 + sd * 48)} ${f(hy - 6)} ${f(100 + sd * 30)} ${f(hy - ry - 4)} 100 ${f(hy - ry + 2)}Z" fill="${ref(c, 'plume')}" ${ol(2.8)}/><path d="M${f(100 + sd * 10)} ${f(hy - ry - 14)}Q${f(100 + sd * 44)} ${f(hy - ry - 16)} ${f(100 + sd * 58)} ${f(hy + 4)}" stroke="#fff" stroke-opacity=".35" stroke-width="1.6" fill="none"/>`;
}
function hornPair(c: Ctx): string {
  const { rx, ry, hy, r } = c; const len = r.range(46, 84); const curl = r.range(0.5, 1.4); const bone = mix(lighten(c.c2, 0.6), '#efe3c8', 0.6);
  lg(c, 'horn', [[0, lighten(bone, 0.2)], [0.6, bone], [1, shade(bone, 0.5)]], 1, 1);
  let s = '';
  for (const sd of [-1, 1]) {
    const x0 = 100 + sd * (rx * 0.82); const y0 = hy - ry * 0.55;
    const tx = x0 + sd * (22 + curl * 6); const ty = y0 - len;
    s += `<path d="M${f(x0 + sd * 8)} ${f(y0 + 10)}C${f(x0 + sd * (30 * curl + 10))} ${f(y0 - 4)} ${f(x0 + sd * (36 * curl + 12))} ${f(y0 - len * 0.55)} ${f(tx)} ${f(ty)}C${f(x0 + sd * 14)} ${f(y0 - len * 0.5)} ${f(x0 + sd * 12)} ${f(y0 - 14)} ${f(x0 - sd * 6)} ${f(y0 + 4)}Z" fill="${ref(c, 'horn')}" ${ol(3)}/>`;
    s += `<path d="M${f(x0 + sd * 12)} ${f(y0 - 6)}l${sd * 9} -4M${f(x0 + sd * 18)} ${f(y0 - 22)}l${sd * 8} -3M${f(x0 + sd * 24)} ${f(y0 - 38)}l${sd * 6} -2" stroke="${INK}" stroke-opacity=".4" stroke-width="1.6" stroke-linecap="round"/>`;
  }
  return s;
}
function crownShape(c: Ctx): string {
  const { rx, ry, hy, c2, r } = c; const n = r.int(3, 5); const base = hy - ry * 0.62; const gold = mix(c2, GOLD, 0.65);
  lg(c, 'gold', [[0, lighten(gold, 0.5)], [0.5, gold], [1, shade(gold, 0.5)]]);
  const x0 = 100 - rx * 0.95; const x1 = 100 + rx * 0.95; const h = r.range(18, 32);
  let d = `M${f(x0)} ${f(base + 6)}`; let gems = '';
  for (let i = 0; i < n; i++) {
    const xa = x0 + ((x1 - x0) * (i + 0.5)) / n; const ph = h * (i === Math.floor(n / 2) ? 1.25 : r.range(0.7, 1));
    d += `L${f(x0 + ((x1 - x0) * i) / n)} ${f(base - 4)}L${f(xa)} ${f(base - ph)}`;
    gems += `<circle cx="${f(xa)}" cy="${f(base - ph)}" r="2.8" fill="${c.c1}" ${ol(1.4)}/>`;
  }
  d += `L${f(x1)} ${f(base - 4)}L${f(x1)} ${f(base + 6)}Q100 ${f(base + 12)} ${f(x0)} ${f(base + 6)}Z`;
  return `<path d="${d}" fill="${ref(c, 'gold')}" ${ol(3)}/>${gems}<rect x="${f(x0)}" y="${f(base + 1)}" width="${f(x1 - x0)}" height="5" fill="${shade(gold, 0.25)}" opacity=".5"/><circle cx="100" cy="${f(base + 3)}" r="3.6" fill="${c2}" ${ol(1.6)}/><circle cx="${f(100 - 1)}" cy="${f(base + 2)}" r="1.2" fill="#fff"/>`;
}
function maskShape(c: Ctx, variant: number): string {
  const { rx, ry, hy, c2, c0, skin, r } = c; const pale = mix('#f2ead8', c2, 0.12);
  lg(c, 'mask', [[0, '#fffaf0'], [0.6, pale], [1, shade(pale, 0.35)]], 1, 1);
  const cutY = variant === 2 ? hy + ry * 1.2 : hy + ry * 0.38;
  c.defs.push(`<clipPath id="${c.p}mk"><rect x="0" y="0" width="200" height="${f(cutY)}"/></clipPath>`);
  let s = '';
  if (variant === 1) {
    s += `<path d="M${f(100 - rx * 0.8)} ${hy - 2}Q100 ${f(hy - 8)} ${f(100 + rx * 0.8)} ${hy - 2}L${f(100 + 7)} ${f(hy + ry * 0.2)}L100 ${f(hy + ry * 1.45)}L${f(100 - 7)} ${f(hy + ry * 0.2)}Z" fill="${ref(c, 'mask')}" ${ol(3)}/><path d="M100 ${hy}V${f(hy + ry * 1.38)}" stroke="${INK}" stroke-opacity=".4" stroke-width="1.6"/>`;
  }
  s += `<g clip-path="url(#${c.p}mk)"><path d="${headPath(c, 1)}" fill="${ref(c, 'mask')}" ${ol(3.2)}/></g>`;
  if (variant === 2) { // fox ears
    for (const sd of [-1, 1]) s += `<path d="M${f(100 + sd * (rx - 4))} ${f(hy - ry * 0.7)}L${f(100 + sd * (rx + 8))} ${f(hy - ry - 28)}L${f(100 + sd * 8)} ${f(hy - ry + 2)}Z" fill="${ref(c, 'mask')}" ${ol(3)}/><path d="M${f(100 + sd * (rx - 2))} ${f(hy - ry * 0.8)}L${f(100 + sd * (rx + 3))} ${f(hy - ry - 14)}L${f(100 + sd * 14)} ${f(hy - ry + 2)}Z" fill="${c0}" opacity=".7"/>`;
    s += `<path d="M${f(100 - rx + 2)} ${hy + 14}L${f(100 - rx - 10)} ${hy + 18}M${f(100 - rx + 2)} ${hy + 20}L${f(100 - rx - 10)} ${hy + 28}M${f(100 + rx - 2)} ${hy + 14}L${f(100 + rx + 10)} ${hy + 18}M${f(100 + rx - 2)} ${hy + 20}L${f(100 + rx + 10)} ${hy + 28}" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`;
  }
  // paint
  s += `<g fill="none" stroke="${c2}" stroke-width="2.6" stroke-linecap="round"><path d="M${f(100 - rx * 0.7)} ${f(hy - ry * 0.55)}Q100 ${f(hy - ry * 0.95)} ${f(100 + rx * 0.7)} ${f(hy - ry * 0.55)}"/>${variant === 0 ? `<path d="M${f(100 - ex(c) - 6)} ${f(c.eyeY + 8)}Q${f(100 - ex(c) - 8)} ${f(c.eyeY + 22)} ${f(100 - ex(c) + 2)} ${f(c.eyeY + 26)}M${f(100 + ex(c) + 6)} ${f(c.eyeY + 8)}Q${f(100 + ex(c) + 8)} ${f(c.eyeY + 22)} ${f(100 + ex(c) - 2)} ${f(c.eyeY + 26)}"/>` : ''}</g>`;
  s += `<path d="M100 ${f(hy - ry * 0.85)}l3.5 6l-3.5 6l-3.5-6Z" fill="${c2}" ${ol(1.4)}/>`;
  for (const sd of [-1, 1]) s += `<ellipse cx="${f(100 + sd * ex(c))}" cy="${c.eyeY}" rx="10" ry="6.5" fill="${shade(skin, 0.8)}" ${ol(2.4)} transform="rotate(${sd * -8} ${f(100 + sd * ex(c))} ${c.eyeY})"/>`;
  // cord
  s += `<path d="M${f(100 - rx)} ${hy - 6}Q${f(100 - rx - 10)} ${hy + 10} ${f(100 - rx - 14)} ${hy + 40}M${f(100 + rx)} ${hy - 6}Q${f(100 + rx + 10)} ${hy + 10} ${f(100 + rx + 14)} ${hy + 40}" stroke="${shade(c0, 0.3)}" stroke-width="2.4" fill="none"/>`;
  void r;
  return s;
}
const ex = (c: Ctx) => c.ex;
function wildHair(c: Ctx, front: boolean): string {
  const { rx, ry, hy, r } = c; const n = front ? r.int(4, 6) : r.int(11, 16);
  lg(c, 'hair', [[0, lighten(c.hair, 0.25)], [1, shade(c.hair, 0.4)]]);
  let s = '';
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const ang = front ? (-150 + t * 120) : (-185 + t * 190); const a = ang * Math.PI / 180;
    const bx = 100 + Math.cos(a) * (rx + 2); const by = hy - 2 + Math.sin(a) * (ry + 2);
    const len = front ? r.range(10, 22) : r.range(20, 50); const bend = r.range(-0.4, 0.4);
    const tx = bx + Math.cos(a + bend) * len; const ty = by + Math.sin(a + bend) * len + (front ? 12 : 0);
    const px = -Math.sin(a) * (front ? 7 : 9); const py = Math.cos(a) * (front ? 7 : 9);
    s += `<path d="M${f(bx - px)} ${f(by - py)}Q${f(bx + Math.cos(a) * len * 0.5 - px * 0.4)} ${f(by + Math.sin(a) * len * 0.5 - py * 0.4)} ${f(tx)} ${f(ty)}Q${f(bx + Math.cos(a) * len * 0.45 + px * 0.9)} ${f(by + Math.sin(a) * len * 0.45 + py * 0.9)} ${f(bx + px)} ${f(by + py)}Z" fill="${ref(c, 'hair')}" ${ol(2.4)}/>`;
  }
  if (front) s = `<path d="M${f(100 - rx - 2)} ${hy - 8}C${f(100 - rx)} ${f(hy - ry - 6)} ${f(100 + rx)} ${f(hy - ry - 6)} ${f(100 + rx + 2)} ${hy - 8}Q100 ${f(hy - ry * 0.55)} ${f(100 - rx - 2)} ${hy - 8}Z" fill="${ref(c, 'hair')}" ${ol(2.6)}/>` + s;
  return s;
}
function haloBack(c: Ctx): string {
  const { hy, c2, r } = c; let ticks = '';
  for (let i = 0; i < 24; i++) { const a = i * 15 * Math.PI / 180; const l = i % 2 ? 5 : 9; ticks += `M${f(100 + 54 * Math.cos(a))} ${f(hy - 14 + 54 * Math.sin(a))}L${f(100 + (54 + l) * Math.cos(a))} ${f(hy - 14 + (54 + l) * Math.sin(a))}`; }
  rg(c, 'halo', [[0, '#fff', 0.9], [0.5, lighten(c2, 0.5), 0.5], [1, c2, 0]], 0.5, 0.5, 0.5);
  void r;
  return `<circle cx="100" cy="${hy - 14}" r="66" fill="${ref(c, 'halo')}"/><circle cx="100" cy="${hy - 14}" r="50" fill="none" stroke="${lighten(c2, 0.5)}" stroke-width="3"/><circle cx="100" cy="${hy - 14}" r="50" fill="none" stroke="${INK}" stroke-width="1" opacity=".5"/><path d="${ticks}" stroke="${lighten(c2, 0.6)}" stroke-width="1.6" stroke-linecap="round"/>`;
}
function haloRing(c: Ctx): string {
  const { hy, ry, c2 } = c;
  return `<ellipse cx="100" cy="${f(hy - ry - 14)}" rx="26" ry="7" fill="none" stroke="${INK}" stroke-width="7"/><ellipse cx="100" cy="${f(hy - ry - 14)}" rx="26" ry="7" fill="none" stroke="${mix(c2, GOLD, 0.5)}" stroke-width="4"/><ellipse cx="100" cy="${f(hy - ry - 15)}" rx="26" ry="7" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.2"/>`;
}
function hoodShapes(c: Ctx): { back: string; front: string } {
  const { rx, ry, hy, c0, c2, r } = c; const tip = r.range(0, 14) * r.sign();
  lg(c, 'hood', [[0, lighten(c0, 0.1)], [0.6, c0], [1, shade(c0, 0.55)]]);
  const outer = `M${f(100 + tip)} ${f(hy - ry - 30)}C${f(100 - rx - 30)} ${f(hy - ry - 14)} ${f(100 - rx - 36)} ${hy + 10} ${f(100 - rx - 44)} ${f(hy + ry + 48)}L${f(100 + rx + 44)} ${f(hy + ry + 48)}C${f(100 + rx + 36)} ${hy + 10} ${f(100 + rx + 30)} ${f(hy - ry - 14)} ${f(100 + tip)} ${f(hy - ry - 30)}Z`;
  const open = `M${f(100 - rx - 4)} ${hy + 6}C${f(100 - rx - 4)} ${f(hy - ry - 8)} ${f(100 + rx + 4)} ${f(hy - ry - 8)} ${f(100 + rx + 4)} ${hy + 6}C${f(100 + rx + 4)} ${f(hy + ry + 4)} ${f(100 - rx - 4)} ${f(hy + ry + 4)} ${f(100 - rx - 4)} ${hy + 6}Z`;
  lg(c, 'hshade', [[0, '#000', 0.9], [0.55, '#000', 0.55], [1, '#000', 0]]);
  return {
    back: `<path d="${outer}" fill="${shade(c0, 0.6)}" ${ol(3.2)}/>`,
    front: `<path d="${headPath(c)}" fill="${ref(c, 'hshade')}"/><path d="${outer}${open}" fill-rule="evenodd" fill="${ref(c, 'hood')}" ${ol(3.2)}/><path d="${open}" fill="none" stroke="${mix(c2, GOLD, 0.3)}" stroke-width="2.4" opacity=".9"/><path d="M${f(100 + tip)} ${f(hy - ry - 28)}Q${f(100 + tip * 2)} ${f(hy - ry - 4)} ${f(100 + tip * 0.5)} ${f(hy - ry + 1)}" stroke="${INK}" stroke-opacity=".4" stroke-width="2" fill="none"/>`,
  };
}

/* ---------------------------------------------------------------- weapons */
function metalGrad(c: Ctx, id: string) { lg(c, id, [[0, shade(c.metal, 0.35)], [0.45, lighten(c.metal, 0.6)], [0.55, lighten(c.metal, 0.3)], [1, shade(c.metal, 0.45)]], 1, 0); }
function weapon(c: Ctx): string {
  const { art, c1, c2, r, side, rar } = c; const k = art.weapon;
  const glow = rar >= 2 ? `filter="url(#${c.p}wg)"` : '';
  c.defs.push(`<filter id="${c.p}wg" x="-50%" y="-20%" width="200%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="3" result="b"/><feFlood flood-color="${c2}" flood-opacity=".8"/><feComposite in2="b" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`);
  metalGrad(c, 'bl'); lg(c, 'wood', [[0, lighten(shade(c1, 0.3), 0.15)], [1, shade(c1, 0.7)]], 1, 0);
  const wrap = `<path d="M-3.4 4L3.4 8M-3.4 11L3.4 15M-3.4 18L3.4 22" stroke="${INK}" stroke-opacity=".45" stroke-width="1.3"/>`;
  const fist = `<ellipse cx="0" cy="8" rx="9" ry="8" fill="${shade(c1, 0.1)}" ${ol(2.8)}/><path d="M-6 5H6M-6 9H6" stroke="${INK}" stroke-opacity=".4" stroke-width="1.4"/>`;
  const place = (inner: string, x: number, y: number, rot: number) => `<g transform="translate(${x} ${y}) rotate(${rot})" ${glow}>${inner}</g>`;
  const wx = side > 0 ? 160 : 40; const rot = side * r.range(8, 20);
  switch (k) {
    case 'sword': {
      const g = r.chance(0.5) ? 'M-18 -3Q-9 -10 0 -3Q9 -10 18 -3L14 3H-14Z' : 'M-16 -6L-6 -2H6L16 -6L18 2L8 5H-8L-18 2Z';
      return place(`<rect x="-3.4" y="2" width="6.8" height="26" rx="2" fill="${ref(c, 'wood')}" ${ol(2.4)}/>${wrap}<circle cy="31" r="5" fill="${c2}" ${ol(2.4)}/><path d="${g}" fill="${mix(c2, GOLD, 0.6)}" ${ol(2.6)}/><path d="M-7 -4L-5.4 -118L0 -140L5.4 -118L7 -4Z" fill="${ref(c, 'bl')}" ${ol(3)}/><path d="M0 -12V-120" stroke="${INK}" stroke-opacity=".35" stroke-width="2"/>${fist}`, wx, 178, rot);
    }
    case 'staff': {
      const head = r.int(0, 2);
      let h = '';
      if (head === 0) h = `<path d="M-10 -108Q-12 -128 0 -142Q12 -128 10 -108L0 -114Z" fill="${ref(c, 'wood')}" ${ol(2.8)}/><path d="M0 -150L10 -130L0 -110L-10 -130Z" fill="${c2}" ${ol(2.6)}/><path d="M0 -146L5 -130L0 -118L-4 -130Z" fill="${lighten(c2, 0.7)}"/>`;
      else if (head === 1) h = `<path d="M-2 -100C-26 -100 -28 -138 -4 -142C-18 -136 -14 -112 -2 -112Z" fill="${ref(c, 'wood')}" ${ol(2.6)}/><circle cx="6" cy="-126" r="11" fill="${c2}" ${ol(2.8)}/><circle cx="3" cy="-130" r="3.4" fill="#fff" opacity=".8"/>`;
      else h = `<circle cx="0" cy="-128" r="15" fill="none" stroke="${INK}" stroke-width="8"/><circle cx="0" cy="-128" r="15" fill="none" stroke="${mix(c2, GOLD, 0.5)}" stroke-width="4.5"/><circle cx="0" cy="-128" r="6" fill="${c2}" ${ol(2)}/><path d="M-5 -112L0 -104L5 -112Z" fill="${mix(c2, GOLD, 0.5)}" ${ol(2)}/>`;
      return place(`<rect x="-3" y="-108" width="6" height="170" rx="3" fill="${ref(c, 'wood')}" ${ol(2.8)}/>${h}${fist}`, wx, 176, rot * 0.7);
    }
    case 'bow': {
      return place(`<path d="M0 -112C-46 -60 -46 60 0 112" fill="none" stroke="${INK}" stroke-width="9" stroke-linecap="round"/><path d="M0 -112C-46 -60 -46 60 0 112" fill="none" stroke="${ref(c, 'wood')}" stroke-width="5.4" stroke-linecap="round"/><path d="M0 -112L2 0L0 112" stroke="${lighten(c2, 0.6)}" stroke-width="1.4" fill="none"/><path d="M2 0H-52" stroke="${INK}" stroke-width="4"/><path d="M2 0H-52" stroke="#d8c7a0" stroke-width="2"/><path d="M-52 0l-12-5v10Z" fill="${c2}" ${ol(1.6)}/><path d="M-6 0l-8-5M-6 0l-8 5M-12 0l-8-5M-12 0l-8 5" stroke="${c2}" stroke-width="2"/><circle cx="-42" cy="-0" r="9" fill="${shade(c1, 0.1)}" ${ol(2.6)}/>`, side > 0 ? 154 : 46, 170, side * 6 + (side > 0 ? 0 : 180) * 0).replace(/transform="([^"]*)"/, (m) => side > 0 ? m : m.replace('rotate', 'scale(-1 1) rotate'));
    }
    case 'axe': {
      return place(`<rect x="-3.2" y="-100" width="6.4" height="160" rx="3" fill="${ref(c, 'wood')}" ${ol(2.8)}/>${wrap}<path d="M3 -98C40 -112 54 -62 30 -40C22 -52 12 -54 3 -52Z" fill="${ref(c, 'bl')}" ${ol(3)}/><path d="M-3 -96L-18 -108L-4 -78Z" fill="${ref(c, 'bl')}" ${ol(2.6)}/><path d="M36 -88C46 -70 42 -56 34 -48" stroke="#fff" stroke-opacity=".7" stroke-width="2" fill="none"/><circle cy="-76" r="3.4" fill="${c2}" ${ol(1.4)}/>${fist}`, wx, 178, rot);
    }
    case 'dagger': {
      const blade = `<path d="M-5 -4L-4 -56L0 -70L4 -56L5 -4Z" fill="${ref(c, 'bl')}" ${ol(2.6)}/><path d="M0 -8V-58" stroke="${INK}" stroke-opacity=".35" stroke-width="1.5"/><path d="M-11 -5H11L9 0H-9Z" fill="${mix(c2, GOLD, 0.5)}" ${ol(2.2)}/><rect x="-2.8" y="0" width="5.6" height="16" rx="2" fill="${ref(c, 'wood')}" ${ol(2)}/><circle cy="19" r="3.4" fill="${c2}" ${ol(1.6)}/>`;
      return place(blade, 44, 205, -28) + place(blade, 156, 205, 28);
    }
    case 'orb': {
      const x = 100 + side * 56; const y = 188;
      rg(c, 'orb', [[0, '#fff'], [0.3, lighten(c2, 0.5)], [0.75, c2], [1, shade(c2, 0.5)]], 0.38, 0.34, 0.7);
      rg(c, 'orbg', [[0, c2, 0.8], [1, c2, 0]]);
      return `<circle cx="${x}" cy="${y}" r="38" fill="${ref(c, 'orbg')}"/><g class="ef-bob"><circle cx="${x}" cy="${y}" r="19" fill="${ref(c, 'orb')}" ${ol(3)}/><path d="M${x - 14} ${y + 4}Q${x - 2} ${y - 10} ${x + 14} ${y - 2}M${x - 12} ${y + 10}Q${x + 2} ${y} ${x + 15} ${y + 6}" stroke="#fff" stroke-opacity=".55" stroke-width="1.6" fill="none"/><ellipse cx="${x - 7}" cy="${y - 8}" rx="4.4" ry="2.6" fill="#fff" opacity=".85" transform="rotate(-30 ${x - 7} ${y - 8})"/></g><path d="M${x - 24} ${y + 22}Q${x} ${y + 36} ${x + 24} ${y + 22}L${x + 16} ${y + 34}H${x - 16}Z" fill="${shade(c1, 0.1)}" ${ol(2.8)}/><path d="M${x - 22} ${y + 20}l-3-10M${x + 22} ${y + 20}l3-10" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${x - 22} ${y + 20}l-3-10M${x + 22} ${y + 20}l3-10" stroke="${shade(c1, 0.1)}" stroke-width="2" stroke-linecap="round"/>`;
    }
    case 'spear': {
      return place(`<rect x="-2.8" y="-108" width="5.6" height="180" rx="2.8" fill="${ref(c, 'wood')}" ${ol(2.8)}/><path d="M0 -164L9 -128L0 -112L-9 -128Z" fill="${ref(c, 'bl')}" ${ol(3)}/><path d="M0 -158V-118" stroke="${INK}" stroke-opacity=".35" stroke-width="1.5"/><path d="M-9 -112H9L7 -106H-7Z" fill="${mix(c2, GOLD, 0.5)}" ${ol(2)}/><path d="M0 -106C14 -96 18 -80 12 -66C8 -80 4 -90 0 -96C-6 -88 -12 -78 -10 -64C-18 -80 -12 -98 0 -106Z" fill="${c2}" ${ol(2.2)}/>${fist}`, wx - side * 4, 180, rot * 0.5);
    }
    default: { // tome
      const x = 100 + side * 40; const y = 204;
      lg(c, 'cover', [[0, lighten(c1, 0.15)], [1, shade(c1, 0.5)]], 1, 1);
      return `<g transform="translate(${x} ${y}) rotate(${side * -10})"><path d="M-22 -6C-32 -26 -34 -34 -26 -52" stroke="none" fill="none"/><ellipse cx="0" cy="-34" rx="20" ry="12" fill="${c2}" opacity=".45" filter="url(#${c.p}eg)"/><path d="M-24 -26H24V26H-24Z" fill="${ref(c, 'cover')}" ${ol(3)}/><path d="M-20 -22H20V22H-20Z" fill="none" stroke="${mix(c2, GOLD, 0.5)}" stroke-width="1.8"/><path d="M-24 22H24V27H-24Z" fill="#efe3c8" ${ol(1.8)}/><circle cx="0" cy="-2" r="8" fill="none" stroke="${mix(c2, GOLD, 0.5)}" stroke-width="2"/><path d="M0 -8L3 -1L0 5L-3 -1Z" fill="${c2}"/><rect x="21" y="-6" width="6" height="12" rx="2" fill="${mix(c2, GOLD, 0.5)}" ${ol(1.6)}/><path d="M-10 -40l3 6l-3 6l-3-6ZM8 -46l2 4l-2 4l-2-4Z" fill="${lighten(c2, 0.6)}" class="ef-twinkle"/></g>`;
    }
  }
}

/* ---------------------------------------------------------------- compose */
function build(art: HeroArt, opts: PortraitOpts | undefined, enemy: boolean): string {
  const rar = RARITY_N[opts?.rarity ?? 'common'];
  const r = makeRng((art.seed >>> 0) * 2654435761 + (enemy ? 77 : 0));
  const [c0, c1, c2] = art.palette;
  const p = uniquePrefix(enemy ? 'e' : 'h');
  const skin = r.pick(enemy ? ENEMY_SKINS : SKINS);
  const hair = r.pick([shade(c0, 0.35), lighten(c2, 0.55), '#1b1520', '#ece6d8', mix(c2, c0, 0.5), '#6b3a22', shade(c1, 0.4)]);
  const c: Ctx = {
    p, r, art, c0, c1, c2, defs: [], skin, hair, metal: mix(c0, '#a9b2c4', 0.55),
    w: r.range(0.88, 1.12) * (enemy ? 1.06 : 1), rx: r.range(27, 33), ry: r.range(32, 38), hy: 100 + r.range(-3, 5),
    chin: r.range(0.28, 0.6), enemy, rar, eyeY: 0, ex: 0, side: r.sign(),
  };
  c.eyeY = c.hy + 2 + r.range(-1, 3); c.ex = c.rx * r.range(0.42, 0.5);
  void hairColor;
  const sil = art.silhouette;
  let back = ''; let front = '';
  const longHair = r.chance(0.55);
  switch (sil) {
    case 'hood': { const h = hoodShapes(c); back = h.back; front = h.front; break; }
    case 'helm': front = (r.chance(0.5) ? plume(c) : '') + helmShape(c, false); break;
    case 'crest': back = crestBack(c); front = helmShape(c, true); break;
    case 'horns': back = hairBack(c, longHair); front = hornPair(c) + fringe(c, true); break;
    case 'crown': back = hairBack(c, longHair); front = fringe(c, false) + crownShape(c); break;
    case 'mask': { const v = r.int(0, 2); back = hairBack(c, longHair && v !== 2); front = maskShape(c, v); break; }
    case 'wild': back = wildHair(c, false); front = wildHair(c, true) + (r.chance(0.6) ? `<path d="M${f(100 + c.side * 24)} ${f(c.hy - c.ry + 2)}l${c.side * 12} -14l${c.side * 4} 12Z" fill="${c2}" ${ol(2)}/>` : ''); break;
    default: back = haloBack(c) + hairBack(c, true); front = fringe(c, false) + haloRing(c); break;
  }
  const bodyS = neckAndBody(c);
  const faceS = face(c);
  const showDetails = !(sil === 'mask');
  const detail = showDetails ? faceDetails(c) : '';
  const eyeS = eyes(c);
  const wpn = weapon(c);
  const fx = backdrop(c); // backdrop uses rng after others -> fine, deterministic
  const nBack = 5 + rar * 3; const nFront = 2 + rar;
  const back2 = particles(c, nBack, false);
  const front2 = particles(c, nFront, true);
  const sparkle = rar >= 2 ? Array.from({ length: rar === 3 ? 10 : 5 }, () => particle('star', c.r, c.r.range(10, 190), c.r.range(10, 200), c.r.range(0.5, 1.1), lighten(c2, 0.4), false)).join('') : '';
  const rimCol = rar === 3 ? GOLD : rar === 2 ? '#5fa8ff' : null;
  const size = opts?.size;
  const dim = size ? `width="${size}" height="${f(size * 1.2)}"` : 'width="100%" height="100%"';
  void saturate;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 240" ${dim} class="ef-portrait ef-portrait--${enemy ? 'enemy' : 'hero'}" role="img" aria-label="${enemy ? 'enemy' : 'hero'} portrait" preserveAspectRatio="xMidYMid slice"><defs>${c.defs.join('')}</defs>${fx}${back2}<g transform="translate(-10 -22) scale(1.1)"><g class="ef-breathe">${back}${bodyS}${faceS}${front}${detail}${eyeS}${wpn}</g></g>${front2}${sparkle}<rect width="200" height="240" fill="${ref(c, 'vig')}"/>${rimCol ? `<rect x="1.5" y="1.5" width="197" height="237" fill="none" stroke="${rimCol}" stroke-opacity=".35" stroke-width="3"/>` : ''}</svg>`;
}

export function heroPortraitSVG(art: HeroArt, opts?: PortraitOpts): string { return build(art, opts, false); }
export function enemyPortraitSVG(art: HeroArt, opts?: PortraitOpts): string { return build(art, opts, true); }
