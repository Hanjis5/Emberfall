// Crisp inline SVG icons. icon(name, size?, color?) -> SVG string (32x32 viewBox, scales to `size` px).
// Colourful icons (gold, gem, energy, elements, factions, star) keep their palette; `color` overrides their main hue.
// Monochrome icons (roles, gear, ui, misc) draw with currentColor (or `color` when given).
import type { Element, Role, FactionId, GearSlot, Rarity } from '../core/types';
import { mix, lighten, shade, uniquePrefix } from './rng';

export type UiIcon = 'camp' | 'heroes' | 'map' | 'summon' | 'shop' | 'settings' | 'quest' | 'admin' | 'mail';
export type MiscIcon = 'star' | 'lock' | 'check' | 'close' | 'plus' | 'chevron';
export type IconName = 'gold' | 'gem' | 'energy' | Element | Role | FactionId | GearSlot | UiIcon | MiscIcon;

export const ELEMENT_COLORS: Record<Element, string> = { ember: '#ff7a2e', tide: '#38b6e8', gale: '#9be0c8', verdant: '#6fd45a', umbra: '#a56bff', radiant: '#ffd86a' };
export const RARITY_COLORS: Record<Rarity, string> = { common: '#a9b0bd', uncommon: '#6fcf7f', rare: '#4f9bff', ultra_rare: '#ffc857' };
export const FACTION_COLORS: Record<FactionId, string> = { cinder_throne: '#e2542b', tidebound: '#2aa3b8', wildroot: '#5aa845', hollow_court: '#8a55c8', dawn_order: '#e6b84a' };

export const ICON_GROUPS: Record<string, IconName[]> = {
  currency: ['gold', 'gem', 'energy', 'star'],
  elements: ['ember', 'tide', 'gale', 'verdant', 'umbra', 'radiant'],
  roles: ['warden', 'striker', 'mystic', 'ranger', 'support'],
  factions: ['cinder_throne', 'tidebound', 'wildroot', 'hollow_court', 'dawn_order'],
  gear: ['weapon', 'helm', 'chest', 'boots', 'ring', 'amulet'],
  ui: ['camp', 'heroes', 'map', 'summon', 'shop', 'settings', 'quest', 'admin', 'mail'],
  misc: ['lock', 'check', 'close', 'plus', 'chevron'],
};
export const ICON_NAMES: IconName[] = Object.values(ICON_GROUPS).flat();

const INK = '#0b0710';
const OL = `stroke="${INK}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"`;
const S = `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
const T = `fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;

function grad(id: string, a: string, b: string, c?: string): string {
  return `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/>${c ? `<stop offset=".5" stop-color="${b}"/><stop offset="1" stop-color="${c}"/>` : `<stop offset="1" stop-color="${b}"/>`}</linearGradient>`;
}

