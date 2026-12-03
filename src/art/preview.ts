// Visual gallery for eyeballing the procedural art. renderGallery() -> HTML string (needs src/ui/theme.css).
import type { HeroArt, Rarity, Element, Role } from '../core/types';
import { heroPortraitSVG, enemyPortraitSVG } from './portrait';
import { heroCardHTML } from './frames';
import { icon, ICON_GROUPS } from './icons';
import { hearthSceneSVG, duskMapSVG, summonRiftSVG, summonRevealClass } from './scenes';

type Sil = HeroArt['silhouette']; type Eye = HeroArt['eyes']; type Wpn = HeroArt['weapon'];
const SIL: Sil[] = ['hood', 'helm', 'horns', 'crown', 'mask', 'wild', 'halo', 'crest'];
const EYE: Eye[] = ['glow', 'slit', 'round', 'visor', 'closed'];
const WPN: Wpn[] = ['sword', 'staff', 'bow', 'axe', 'dagger', 'orb', 'spear', 'tome'];
const PALS: [string, string, string][] = [
  ['#7a2a1e', '#3b2430', '#ff8a3d'], ['#1d5a6e', '#1c3550', '#4fd6e8'], ['#2f6b3a', '#3a3320', '#9be86a'],
  ['#4a2a6e', '#241a38', '#c07bff'], ['#8a6a1e', '#3a2c20', '#ffe08a'], ['#5a2a3e', '#2a1a2a', '#ff5f8f'],
  ['#2a4a7e', '#1a2038', '#8fb4ff'], ['#6a3a1e', '#2e2418', '#ffb347'],
];
const MOTIFS = ['ash moths', 'drowned runes', 'cinder embers', 'tide bubbles', 'thorn leaves', 'dawn stars', 'raven feathers', 'forge sparks'];
const RAR: Rarity[] = ['common', 'uncommon', 'rare', 'ultra_rare'];
const ELS: Element[] = ['ember', 'tide', 'gale', 'verdant', 'umbra', 'radiant'];
const ROLES: Role[] = ['warden', 'striker', 'mystic', 'ranger', 'support'];
const MONO = new Set(['roles', 'gear', 'ui', 'misc']);
const NAMES = ['Kael Ashveil', 'Marrow Tidecaller', 'Sylva Thornwake', 'Vesper Hollow', 'Aurelian Dawn', 'Brannoch', 'Isolde Gale', 'Ravik Emberhand',
  'Nym of the Deep', 'Oakheart', 'Mourn', 'Seraphine', 'Dusk Warden', 'Cinder Queen', 'Pale Fisher', 'Wren', 'Torvald', 'Ysmera', 'Grimshaw', 'Lumen', 'Hexa', 'Embrel', 'Tamsin', 'Orrin'];

export function sampleArt(i: number): HeroArt {
  return {
    seed: 1000 + i * 7919, palette: PALS[i % PALS.length] as [string, string, string],
    silhouette: SIL[i % SIL.length] as Sil, eyes: EYE[(i * 3 + 1) % EYE.length] as Eye,
    motif: MOTIFS[(i * 5) % MOTIFS.length] as string, weapon: WPN[(i * 3 + (i >> 3)) % WPN.length] as Wpn,
  };
}

export function renderGallery(): string {
  const h = (t: string) => `<h2 class="ef-gal-h">${t}</h2>`;
  const cards = Array.from({ length: 24 }, (_, i) => {
    const art = sampleArt(i);
    return heroCardHTML({ name: NAMES[i] as string, rarity: RAR[(i * 5 + (i >> 2)) % 4] as Rarity, element: ELS[i % 6] as Element, role: ROLES[i % 5] as Role, art }, { width: 112, level: 10 + i * 2, stars: 1 + (i % 5) });
  }).join('');
  const rawPortraits = Array.from({ length: 8 }, (_, i) => `<div class="ef-gal-raw">${heroPortraitSVG(sampleArt(40 + i), { rarity: RAR[i % 4] as Rarity })}</div>`).join('');
  const enemies = Array.from({ length: 6 }, (_, i) => `<div class="ef-gal-raw">${enemyPortraitSVG(sampleArt(70 + i * 3))}</div>`).join('');
  const iconRows = Object.entries(ICON_GROUPS).map(([g, names]) => `<div class="ef-gal-icons"><b>${g}</b>${names.map((n) => `<span title="${n}">${icon(n, 34, MONO.has(g) ? '#e9d8b0' : undefined)}</span>`).join('')}</div>`).join('');
  const reveals = RAR.map((r) => `<div class="${summonRevealClass(r)} ef-gal-reveal"><span>${r}</span></div>`).join('');
  return `<div class="ef-gallery">
    ${h('Hero cards (24)')}<div class="ef-gal-grid">${cards}</div>
    ${h('Raw portraits')}<div class="ef-gal-row">${rawPortraits}</div>
    ${h('Enemies')}<div class="ef-gal-row">${enemies}</div>
    ${h('Icons')}${iconRows}
    ${h('Scenes')}<div class="ef-gal-scenes">
      ${[0, 3, 6].map((l) => `<div class="ef-gal-scene">${hearthSceneSVG(l)}<small>hearth lv ${l}</small></div>`).join('')}
      ${[0, 3, 6].map((l) => `<div class="ef-gal-scene">${duskMapSVG(l)}<small>map cleared ${l}</small></div>`).join('')}
      <div class="ef-gal-scene">${summonRiftSVG()}<small>summon rift</small></div></div>
    ${h('Reveal classes')}<div class="ef-gal-row">${reveals}</div>
  </div>`;
}
