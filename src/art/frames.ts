/*
 * Rarity frames + hero card. Needs src/ui/theme.css (all animation lives there).
 *
 * heroCardHTML(def, opts) -> HTML. Class names (BEM-ish, prefix ef-):
 *   .ef-card                      root, aspect 5:7, font-size = width/10 (so 1em scales)
 *   .ef-r-common|uncommon|rare|ultra_rare   rarity modifier (frame colours, glow, ultra = animated prismatic flame ring)
 *   .ef-el-<element>              element tint (--ef-el CSS var available on root)
 *   .ef-card--locked / --selected / --dim / --mini  state modifiers
 *   .ef-card__art                 portrait SVG slot
 *   .ef-card__shine               glossy sweep overlay (animated on rare+)
 *   .ef-card__element / __role    round badges holding an icon
 *   .ef-card__level[data-slot="level"]   "Lv N" slot   (update textContent)
 *   .ef-card__stars[data-slot="stars"]   star row slot (innerHTML = starRowHTML(n))
 *   .ef-card__name                name plate
 *   .ef-frame                     rarity frame SVG overlay (rarityFrameSVG)
 */
import type { Rarity, Element, Role, HeroArt } from '../core/types';
import { thumbUrl } from './sprites';
import { icon, ELEMENT_COLORS } from './icons';
import { uniquePrefix } from './rng';

