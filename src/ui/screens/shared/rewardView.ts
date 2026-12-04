// Reward chips / lists with icons, shared by campaign, battle, quests, shop.
import type { Rarity, RewardItem } from '../../../core/types';
import { icon, RARITY_COLORS } from '../../../art/icons';
import type { ContentPack } from '../../../core/content';
import { esc, fmt, injectStyles } from './ui';

const shardIcon = (size: number) =>
  `<svg class="ef-icon" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3L26 13L21 29H11L6 13Z" fill="#7fe3d4" stroke="#0b0710" stroke-width="1.8" stroke-linejoin="round"/><path d="M16 3L13 13L11 29M16 3L19 13L21 29M6 13H26" fill="none" stroke="#0b0710" stroke-opacity=".5" stroke-width="1.2"/><path d="M13 13L16 3L19 13Z" fill="#fff" fill-opacity=".55"/></svg>`;
const xpIcon = (size: number) =>
  `<svg class="ef-icon" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12.5" fill="#3aa0e8" stroke="#0b0710" stroke-width="1.8"/><text x="16" y="21" text-anchor="middle" font-family="Georgia,serif" font-weight="800" font-size="13" fill="#e8f6ff" stroke="#0b0710" stroke-width=".6">XP</text></svg>`;
const dustIcon = (size: number) =>
  `<svg class="ef-icon" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><path d="M6 24L12 10L18 20L22 14L27 24Z" fill="#d9a45a" stroke="#0b0710" stroke-width="1.8" stroke-linejoin="round"/><circle cx="9" cy="8" r="1.6" fill="#ffe29a"/><circle cx="24" cy="8" r="1.2" fill="#ffe29a"/><circle cx="17" cy="6" r="1.2" fill="#ffe29a"/></svg>`;
const scrollIcon = (tier: 'standard' | 'premium', size: number) => {
  const c = tier === 'premium' ? '#c7a0ff' : '#e9d9a8';
  return `<svg class="ef-icon" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><rect x="6" y="6" width="20" height="20" rx="4" fill="${c}" stroke="#0b0710" stroke-width="1.8"/><path d="M6 10H26M6 22H26" stroke="#0b0710" stroke-opacity=".5" stroke-width="1.4"/><path d="M16 11.5L17.6 15.2L21.5 15.5L18.5 18L19.4 21.8L16 19.8L12.6 21.8L13.5 18L10.5 15.5L14.4 15.2Z" fill="${tier === 'premium' ? '#6a3aff' : '#b0842a'}"/></svg>`;
};

let heroLookup: (id: string) => { name: string; rarity: Rarity } | undefined = () => undefined;
export function bindContent(c: ContentPack): void { heroLookup = (id) => c.heroes.find((h) => h.id === id); }

export interface Visual { iconHTML: string; label: string; sub?: string; rarity?: Rarity }

export function visualOf(it: RewardItem, size = 22): Visual {
  switch (it.kind) {
    case 'gold': return { iconHTML: icon('gold', size), label: fmt(it.amount), sub: 'Gold' };
    case 'diamonds': return { iconHTML: icon('gem', size), label: fmt(it.amount), sub: 'Diamonds' };
    case 'energy': return { iconHTML: icon('energy', size), label: fmt(it.amount), sub: 'Energy' };
    case 'hero_xp': return { iconHTML: xpIcon(size), label: fmt(it.amount), sub: 'Hero XP' };
    case 'shards': return { iconHTML: shardIcon(size), label: fmt(it.amount), sub: 'Shards' };
    case 'dust': return { iconHTML: dustIcon(size), label: fmt(it.amount), sub: 'Gear Dust' };
    case 'gear_set': return { iconHTML: icon('weapon', size, RARITY_COLORS[it.rarity]), label: it.rarity.replace('_', ' '), sub: `${it.set.replace(/_/g, ' ')} gear`, rarity: it.rarity };
    case 'summon_scroll': return { iconHTML: scrollIcon(it.tier, size), label: `${fmt(it.amount)}`, sub: it.tier === 'premium' ? 'Premium Scroll' : 'Standard Scroll' };
    case 'gear': return { iconHTML: icon(it.slot, size, RARITY_COLORS[it.rarity]), label: it.rarity.replace('_', ' '), sub: `${it.slot} gear`, rarity: it.rarity };
    case 'hero': { const d = heroLookup(it.defId); return { iconHTML: icon('heroes', size), label: d?.name ?? 'Hero', sub: 'New hero', rarity: d?.rarity }; }
  }
}

