// Animated scenes. Pure SVG strings; all animation is CSS classes defined in src/ui/theme.css
// (ef-twinkle, ef-flame-sway, ef-ember, ef-swing, ef-wisp, ef-spin, ef-pulse-ring, ef-flutter ...).
import type { Rarity } from '../core/types';
import { makeRng, mix, lighten, shade, f, uniquePrefix } from './rng';

const INK = '#0b0710';
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

/* ================================================================ Hearth */
export const hearthSeats = [
  { x: 0.2, y: 0.665 }, { x: 0.37, y: 0.8 }, { x: 0.63, y: 0.8 }, { x: 0.8, y: 0.665 },
] as const; // fractions of the scene box where squad portraits can be overlaid (centre points)
export const hearthFire = { x: 0.5, y: 0.7 } as const;

function pines(r: ReturnType<typeof makeRng>, y: number, n: number, col: string, h0: number): string {
  let s = '';
  for (let i = 0; i < n; i++) {
    const x = (i + r.range(0.1, 0.9)) * (390 / n); const h = h0 * r.range(0.7, 1.35); const w = h * 0.34;
    s += `<path d="M${f(x)} ${f(y - h)}L${f(x + w * 0.45)} ${f(y - h * 0.62)}L${f(x + w * 0.25)} ${f(y - h * 0.62)}L${f(x + w * 0.7)} ${f(y - h * 0.28)}L${f(x + w * 0.4)} ${f(y - h * 0.28)}L${f(x + w)} ${f(y)}H${f(x - w)}L${f(x - w * 0.4)} ${f(y - h * 0.28)}L${f(x - w * 0.7)} ${f(y - h * 0.28)}L${f(x - w * 0.25)} ${f(y - h * 0.62)}L${f(x - w * 0.45)} ${f(y - h * 0.62)}Z"/>`;
  }
  return `<g fill="${col}">${s}</g>`;
}

function tent(x: number, y: number, s: number, flip: number, lit: number, col: string, u: string): string {
  return `<g transform="translate(${x} ${y}) scale(${s * flip} ${s})">
    <path d="M-52 0L0 -66L52 0Z" fill="url(#${u}tn)" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M0 -66L52 0H18Z" fill="${lighten(col, 0.1)}" opacity="${f(0.15 + lit * 0.5)}"/>
    <path d="M0 -66L-12 0H14Z" fill="#0a0612" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M0 -66L5 0" stroke="#ffb35a" stroke-width="2" opacity="${f(lit * 0.9)}"/>
    <path d="M0 -66V-82" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M0 -82L16 -77L0 -72Z" fill="#e2542b" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round" class="ef-flag"/>
    <path d="M-30 -22L-52 0M30 -22L52 0" stroke="${INK}" stroke-opacity=".35" stroke-width="2"/>
  </g>`;
}