function colourful(name: IconName, u: string, color?: string): string | null {
  const g = `url(#${u}g)`;
  switch (name) {
    case 'gold': {
      const m = color ?? '#f7c948';
      return `<defs>${grad(u + 'g', lighten(m, 0.55), m, shade(m, 0.4))}</defs><circle cx="16" cy="16" r="13" fill="${g}" ${OL}/><circle cx="16" cy="16" r="9.4" fill="none" stroke="${shade(m, 0.45)}" stroke-width="1.6"/><path d="M16 9.5L17.9 14H22.5L18.8 16.9L20.2 21.5L16 18.8L11.8 21.5L13.2 16.9L9.5 14H14.1Z" fill="${lighten(m, 0.5)}" stroke="${shade(m, 0.45)}" stroke-width="1" stroke-linejoin="round"/><path d="M7.6 11A10 10 0 0 1 14 6.4" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="1.8" stroke-linecap="round"/>`;
    }
    case 'gem': {
      const m = color ?? '#59c8ff';
      return `<defs>${grad(u + 'g', lighten(m, 0.6), m, mix(m, '#6a3cff', 0.6))}</defs><path d="M9 5H23L29 12L16 28L3 12Z" fill="${g}" ${OL}/><path d="M3 12H29M9 5L12 12L16 28L20 12L23 5M12 12L16 5L20 12" fill="none" stroke="${INK}" stroke-opacity=".55" stroke-width="1.2" stroke-linejoin="round"/><path d="M9 5L12 12H3Z" fill="#fff" fill-opacity=".45"/><path d="M16 5L12 12H20Z" fill="#fff" fill-opacity=".3"/><path d="M20 12H29L16 28Z" fill="#1a1050" fill-opacity=".28"/>`;
    }
    case 'energy': {
      const m = color ?? '#ffb02e';
      return `<defs>${grad(u + 'g', '#fff4a8', m, '#ff4d1f')}</defs><path d="M18.5 2L6 18H13.5L11 30L26 12H18.2Z" fill="${g}" ${OL}/><path d="M17 6.5L10.5 16H15.5" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/>`;
    }
    case 'star': {
      const m = color ?? '#ffc94a';
      return `<defs>${grad(u + 'g', lighten(m, 0.6), m, shade(m, 0.35))}</defs><path d="M16 2.5L20 11.4L29.5 12.4L22.3 18.8L24.5 28.2L16 23.3L7.5 28.2L9.7 18.8L2.5 12.4L12 11.4Z" fill="${g}" ${OL}/><path d="M16 6.5L18.5 12.4" stroke="#fff" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/>`;
    }
    case 'ember': {
      const m = color ?? ELEMENT_COLORS.ember;
      return `<defs>${grad(u + 'g', '#ffd36b', m, '#c4220f')}</defs><path d="M16 2.5C18.5 8.5 25.5 12 25.5 20.5C25.5 26.5 21.5 29.5 16 29.5C10.5 29.5 6.5 26.5 6.5 20.5C6.5 15.5 10 13.5 11 9C13 11 14 12.5 14.6 14.6C16 10.5 16.5 7 16 2.5Z" fill="${g}" ${OL}/><path d="M16 15.5C18.4 19.5 21.5 20.5 21.5 24C21.5 26.4 19.4 27.6 16 27.6C12.6 27.6 10.5 26.4 10.5 24C10.5 21 14 19.5 16 15.5Z" fill="#fff0a6" stroke="${INK}" stroke-opacity=".5" stroke-width="1"/>`;
    }
    case 'tide': {
      const m = color ?? ELEMENT_COLORS.tide;
      return `<defs>${grad(u + 'g', '#b6f0ff', m, '#1a5aa8')}</defs><path d="M16 2.5C16 2.5 5.5 14 5.5 20.5A10.5 10.5 0 0 0 26.5 20.5C26.5 14 16 2.5 16 2.5Z" fill="${g}" ${OL}/><path d="M9 21Q12.5 17.8 16 21T23 21" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="1.8" stroke-linecap="round"/><path d="M11 25Q14 22.5 16.5 25T22 25" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="1.4" stroke-linecap="round"/><path d="M10.5 15.5Q9.5 18 9.8 20" stroke="#fff" stroke-opacity=".7" stroke-width="1.8" fill="none" stroke-linecap="round"/>`;
    }
    case 'gale': {
      const m = color ?? ELEMENT_COLORS.gale;
      const p = (d: string) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="5.2" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${g}" stroke-width="3" stroke-linecap="round"/>`;
      return `<defs>${grad(u + 'g', '#e8fff6', m, '#2a9e86')}</defs>${p('M4 11H19A4.2 4.2 0 1 0 15 6.8')}${p('M4 17H25A4.2 4.2 0 1 1 21 21.2')}${p('M7 23H14A3.2 3.2 0 1 1 11 26.2')}`;
    }
    case 'verdant': {
      const m = color ?? ELEMENT_COLORS.verdant;
      return `<defs>${grad(u + 'g', '#d6ff9e', m, '#1f7a33')}</defs><path d="M5.5 27C3.5 14 11.5 4.5 27.5 4.5C28.5 20.5 20 28.5 7.5 27.5Z" fill="${g}" ${OL}/><path d="M5.5 27C11 20 16.5 14.5 22.5 9.5M13 19.5L12.5 13M17.5 15L22 16" fill="none" stroke="${INK}" stroke-opacity=".55" stroke-width="1.5" stroke-linecap="round"/><path d="M9 11C12 8 16 7 19 6.8" stroke="#fff" stroke-opacity=".6" stroke-width="1.6" fill="none" stroke-linecap="round"/>`;
    }
    case 'umbra': {
      const m = color ?? ELEMENT_COLORS.umbra;
      return `<defs>${grad(u + 'g', '#e2c6ff', m, '#35106e')}</defs><path d="M20.5 3A13 13 0 1 0 29 22.5A10.8 10.8 0 0 1 20.5 3Z" fill="${g}" ${OL}/><path d="M23.5 6.5L24.6 9.4L27.6 10.4L24.6 11.4L23.5 14.4L22.4 11.4L19.4 10.4L22.4 9.4Z" fill="#fff" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/><circle cx="14" cy="24" r="1.4" fill="#fff" fill-opacity=".7"/>`;
    }
    case 'radiant': {
      const m = color ?? ELEMENT_COLORS.radiant;
      let rays = ''; for (let i = 0; i < 8; i++) rays += `<path d="M16 1.5L18.4 8H13.6Z" transform="rotate(${i * 45} 16 16)"/>`;
      return `<defs>${grad(u + 'g', '#fffbe0', m, '#e08a1a')}</defs><g fill="${m}" ${OL}>${rays}</g><circle cx="16" cy="16" r="7.6" fill="${g}" ${OL}/><circle cx="13.6" cy="13.6" r="2.2" fill="#fff" fill-opacity=".85"/>`;
    }
    case 'cinder_throne': case 'tidebound': case 'wildroot': case 'hollow_court': case 'dawn_order': {
      const m = color ?? FACTION_COLORS[name];
      const sym: Record<string, string> = {
        cinder_throne: `<path d="M9 21L8 11.5L13 15.5L16 8.5L19 15.5L24 11.5L23 21Z" fill="#ffe7a1" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/><path d="M16 12.5C17.4 14.6 18.6 15.4 18.6 17.4C18.6 18.8 17.5 19.6 16 19.6C14.5 19.6 13.4 18.8 13.4 17.4C13.4 16 15 15 16 12.5Z" fill="#e2542b"/>`,
        tidebound: `<g fill="none" stroke="#e8fbff" stroke-width="2.2" stroke-linecap="round"><circle cx="16" cy="9.5" r="2"/><path d="M16 11.5V23M12 14.5H20M8.5 18.5C9.5 24 22.5 24 23.5 18.5M8.5 18.5L7 16.5M23.5 18.5L25 16.5"/></g>`,
        wildroot: `<g fill="none" stroke="#eaffd8" stroke-width="2.2" stroke-linecap="round"><path d="M16 24V14M16 19L11 14.5M16 16.5L21 11.5M11 14.5V9.5M21 11.5V8M11 14.5L8 12.5"/></g><path d="M16 24C12 24 10 26 10 26C13 27 16 26 16 24Z" fill="#9be86a"/>`,
        hollow_court: `<path d="M16 7.5C21 7.5 23.2 11.4 23.2 15.4C23.2 20.6 20 24.5 16 24.5C12 24.5 8.8 20.6 8.8 15.4C8.8 11.4 11 7.5 16 7.5Z" fill="#efe6ff" stroke="${INK}" stroke-width="1.2"/><path d="M11.5 14.5Q13.5 12.8 15 15Q13 17.2 11.5 14.5ZM20.5 14.5Q18.5 12.8 17 15Q19 17.2 20.5 14.5Z" fill="#2a0f4a"/><path d="M13.5 20.5H18.5M15 20.5V23M17 20.5V23" stroke="#2a0f4a" stroke-width="1.2"/>`,
        dawn_order: `<path d="M7 22A9 9 0 0 1 25 22Z" fill="#fff3b8" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/><path d="M16 5V9M8 9L10.6 11.8M24 9L21.4 11.8M4 16H7.5M28 16H24.5" stroke="#fff3b8" stroke-width="2" stroke-linecap="round"/><path d="M5.5 22.5H26.5" stroke="#fff3b8" stroke-width="2.2" stroke-linecap="round"/><path d="M16 14V21M13.5 17H18.5" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`,
      };
      return `<defs>${grad(u + 'g', lighten(m, 0.4), m, shade(m, 0.5))}</defs><path d="M16 2L28 6V15.5C28 22.5 23 27.5 16 30C9 27.5 4 22.5 4 15.5V6Z" fill="${g}" ${OL}/><path d="M16 4.6L25.6 7.8V15.4C25.6 21 21.7 25.2 16 27.4" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="1.2"/>${sym[name]}`;
    }
    default: return null;
  }
}