export function chipHTML(it: RewardItem, size = 20): string {
  const v = visualOf(it, size);
  return `<span class="efx-chip${v.rarity ? ` efx-chip--${v.rarity}` : ''}" title="${esc(v.sub ?? '')}">${v.iconHTML}<span class="efx-chip__n">${esc(v.label)}</span></span>`;
}
export const chipsHTML = (items: RewardItem[], size = 20): string => `<span class="efx-chips">${items.map((i) => chipHTML(i, size)).join('')}</span>`;

/** Larger tiles (icon over amount + caption) used for result screens. */
export function tilesHTML(items: RewardItem[]): string {
  return `<div class="efx-tiles">${items.map((it, i) => {
    const v = visualOf(it, 34);
    return `<div class="efx-tile${v.rarity ? ` efx-tile--${v.rarity}` : ''} ef-pop-in" style="animation-delay:${i * 70}ms">${v.iconHTML}<b>${esc(v.label)}</b><small>${esc(v.sub ?? '')}</small></div>`;
  }).join('')}</div>`;
}

injectStyles('efx-shared-css', `
.efx-chips { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.efx-chip { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px 0 4px; border-radius: 999px; background: rgba(0,0,0,.45); border: 1px solid var(--ef-line-soft); font-size: 12px; font-weight: 800; color: var(--ef-gold-hi); font-variant-numeric: tabular-nums; text-transform: capitalize; }
.efx-chip--rare { border-color: var(--ef-rare); } .efx-chip--ultra_rare { border-color: var(--ef-ultra_rare); box-shadow: 0 0 8px rgba(255,200,87,.5); } .efx-chip--uncommon { border-color: var(--ef-uncommon); }
.efx-tiles { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.efx-tile { flex: 0 1 92px; min-width: 76px; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px 6px 8px; border-radius: 12px; background: linear-gradient(180deg, rgba(30,46,80,.8), rgba(8,14,28,.85)); border: 1px solid var(--ef-line); text-align: center; }
.efx-tile b { font-size: 15px; color: var(--ef-gold-hi); font-variant-numeric: tabular-nums; text-transform: capitalize; }
.efx-tile small { font-size: 10.5px; color: var(--ef-text-dim); text-transform: capitalize; }
.efx-tile--rare { border-color: var(--ef-rare); box-shadow: 0 0 12px rgba(79,155,255,.4); } .efx-tile--ultra_rare { border-color: var(--ef-ultra_rare); box-shadow: 0 0 16px rgba(255,200,87,.6); }
.efx-tile--uncommon { border-color: var(--ef-uncommon); }
.efx-dlg { position: fixed; inset: 0; z-index: 120; display: flex; flex-direction: column; justify-content: flex-end; padding: 16px 12px calc(20px + var(--ef-safe-bottom)); background: linear-gradient(180deg, rgba(2,4,10,.82), rgba(2,4,10,.9)); animation: ef-fade 260ms var(--ef-ease) both; }
.efx-dlg__title { position: absolute; top: calc(var(--ef-safe-top) + 120px); left: 0; right: 0; text-align: center; font-family: var(--ef-font-display); font-size: 22px; color: var(--ef-gold-hi); text-shadow: 0 2px 0 #000, 0 0 18px rgba(255,138,61,.6); padding: 0 20px; }
.efx-dlg__skip { position: absolute; top: calc(var(--ef-safe-top) + 64px); right: 12px; }
.efx-dlg__box { position: relative; padding: 18px 16px 14px; min-height: 150px; border-radius: 18px; background: linear-gradient(180deg, #1c2c4c, #0d1628); border: 2px solid var(--ef-line); box-shadow: var(--ef-shadow-2), 0 0 30px rgba(255,138,61,.2); cursor: pointer; }
.efx-dlg__speaker { position: absolute; top: -15px; left: 16px; padding: 3px 14px; border-radius: 999px; background: linear-gradient(180deg, #ffb347, #e2561a); color: #2a0d02; font-weight: 800; font-size: 13px; border: 2px solid var(--ef-ink); letter-spacing: .04em; }
.efx-dlg__text { font-size: 16px; line-height: 1.5; min-height: 72px; }
.efx-dlg__text.is-narr { font-style: italic; color: #e8dcc0; }
.efx-dlg__foot { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; font-size: 11px; color: var(--ef-text-dim); }
.efx-dlg__next { animation: ef-pulse-dot 1.2s ease-in-out infinite; color: var(--ef-gold); font-weight: 800; }
@media (orientation: landscape) {
  .efx-dlg { align-items: center; padding: 12px 24px calc(14px + var(--ef-safe-bottom)); }
  .efx-dlg__title { top: calc(var(--ef-safe-top) + 22%); }
  .efx-dlg__skip { top: calc(var(--ef-safe-top) + 12px); }
  .efx-dlg__box { width: min(700px, 100%); min-height: 0; padding: 14px 16px 10px; }
  .efx-dlg__text { font-size: 15px; min-height: 40px; }
}
`);