export function hearthSceneSVG(level: number): string {
  const L = clamp(Math.round(level), 0, 6); const t = L / 6; const u = uniquePrefix('hs');
  const r = makeRng(4242);
  const outer = mix('#a02a12', '#ff7a2a', t); const midc = mix('#d4501c', '#ffb83a', t);
  const inner = mix('#ff8a3d', '#fff0a0', t); const core = mix('#ffc46a', '#ffffff', t);
  const glowCol = mix('#ff5a1f', '#ffc060', t);
  const fs = 0.5 + L * 0.17; // flame scale
  const fx = 195; const fy = 392;
  let stars = '';
  for (let i = 0; i < 70; i++) {
    const x = r.range(4, 386); const y = r.range(4, 250) * (0.4 + r.next() * 0.6) ;
    stars += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r.range(0.5, 1.7))}" class="ef-twinkle" style="animation-delay:${f(r.range(0, 4))}s;animation-duration:${f(r.range(2, 5))}s"/>`;
  }
  const ridge = (y0: number, amp: number, seed: number, col: string, stroke: boolean) => {
    const rr = makeRng(seed); let d = `M0 ${y0}`; let x = 0;
    while (x < 390) { x += rr.range(30, 60); d += `L${f(Math.min(x, 390))} ${f(y0 - rr.range(0, amp))}`; }
    return `<path d="${d}V470H0Z" fill="${col}" ${stroke ? `stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"` : ''}/>`;
  };
  // flame layers (drawn around 0,0 base, pointing up)
  const flame = `<g transform="translate(${fx} ${fy}) scale(${f(fs)})">
    <g class="ef-flame-sway"><path d="M0 0C-34 -4-44 -34-26-66C-22-48-12-44-8-56C-18-86-2-112 6-130C8-100 30-84 28-58C38-66 40-76 38-88C58-62 54-24 34-6C24 0 10 2 0 0Z" fill="${outer}" stroke="${INK}" stroke-width="${f(3 / fs)}" stroke-linejoin="round"/></g>
    <g class="ef-flame-sway ef-flame-sway--b"><path d="M0 -2C-24-4-30-26-16-48C-12-36-6-34-4-42C-10-62 0-82 6-94C8-72 22-62 20-44C28-50 28-58 26-64C38-44 34-16 20-6C14-2 6 0 0-2Z" fill="${midc}"/></g>
    <g class="ef-flame-sway"><path d="M0-3C-14-4-18-18-10-32C-6-24-2-22 0-26C-4-40 2-52 6-58C8-44 16-38 14-28C18-30 18-36 16-40C24-26 20-10 12-5C8-3 4-3 0-3Z" fill="${inner}"/></g>
    <path d="M0-4C-7-5-9-12-4-20C-1-14 3-14 4-20C8-12 6-5 0-4Z" fill="${core}"/>
    ${L >= 5 ? `<g class="ef-flame-sway ef-flame-sway--b"><path d="M-30 -40C-48 -70-20 -96-12 -128C-26 -96 10 -84 6 -60" fill="none" stroke="#9be8ff" stroke-width="${f(3 / fs)}" stroke-linecap="round" opacity=".75"/><path d="M34 -50C54 -78 26 -100 28 -132C46 -104 8 -90 16 -64" fill="none" stroke="#c9a2ff" stroke-width="${f(2.4 / fs)}" stroke-linecap="round" opacity=".7"/></g>` : ''}
  </g>`;
  let embers = '';
  const ne = 6 + L * 3;
  for (let i = 0; i < ne; i++) {
    const sx = fx + r.range(-26, 26) * fs; const dx = r.range(-60, 60); const dy = -r.range(120, 260) - L * 14;
    embers += `<circle cx="${f(sx)}" cy="${fy - 20 * fs}" r="${f(r.range(1.2, 2.8))}" fill="${i % 3 ? '#ffb347' : '#fff0a0'}" class="ef-ember" style="--dx:${f(dx)}px;--dy:${f(dy)}px;animation-duration:${f(r.range(3, 7))}s;animation-delay:${f(r.range(0, 6))}s"/>`;
  }
  const lanterns = L >= 2 ? [[40, 340], [352, 352]].map(([x, y], i) => `<g><path d="M${x} ${y}V${(y as number) + 56}" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${(x as number) - 8} ${y}H${(x as number) + 8}" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><g class="ef-swing-s" style="transform-origin:${x}px ${y}px;animation-delay:${i * 0.8}s"><path d="M${x} ${(y as number) + 2}V${(y as number) + 8}" stroke="${INK}" stroke-width="2"/><rect x="${(x as number) - 5}" y="${(y as number) + 8}" width="10" height="13" rx="3" fill="#ffc46a" stroke="${INK}" stroke-width="2"/><circle cx="${x}" cy="${(y as number) + 14}" r="14" fill="url(#${u}lg)"/></g></g>`).join('') : '';
  const banner = L >= 4 ? `<g transform="translate(300 320)"><path d="M0 40V-34" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M0 -32H28V-6L14 -14L0 -6Z" fill="#c4361f" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round" class="ef-flag"/><path d="M14 -26L18 -20H10Z" fill="#ffc46a"/></g>` : '';
  const aurora = L >= 6 ? `<path d="M0 90C80 40 150 120 230 60S350 70 390 40V0H0Z" fill="url(#${u}au)" opacity=".5" class="ef-aurora"/>` : '';
  const ground = `<path d="M0 372C80 364 150 380 195 378C250 380 320 366 390 374V560H0Z" fill="url(#${u}gr)" stroke="${INK}" stroke-width="3"/>`;
  const stones = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return `<ellipse cx="${f(fx + Math.cos(a) * 46)}" cy="${f(fy + 4 + Math.sin(a) * 13)}" rx="9" ry="6" fill="${i % 2 ? '#4a4660' : '#5a566f'}" stroke="${INK}" stroke-width="2.2"/>`; }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ef-scene ef-scene--hearth" viewBox="0 0 390 560" preserveAspectRatio="xMidYMid slice" role="img" aria-label="The Hearth, fire level ${L}">
  <defs>
    <linearGradient id="${u}sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050816"/><stop offset=".55" stop-color="#14305a"/><stop offset="1" stop-color="${mix('#2a5a78', '#c0703a', t * 0.5)}"/></linearGradient>
    <linearGradient id="${u}gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c3a3e"/><stop offset=".5" stop-color="#0f2226"/><stop offset="1" stop-color="#060d10"/></linearGradient>
    <linearGradient id="${u}tn" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3a3a5c"/><stop offset="1" stop-color="#7a5a4a"/></linearGradient>
    <linearGradient id="${u}au" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#53e0c0" stop-opacity="0"/><stop offset=".4" stop-color="#7a9bff"/><stop offset=".7" stop-color="#c07bff"/><stop offset="1" stop-color="#53e0c0" stop-opacity="0"/></linearGradient>
    <radialGradient id="${u}fg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${glowCol}" stop-opacity="${f(0.45 + t * 0.4)}"/><stop offset=".5" stop-color="${glowCol}" stop-opacity="${f(0.16 + t * 0.14)}"/><stop offset="1" stop-color="${glowCol}" stop-opacity="0"/></radialGradient>
    <radialGradient id="${u}lg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffc46a" stop-opacity=".8"/><stop offset="1" stop-color="#ffc46a" stop-opacity="0"/></radialGradient>
    <radialGradient id="${u}mg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#dfe9ff" stop-opacity=".5"/><stop offset="1" stop-color="#dfe9ff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="390" height="560" fill="url(#${u}sky)"/>
  <g fill="#fff">${stars}</g>${aurora}
  <circle cx="312" cy="82" r="62" fill="url(#${u}mg)"/><circle cx="312" cy="82" r="24" fill="#eef3ff" stroke="${INK}" stroke-width="2.5"/><circle cx="321" cy="76" r="22" fill="#14305a" opacity=".55"/><circle cx="304" cy="90" r="4" fill="#b9c6e6" opacity=".6"/>
  ${ridge(262, 46, 11, '#1e4262', true)}${pines(r, 290, 14, '#17314a', 40)}
  ${ridge(318, 40, 23, '#12283c', true)}${pines(r, 345, 16, '#0d1d2c', 56)}
  <ellipse cx="195" cy="330" rx="260" ry="26" fill="#9bb7d8" opacity=".12"/>
  ${ground}
  <ellipse cx="${fx}" cy="${fy - 40}" rx="${f(150 + L * 26)}" ry="${f(120 + L * 18)}" fill="url(#${u}fg)" class="ef-glow-pulse"/>
  ${tent(66, 392, 1.25, 1, t, '#3a3a5c', u)}${tent(334, 400, 1.05, -1, t, '#3a3a5c', u)}${L >= 3 ? tent(215, 346, 0.62, 1, t, '#3a3a5c', u) : ''}
  ${lanterns}${banner}
  <ellipse cx="${fx}" cy="${fy + 6}" rx="${f(58 + L * 4)}" ry="18" fill="#05080c" opacity=".55"/>
  <path d="M${fx - 40} ${fy + 4}L${fx + 40} ${fy - 6}" stroke="${INK}" stroke-width="12" stroke-linecap="round"/><path d="M${fx - 40} ${fy + 4}L${fx + 40} ${fy - 6}" stroke="#6b4228" stroke-width="7" stroke-linecap="round"/>
  <path d="M${fx + 40} ${fy + 4}L${fx - 40} ${fy - 6}" stroke="${INK}" stroke-width="12" stroke-linecap="round"/><path d="M${fx + 40} ${fy + 4}L${fx - 40} ${fy - 6}" stroke="#7d4f30" stroke-width="7" stroke-linecap="round"/>
  ${stones}${flame}
  <ellipse cx="${fx}" cy="${fy - 2}" rx="${f(24 * fs + 10)}" ry="6" fill="${outer}" opacity=".45"/>
  ${embers}
  <g class="ef-smoke" opacity=".25"><path d="M${fx} ${fy - 130 * fs}C${fx - 30} ${fy - 170 * fs} ${fx + 30} ${fy - 200 * fs} ${fx} ${fy - 250 * fs}" stroke="#bcc7d8" stroke-width="10" fill="none" stroke-linecap="round"/></g>
  <rect width="390" height="560" fill="none"/>
</svg>`;
}

/* ================================================================ Dusk Map */
export interface MapNode { chapter: number; x: number; y: number; xPct: number; yPct: number }
const NODES: [number, number][] = [[92, 548], [276, 452], [112, 356], [282, 262], [104, 168], [226, 78]];
export const mapNodes: MapNode[] = NODES.map(([x, y], i) => ({ chapter: i + 1, x, y, xPct: x / 390, yPct: y / 640 }));

const house = (x: number, y: number, s = 1, lit = false) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-9 0V-9L0 -17L9 -9V0Z" fill="#2a3552" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><path d="M-11 -9L0 -19L11 -9Z" fill="#6a3a2a" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/><rect x="-2.5" y="-7" width="5" height="7" fill="${lit ? '#ffc46a' : '#10162a'}"/></g>`;
const pine = (x: number, y: number, s = 1) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -26L8 -12H3L11 -2H-11L-3 -12H-8Z" fill="#1c4a40" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;

function scenery(ch: number): string {
  const [x, y] = NODES[ch - 1] as [number, number];
  const r = makeRng(900 + ch);
  switch (ch) {
    case 1: return house(x - 46, y - 6, 1.2, true) + house(x + 46, y - 14, 1, true) + house(x - 24, y + 28, 0.9, true) + pine(x + 52, y + 24, 1) + pine(x - 62, y + 20, 0.8);
    case 2: { let s = ''; for (let i = 0; i < 9; i++) s += pine(x + r.range(-64, 64), y + r.range(-34, 40), r.range(0.8, 1.4)); return s; }
    case 3: return `<ellipse cx="${x - 10}" cy="${y + 26}" rx="62" ry="18" fill="#1d6a86" stroke="${INK}" stroke-width="2.4"/><path d="M${x - 50} ${y + 26}q10-6 20 0t20 0t20 0" fill="none" stroke="#8fe1f2" stroke-opacity=".7" stroke-width="1.6"/><path d="M${x + 40} ${y - 6}V${y - 46}M${x + 34} ${y - 46}H${x + 46}L${x + 44} ${y - 56}H${x + 36}Z" fill="#33445f" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>` + [-40, -28, 30].map((d, i) => `<path d="M${x + d} ${y + 22}V${y + 6}" stroke="#4e8a4a" stroke-width="2" /><circle cx="${x + d}" cy="${y + 5 - i}" r="2.4" fill="#7a5a3a"/>`).join('');
    case 4: return [-44, -14, 20, 50].map((d, i) => `<path d="M${x + d - 6} ${y + 20}V${y - 10 - i * 4}L${x + d + 6} ${y - 18 - i * 3}V${y + 20}Z" fill="#4a5470" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>`).join('') + `<path d="M${x - 20} ${y + 24}Q${x} ${y - 36} ${x + 20} ${y + 24}" fill="none" stroke="${INK}" stroke-width="7" opacity=".9"/><path d="M${x - 20} ${y + 24}Q${x} ${y - 36} ${x + 20} ${y + 24}" fill="none" stroke="#5a6684" stroke-width="3.6"/>`;
    case 5: return `<path d="M${x - 58} ${y + 26}V${y - 16}L${x - 48} ${y - 36}L${x - 38} ${y - 16}V${y}H${x - 14}V${y - 30}L${x - 2} ${y - 56}L${x + 10} ${y - 30}V${y}H${x + 34}V${y - 20}L${x + 44} ${y - 40}L${x + 54} ${y - 20}V${y + 26}Z" fill="#2a1f3c" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>` + [[-48, -22], [-2, -34], [44, -26]].map(([dx, dy]) => `<path d="M${x + (dx as number) - 2} ${y + (dy as number)}h4v8h-4Z" fill="#c07bff"/>`).join('');
    default: return `<path d="M${x - 80} ${y + 34}L${x - 30} ${y - 40}L${x - 10} ${y - 14}L${x + 14} ${y - 64}L${x + 50} ${y - 6}L${x + 84} ${y + 34}Z" fill="#2b1620" stroke="${INK}" stroke-width="2.8" stroke-linejoin="round"/><path d="M${x + 14} ${y - 64}L${x + 6} ${y - 40}L${x + 20} ${y - 34}L${x + 12} ${y - 14}" fill="none" stroke="#ff7a2a" stroke-width="3" stroke-linecap="round"/><path d="M${x + 4} ${y - 62}L${x + 24} ${y - 62}L${x + 14} ${y - 76}Z" fill="#ff9a3a" opacity=".9" class="ef-flame-sway"/>`;
  }
}

export function duskMapSVG(clearedChapters: number): string {
  const cleared = clamp(Math.round(clearedChapters), 0, 6); const u = uniquePrefix('dm');
  const r = makeRng(77);
  let stars = ''; for (let i = 0; i < 40; i++) stars += `<circle cx="${f(r.range(4, 386))}" cy="${f(r.range(4, 636))}" r="${f(r.range(0.5, 1.4))}" class="ef-twinkle" style="animation-delay:${f(r.range(0, 4))}s"/>`;
  // mountains along the top and sides for depth
  let mnts = ''; for (let i = 0; i < 9; i++) { const x = i * 48 + r.range(-10, 10); const h = r.range(30, 70); mnts += `<path d="M${f(x - 40)} 90L${f(x)} ${f(90 - h)}L${f(x + 40)} 90Z"/>`; }
  const pathD = (i: number) => { const [x1, y1] = NODES[i] as [number, number]; const [x2, y2] = NODES[i + 1] as [number, number]; const my = (y1 + y2) / 2; return `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}`; };
  let paths = '';
  for (let i = 0; i < 5; i++) {
    const lit = i + 1 < cleared + 1 && i + 1 <= cleared; // segment i->i+1 lit when chapter i+1 cleared
    const dd = pathD(i);
    paths += lit
      ? `<path d="${dd}" fill="none" stroke="${INK}" stroke-width="9" stroke-linecap="round"/><path d="${dd}" fill="none" stroke="#ffb347" stroke-width="5.5" stroke-linecap="round" class="ef-path-glow"/><path d="${dd}" fill="none" stroke="#fff0a0" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="2 10"/>`
      : `<path d="${dd}" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round" opacity=".8"/><path d="${dd}" fill="none" stroke="#3c4a66" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="3 9"/>`;
  }
  let regions = ''; let fogs = ''; let nodes = ''; let embers = '';
  NODES.forEach(([x, y], i) => {
    const ch = i + 1; const done = ch <= cleared; const cur = ch === cleared + 1;
    regions += `<g opacity="${done ? 1 : cur ? 0.8 : 0.55}">${scenery(ch)}</g>`;
    if (done) {
      regions += `<circle cx="${x}" cy="${y}" r="110" fill="url(#${u}lit)" class="ef-glow-pulse" style="animation-delay:${ch * 0.4}s"/>`;
      for (let k = 0; k < 4; k++) embers += `<circle cx="${f(x + r.range(-40, 40))}" cy="${y - 10}" r="1.8" fill="#ffc46a" class="ef-ember" style="--dx:${f(r.range(-14, 14))}px;--dy:-${f(r.range(50, 100))}px;animation-duration:${f(r.range(3, 6))}s;animation-delay:${f(r.range(0, 5))}s"/>`;
    } else fogs += `<circle cx="${x}" cy="${y}" r="${cur ? 105 : 130}" fill="url(#${u}fog)" opacity="${cur ? 0.55 : 0.95}"/>`;
    const ring = done ? '#ffc94a' : cur ? '#ff9a3a' : '#4a5470'; const fill = done ? `url(#${u}gold)` : cur ? `url(#${u}cur)` : '#1a2236';
    nodes += `<g class="ef-map-node ${done ? 'is-cleared' : cur ? 'is-current' : 'is-locked'}" data-chapter="${ch}" transform="translate(${x} ${y})">
      ${cur ? `<circle r="30" fill="none" stroke="#ff9a3a" stroke-width="3" class="ef-pulse-ring"/><circle r="30" fill="none" stroke="#ffd36b" stroke-width="2" class="ef-pulse-ring" style="animation-delay:1s"/>` : ''}
      <circle r="22" fill="${INK}" opacity=".6" transform="translate(0 3)"/>
      <path d="M0 -24L21 -12V12L0 24L-21 12V-12Z" fill="${fill}" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/>
      <path d="M0 -19L17 -9.5V9.5L0 19L-17 9.5V-9.5Z" fill="none" stroke="${ring}" stroke-width="2.2" stroke-linejoin="round"/>
      ${done || cur ? `<text y="7" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="20" fill="${done ? '#3a1d05' : '#fff1d0'}" stroke="${done ? 'none' : INK}" stroke-width="3" paint-order="stroke">${ch}</text>` : `<path d="M-5 -1V-5A5 5 0 0 1 5 -5V-1M-7 -1H7V9H-7Z" fill="#7d86a0" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round" transform="translate(0 0)"/>`}
      ${done ? `<path d="M-8 -26Q0 -34 8 -26" fill="none" stroke="#fff0a0" stroke-width="2" stroke-linecap="round"/>` : ''}
    </g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ef-scene ef-scene--map" viewBox="0 0 390 640" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Dusk Map, ${cleared} of 6 chapters cleared">
  <defs>
    <linearGradient id="${u}bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a1226"/><stop offset=".5" stop-color="#14304a"/><stop offset="1" stop-color="#0e2230"/></linearGradient>
    <radialGradient id="${u}lit" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffb347" stop-opacity=".55"/><stop offset=".6" stop-color="#ff8a3d" stop-opacity=".18"/><stop offset="1" stop-color="#ff8a3d" stop-opacity="0"/></radialGradient>
    <radialGradient id="${u}fog" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#050912" stop-opacity=".9"/><stop offset=".65" stop-color="#050912" stop-opacity=".75"/><stop offset="1" stop-color="#050912" stop-opacity="0"/></radialGradient>
    <linearGradient id="${u}gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".5" stop-color="#f2b13a"/><stop offset="1" stop-color="#a85a12"/></linearGradient>
    <linearGradient id="${u}cur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9a3a"/><stop offset="1" stop-color="#7a2a14"/></linearGradient>
    <linearGradient id="${u}rv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a6a8a"/><stop offset="1" stop-color="#1a4a6a"/></linearGradient>
  </defs>
  <rect width="390" height="640" fill="url(#${u}bg)"/>
  <g fill="#fff" opacity=".8">${stars}</g>
  <g fill="#0e1c30" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round">${mnts}</g>
  <path d="M-10 600C90 560 40 500 170 490C300 480 250 400 330 360C390 330 330 280 400 250V640H-10Z" fill="#12303a" opacity=".55"/>
  <path d="M246 20C214 90 330 130 292 200C262 252 160 250 170 330C176 394 250 400 232 470C220 520 150 560 180 640" fill="none" stroke="${INK}" stroke-width="16" stroke-linecap="round" opacity=".5"/>
  <path d="M246 20C214 90 330 130 292 200C262 252 160 250 170 330C176 394 250 400 232 470C220 520 150 560 180 640" fill="none" stroke="url(#${u}rv)" stroke-width="10" stroke-linecap="round" opacity=".6"/>
  ${paths}${regions}${fogs}${embers}${nodes}
  <g transform="translate(340 596)" opacity=".7"><circle r="18" fill="none" stroke="#c9a96a" stroke-width="1.6"/><path d="M0 -18L4 0L0 18L-4 0Z M-18 0L0 -4L18 0L0 4Z" fill="#c9a96a" stroke="${INK}" stroke-width="1"/></g>
  <rect width="390" height="640" fill="none" stroke="${INK}" stroke-width="6"/>
</svg>`;
}

/* ================================================================ Summon Rift */
export function summonRevealClass(rarity: Rarity): string {
  return `ef-reveal ef-reveal--${rarity}`; // common: white-grey, uncommon: green, rare: blue, ultra_rare: prismatic gold
}

export function summonRiftSVG(): string {
  const u = uniquePrefix('sr'); const r = makeRng(99);
  let stars = ''; for (let i = 0; i < 50; i++) stars += `<circle cx="${f(r.range(4, 386))}" cy="${f(r.range(4, 420))}" r="${f(r.range(0.5, 1.5))}" class="ef-twinkle" style="animation-delay:${f(r.range(0, 4))}s"/>`;
  let wisps = '';
  for (let i = 0; i < 10; i++) {
    const x = 195 + r.range(-90, 90); const y = 470 + r.range(-10, 20);
    wisps += `<g class="ef-wisp" style="--dx:${f(r.range(-30, 30))}px;animation-delay:${f(i * 0.55)}s;animation-duration:${f(r.range(4.5, 7))}s"><circle cx="${f(x)}" cy="${f(y)}" r="${f(r.range(3, 6))}" fill="url(#${u}ws)"/><path d="M${f(x)} ${f(y + 4)}q-4 14 2 26" stroke="#c7b6ff" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".5"/></g>`;
  }
  let runes = ''; for (let i = 0; i < 16; i++) { const a = (i / 16) * 360; runes += `<path d="M0 -104v-9M-3 -108h6" transform="rotate(${a})" stroke="#c7b6ff" stroke-width="2" stroke-linecap="round"/>`; }
  let cracks = ''; for (let i = 0; i < 7; i++) { const a = r.range(0, 360); cracks += `<path d="M0 0L${f(r.range(20, 34))} ${f(r.range(-8, 8))}L${f(r.range(50, 70))} ${f(r.range(-14, 14))}L${f(r.range(80, 96))} ${f(r.range(-20, 20))}" transform="rotate(${f(a)})" fill="none" stroke="#e9dcff" stroke-width="${f(r.range(1.2, 2.4))}" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/>`; }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ef-scene ef-scene--rift" viewBox="0 0 390 560" preserveAspectRatio="xMidYMid slice" role="img" aria-label="The Lantern Rift">
  <defs>
    <radialGradient id="${u}bg" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#3a1c6e"/><stop offset=".5" stop-color="#150a34"/><stop offset="1" stop-color="#05030c"/></radialGradient>
    <radialGradient id="${u}rift" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" /><stop offset=".25" stop-color="#d9c2ff"/><stop offset=".6" stop-color="#7a45e0" stop-opacity=".7"/><stop offset="1" stop-color="#4a20a0" stop-opacity="0"/></radialGradient>
    <radialGradient id="${u}lg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffd27a" stop-opacity=".95"/><stop offset=".5" stop-color="#ff9a3a" stop-opacity=".35"/><stop offset="1" stop-color="#ff9a3a" stop-opacity="0"/></radialGradient>
    <radialGradient id="${u}ws" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#c7b6ff" stop-opacity=".8"/><stop offset="1" stop-color="#8a6aff" stop-opacity="0"/></radialGradient>
    <linearGradient id="${u}gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9a8"/><stop offset=".5" stop-color="#ffb347"/><stop offset="1" stop-color="#c4501c"/></linearGradient>
    <linearGradient id="${u}br" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6a4a2a"/><stop offset=".5" stop-color="#e0b060"/><stop offset="1" stop-color="#6a4a2a"/></linearGradient>
  </defs>
  <rect width="390" height="560" fill="url(#${u}bg)"/><g fill="#fff" opacity=".85">${stars}</g>
  <g transform="translate(195 250)"><ellipse rx="150" ry="190" fill="url(#${u}rift)" class="ef-glow-pulse"/><g class="ef-spin"><ellipse rx="96" ry="150" fill="none" stroke="#b79cff" stroke-width="3" stroke-dasharray="14 10" opacity=".75"/></g><g class="ef-spin-rev"><ellipse rx="70" ry="118" fill="none" stroke="#e9dcff" stroke-width="2" stroke-dasharray="3 9" opacity=".8"/></g><ellipse rx="44" ry="84" fill="#fff" opacity=".18" class="ef-glow-pulse"/>${cracks}</g>
  <g transform="translate(195 480)"><ellipse rx="118" ry="34" fill="#05030c" opacity=".7"/><g transform="scale(1 .3)"><circle r="108" fill="none" stroke="${INK}" stroke-width="9"/><circle r="108" fill="none" stroke="#8a6aff" stroke-width="4" opacity=".9"/><g class="ef-spin">${runes}</g><circle r="80" fill="none" stroke="#c7b6ff" stroke-width="2" stroke-dasharray="6 8" opacity=".7"/></g><ellipse rx="100" ry="28" fill="url(#${u}ws)" opacity=".35" class="ef-glow-pulse"/></g>
  ${wisps}
  <g class="ef-swing" style="transform-origin:195px 0px">
    <path d="M195 0V140" stroke="${INK}" stroke-width="9" stroke-linecap="round"/><path d="M195 0V140" stroke="#6a5a4a" stroke-width="4.4" stroke-dasharray="7 4" stroke-linecap="round"/>
    <circle cx="195" cy="240" r="96" fill="url(#${u}lg)" class="ef-glow-pulse"/>
    <path d="M175 146Q195 118 215 146L222 164H168Z" fill="url(#${u}br)" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <circle cx="195" cy="138" r="8" fill="none" stroke="${INK}" stroke-width="5"/><circle cx="195" cy="138" r="8" fill="none" stroke="#e0b060" stroke-width="2.4"/>
    <path d="M168 164H222L234 196L238 276Q238 304 214 316H176Q152 304 152 276L156 196Z" fill="url(#${u}gl)" fill-opacity=".92" stroke="${INK}" stroke-width="4.4" stroke-linejoin="round"/>
    <path d="M195 164V316M174 164L170 316M216 164L220 316" stroke="${INK}" stroke-width="3.2" opacity=".85"/>
    <path d="M168 164L156 196M222 164L234 196" stroke="${INK}" stroke-width="3.2"/>
    <g class="ef-flame-sway"><path d="M195 296C170 292 168 262 186 244C188 254 192 256 196 250C194 236 204 226 206 214C220 232 226 252 218 272C222 270 224 266 224 262C230 276 220 294 195 296Z" fill="#ff7a1a" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/><path d="M195 292C182 290 180 272 192 258C194 266 198 268 200 262C206 272 208 284 195 292Z" fill="#ffd36b"/><path d="M195 288C189 287 189 279 195 270C201 279 201 287 195 288Z" fill="#fff8d0"/></g>
    <path d="M160 214L164 292" stroke="#fff" stroke-opacity=".5" stroke-width="3" stroke-linecap="round"/>
    <path d="M154 300H236L228 322Q222 330 214 330H176Q168 330 162 322Z" fill="url(#${u}br)" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
    <path d="M195 330L186 350H204Z" fill="#e0b060" stroke="${INK}" stroke-width="3.4" stroke-linejoin="round"/><circle cx="195" cy="356" r="5" fill="#e0b060" stroke="${INK}" stroke-width="3"/>
  </g>
</svg>`;
}