function mono(name: IconName): string {
  switch (name) {
    case 'warden': return `<path d="M16 3L27 7V15C27 22 22 27 16 29C10 27 5 22 5 15V7Z" ${T}/><path d="M16 9V23M10.5 14.5H21.5" ${S}/>`;
    case 'striker': return `<path d="M6 5L21 20M26 5L11 20" ${S}/><path d="M19 19L24 24M13 19L8 24M17 23L21 27M15 23L11 27" ${S}/><path d="M6 5L9 5.5L5.5 9Z M26 5L23 5.5L26.5 9Z" ${T}/>`;
    case 'mystic': return `<path d="M16 3.5L19.2 12.8L28.5 16L19.2 19.2L16 28.5L12.8 19.2L3.5 16L12.8 12.8Z" ${T}/><circle cx="16" cy="16" r="2.2" fill="currentColor"/><path d="M25 5L26 7.4L28.4 8.4L26 9.4L25 11.8" ${S} stroke-width="1.4"/>`;
    case 'ranger': return `<path d="M8 4C23 8 23 24 8 28" ${S}/><path d="M8 4V28" ${S} stroke-width="1.2" stroke-opacity=".7"/><path d="M3.5 16H27.5" ${S}/><path d="M28 16L22.5 12.4V19.6Z" ${T}/><path d="M3.5 16L6 13.5M3.5 16L6 18.5" ${S} stroke-width="1.5"/>`;
    case 'support': return `<path d="M16 27C5 19 4 11.5 9 8.4C12.5 6.3 15 8.2 16 10.4C17 8.2 19.5 6.3 23 8.4C28 11.5 27 19 16 27Z" ${T}/><path d="M16 13V20M12.5 16.5H19.5" ${S}/>`;
    case 'weapon': return `<path d="M25 4L27.5 4.5L28 7L14 21L11 18Z" ${T}/><path d="M11 18L7 22M9 20L12.5 23.5M7 22L5 27L10 25" ${S}/><path d="M6.5 25.5L4 28" ${S}/>`;
    case 'helm': return `<path d="M6.5 22V14.5C6.5 8.5 10.5 4.5 16 4.5C21.5 4.5 25.5 8.5 25.5 14.5V22L21.5 26H10.5Z" ${T}/><path d="M9.5 15H22.5M16 15V26M16 4.5V9" ${S}/>`;
    case 'chest': return `<path d="M10 4C12 7.5 20 7.5 22 4L27.5 8L25.5 15L22.5 14V27H9.5V14L6.5 15L4.5 8Z" ${T}/><path d="M16 9V27M12.5 18H19.5" ${S} stroke-opacity=".8"/>`;
    case 'boots': return `<path d="M10 4H18V15L26.5 19.5V26H6.5V19.5L10 16.5Z" ${T}/><path d="M6.5 22H26.5M10 9H18" ${S}/>`;
    case 'ring': return `<circle cx="16" cy="19.5" r="8" ${T}/><circle cx="16" cy="19.5" r="4.6" ${S} stroke-width="1.4" stroke-opacity=".7"/><path d="M12 8.5L16 3.5L20 8.5L16 12Z" ${T}/>`;
    case 'amulet': return `<path d="M7 3.5C7 13 11.5 17 16 17C20.5 17 25 13 25 3.5" ${S}/><path d="M16 17.5L21.5 23.5L16 29.5L10.5 23.5Z" ${T}/><circle cx="16" cy="23.5" r="1.8" fill="currentColor"/>`;
    case 'camp': return `<path d="M16 3.5C18.3 8.5 23 10.6 23 16C23 20 20 22.5 16 22.5C12 22.5 9 20 9 16C9 12.5 13 10.5 16 3.5Z" ${T}/><path d="M16 14C17.4 16.4 19 17 19 19C19 20.2 17.8 21 16 21C14.2 21 13 20.2 13 19C13 17.4 15 16.6 16 14Z" fill="currentColor"/><path d="M5 27L27 22M27 27L5 22" ${S}/>`;
    case 'heroes': return `<circle cx="12" cy="10.5" r="4.4" ${T}/><path d="M3.5 27C3.5 19.5 7.5 17 12 17C16.5 17 20.5 19.5 20.5 27Z" ${T}/><path d="M21 6.8A3.6 3.6 0 1 1 22 14M22.5 17.4C26.5 18 28.5 21 28.5 26" ${S}/>`;
    case 'map': return `<path d="M3.5 8.5L11.5 5L20.5 8.5L28.5 5V23.5L20.5 27L11.5 23.5L3.5 27Z" ${T}/><path d="M11.5 5V23.5M20.5 8.5V27" ${S} stroke-opacity=".8"/><path d="M14.5 14.5L17.5 17.5M17.5 14.5L14.5 17.5" ${S} stroke-width="1.6"/>`;
    case 'summon': return `<path d="M12.5 5.5C12.5 1.5 19.5 1.5 19.5 5.5" ${S}/><path d="M10 8H22L20.5 11H11.5Z" ${T}/><path d="M11.5 11H20.5L23 20C23 24 19.8 26.5 16 26.5C12.2 26.5 9 24 9 20Z" ${T}/><path d="M16 14.5C17.3 16.5 18.4 17.5 18.4 19.2C18.4 20.5 17.4 21.2 16 21.2C14.6 21.2 13.6 20.5 13.6 19.2C13.6 17.6 15 16.8 16 14.5Z" fill="currentColor"/><path d="M12 28.5H20" ${S}/>`;
    case 'shop': return `<path d="M7 10H25L27 27H5Z" ${T}/><path d="M11 10V8.5A5 5 0 0 1 21 8.5V10" ${S}/><circle cx="16" cy="19" r="3.6" ${S}/><path d="M16 17.4V20.6" ${S} stroke-width="1.4"/>`;
    case 'settings': {
      let teeth = ''; for (let i = 0; i < 8; i++) teeth += `<rect x="13.6" y="2.6" width="4.8" height="6" rx="1.4" transform="rotate(${i * 45} 16 16)" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>`;
      return `${teeth}<circle cx="16" cy="16" r="8" ${T}/><circle cx="16" cy="16" r="3.2" ${S}/>`;
    }
    case 'mail': return `<rect x="4.5" y="8" width="23" height="16" rx="3" ${T}/><path d="M5.5 10L16 18L26.5 10" ${S}/>`;
    case 'quest': return `<path d="M10.5 5H25.5V22A5 5 0 0 1 20.5 27H7.5A4 4 0 0 0 10.5 23Z" ${T}/><path d="M10.5 5A2.8 2.8 0 0 0 10.5 10.6" ${S}/><path d="M14.5 11H21.5M14.5 15.5H21.5M14.5 20H18.5" ${S}/>`;
    case 'admin': return `<path d="M16 3L27 7V15C27 22 22 27 16 29C10 27 5 22 5 15V7Z" ${T}/><circle cx="16" cy="13.5" r="3.3" ${S}/><path d="M16 16.8V22M16 19.5H19M16 22H18.5" ${S}/>`;
    case 'lock': return `<rect x="6.5" y="14" width="19" height="14" rx="3" ${T}/><path d="M10.5 14V10.5A5.5 5.5 0 0 1 21.5 10.5V14" ${S}/><circle cx="16" cy="21" r="1.8" fill="currentColor"/>`;
    case 'check': return `<path d="M6 17L13 24L26 8" ${S} stroke-width="3.2"/>`;
    case 'close': return `<path d="M8 8L24 24M24 8L8 24" ${S} stroke-width="3"/>`;
    case 'plus': return `<path d="M16 6V26M6 16H26" ${S} stroke-width="3"/>`;
    case 'chevron': return `<path d="M11 6L21 16L11 26" ${S} stroke-width="3"/>`;
    default: return '';
  }
}

export function icon(name: IconName, size = 24, color?: string): string {
  const u = uniquePrefix('i');
  const body = colourful(name, u, color) ?? mono(name);
  const col = color && !colourful(name, u, color) ? ` style="color:${color}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ef-icon ef-icon--${name}" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"${col}>${body}</svg>`;
}