export interface CardDef { id?: string; name: string; rarity: Rarity; element: Element; role: Role; art: HeroArt }
export interface CardOpts {
  width?: number; level?: number; stars?: number; maxStars?: number;
  locked?: boolean; selected?: boolean; dim?: boolean; mini?: boolean; className?: string; hideName?: boolean;
  /** Cheap grid card: flat border, no SVG frame, no filters or animation. Use in every list/grid. */
  lite?: boolean;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export const RARITY_LABEL: Record<Rarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', ultra_rare: 'Ultra Rare' };

export function starRowHTML(stars: number, max = 5, size = 14): string {
  let s = '';
  for (let i = 0; i < max; i++) s += `<span class="ef-star${i < stars ? ' is-on' : ''}">${icon('star', size)}</span>`;
  return s;
}

/** Frame overlay for a 140x196 card (5:7). Border band is a hole-punched path so the portrait shows through. */
export function rarityFrameSVG(rarity: Rarity): string {
  const u = uniquePrefix('fr');
  const band = 'M13 1H127A12 12 0 0 1 139 13V183A12 12 0 0 1 127 195H13A12 12 0 0 1 1 183V13A12 12 0 0 1 13 1ZM14 7A7 7 0 0 0 7 14V182A7 7 0 0 0 14 189H126A7 7 0 0 0 133 182V14A7 7 0 0 0 126 7Z';
  const g = (stops: string[]) => `<linearGradient id="${u}b" x1="0" y1="0" x2="1" y2="1">${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
  const rivets = (col: string) => [[10, 10], [130, 10], [10, 186], [130, 186]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="${col}" stroke="#0b0710" stroke-width="1.4"/><circle cx="${(x as number) - 0.8}" cy="${(y as number) - 0.8}" r="0.9" fill="#fff" opacity=".8"/>`).join('');
  const ink = `<path d="M13 .5H127A12.5 12.5 0 0 1 139.5 13V183A12.5 12.5 0 0 1 127 195.5H13A12.5 12.5 0 0 1 .5 183V13A12.5 12.5 0 0 1 13 .5Z" fill="none" stroke="#0b0710" stroke-width="1.6"/><path d="M14 7.5A6.5 6.5 0 0 0 7.5 14V182A6.5 6.5 0 0 0 14 188.5H126A6.5 6.5 0 0 0 132.5 182V14A6.5 6.5 0 0 0 126 7.5Z" fill="none" stroke="#0b0710" stroke-width="1.6"/>`;
  let defs = ''; let body = '';
  if (rarity === 'common') {
    defs = g(['#cfd5de', '#7d8593', '#3b414d']);
    body = `<path d="${band}" fill-rule="evenodd" fill="url(#${u}b)"/>${ink}<path d="M20 4H120" stroke="#fff" stroke-opacity=".5" stroke-width="1"/>${rivets('#aab2bf')}`;
  } else if (rarity === 'uncommon') {
    defs = g(['#e9b878', '#a2662e', '#5a3417']);
    const leaf = (tx: string) => `<g transform="${tx}"><path d="M0 0C8-2 14 3 16 10C8 12 2 8 0 0Z" fill="#6fcf7f" stroke="#0b0710" stroke-width="1.3"/><path d="M1 1L13 9" stroke="#0b0710" stroke-opacity=".5" stroke-width="1"/><path d="M0 0C2 8-1 14-8 17C-10 9-6 3 0 0Z" fill="#3f9d55" stroke="#0b0710" stroke-width="1.3"/></g>`;
    body = `<path d="${band}" fill-rule="evenodd" fill="url(#${u}b)"/>${ink}<path d="M20 4H120M20 192H120" stroke="#6fcf7f" stroke-opacity=".7" stroke-width="1"/>${leaf('translate(4 4)')}${leaf('translate(136 4) scale(-1 1)')}${leaf('translate(4 192) scale(1 -1)')}${leaf('translate(136 192) scale(-1 -1)')}`;
  } else if (rarity === 'rare') {
    defs = g(['#a9d4ff', '#2f6fe0', '#14307a']);
    const gem = (x: number, y: number, r: number) => `<path d="M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z" fill="#8fd0ff" stroke="#0b0710" stroke-width="1.4"/><path d="M${x} ${y - r}L${x - r * 0.1} ${y}L${x - r} ${y}Z" fill="#fff" opacity=".8"/>`;
    body = `<path d="${band}" fill-rule="evenodd" fill="url(#${u}b)"/>${ink}<path d="M14 9H126" stroke="#bfe3ff" stroke-opacity=".8" stroke-width="1"/>${gem(10, 10, 6)}${gem(130, 10, 6)}${gem(10, 186, 6)}${gem(130, 186, 6)}${gem(70, 4, 4.5)}${gem(70, 192, 4.5)}`;
  } else {
    defs = g(['#fff1b8', '#f2b13a', '#a85a12', '#f2b13a', '#fff1b8']);
    const flame = (x: number, y: number, s: number, cls: string, rot = 0) => `<g class="ef-flame ${cls}" style="transform-origin:${x}px ${y}px"><path transform="translate(${x} ${y}) rotate(${rot}) scale(${s})" d="M0 0C-6-6-5-14-1-22C0-16 3-14 4-8C6-12 6-18 4-24C12-18 14-6 9 0Z" fill="#ff7a1a" stroke="#0b0710" stroke-width="1.3"/><path transform="translate(${x} ${y}) rotate(${rot}) scale(${s * 0.55})" d="M0 0C-5-5-4-11 0-17C3-12 6-8 6 0Z" fill="#ffe07a"/></g>`;
    body = `<path d="${band}" fill-rule="evenodd" fill="url(#${u}b)"/>${ink}${flame(14, 8, 1.15, 'ef-flame--a', -18)}${flame(126, 8, 1.15, 'ef-flame--b', 18)}${flame(40, 3, 0.8, 'ef-flame--b')}${flame(100, 3, 0.8, 'ef-flame--a')}${flame(70, 3, 1.3, 'ef-flame--c')}${flame(8, 100, 0.8, 'ef-flame--c', -90)}${flame(132, 100, 0.8, 'ef-flame--a', 90)}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ef-frame ef-frame--${rarity}" viewBox="0 0 140 196" preserveAspectRatio="none" style="overflow:visible" aria-hidden="true"><defs>${defs}</defs>${body}</svg>`;
}

const LITE_STARS = (n: number, max: number) => '\u2605'.repeat(Math.min(n, max)) + `<i>${'\u2605'.repeat(Math.max(0, max - n))}</i>`;

/** Card art <img>; a missing thumbnail just leaves the dark card background. */
function artImg(def: CardDef, size: 'sm' | 'lg'): string {
  return def.id ? `<img class="ef-card__img" src="${thumbUrl('player', def.id, size)}" alt="" draggable="false" decoding="async" loading="lazy">` : '';
}

export function heroCardHTML(def: CardDef, opts: CardOpts = {}): string {
  const w = opts.width ?? 120;
  const mods = [opts.locked && 'ef-card--locked', opts.selected && 'ef-card--selected', opts.dim && 'ef-card--dim', opts.mini && 'ef-card--mini', opts.lite && 'ef-card--lite', opts.className].filter(Boolean).join(' ');
  const lvl = opts.level !== undefined ? `Lv ${opts.level}` : '';
  const root = `<div class="ef-card ef-r-${def.rarity} ef-el-${def.element} ${mods}" style="--ef-w:${w}px;--ef-el:${ELEMENT_COLORS[def.element]};width:${w}px;font-size:${w / 10}px" data-rarity="${def.rarity}">`;
  if (opts.lite) {
    return root + artImg(def, 'sm') +
      `<span class="ef-card__badge ef-card__element" title="${def.element}">${icon(def.element, 64)}</span>` +
      (lvl ? `<span class="ef-card__level">${lvl}</span>` : '') +
      (opts.hideName ? '' : `<span class="ef-card__name">${esc(def.name)}</span>`) +
      (opts.stars !== undefined ? `<span class="ef-card__stars">${LITE_STARS(opts.stars, opts.maxStars ?? 5)}</span>` : '') +
      (opts.locked ? `<span class="ef-card__lock">${icon('lock', 64)}</span>` : '') + `</div>`;
  }
  const stars = opts.stars !== undefined ? starRowHTML(opts.stars, opts.maxStars ?? 5, 14) : '';
  return root +
    `<div class="ef-card__art">${artImg(def, w > 110 ? 'lg' : 'sm')}</div>` +
    `<div class="ef-card__shine"></div>` +
    `<div class="ef-card__badge ef-card__element" title="${def.element}">${icon(def.element, 64)}</div>` +
    `<div class="ef-card__badge ef-card__role" title="${def.role}">${icon(def.role, 64)}</div>` +
    `<div class="ef-card__level" data-slot="level">${lvl}</div>` +
    (opts.hideName ? '' : `<div class="ef-card__name">${esc(def.name)}</div>`) +
    `<div class="ef-card__stars" data-slot="stars">${stars}</div>` +
    `<div class="ef-card__frame">${rarityFrameSVG(def.rarity)}</div>` +
    (opts.locked ? `<div class="ef-card__lock">${icon('lock', 64)}</div>` : '') +
    `</div>`;
}
