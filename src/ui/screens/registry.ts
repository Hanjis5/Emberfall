// Route -> screen factory table.
import type { Route, ScreenFactory } from '../context';
import { icon } from '../../art/icons';
import { hearthScreen } from './hearth';
import { heroesScreen } from './heroes';
import { settingsScreen } from './settings';
import { adminScreen } from './admin';
// TEMPORARY (until UI Engineer B's files land): picks up whichever of B's modules exist, else a "coming soon" stub.
// Switch to plain imports: import { campaignScreen } from './campaign'; ... and delete `pick`/`B`.
const B = import.meta.glob<Record<string, ScreenFactory>>('./{campaign,battle,summon,shop,quests}.ts', { eager: true });
const pick = (file: string, name: string, label: string): ScreenFactory =>
  B[`./${file}.ts`]?.[name] ?? (() => {
    const el = document.createElement('div');
    el.className = 'ef-screen ef-center';
    el.innerHTML = `<div class="ef-panel ef-center ef-col ef-gap-2" style="padding:32px">${icon('quest', 40)}<h2 class="ef-h2">${label}</h2><p class="ef-small ef-dim">Coming soon.</p></div>`;
    return { el };
  });

export const campaignScreen = pick('campaign', 'campaignScreen', 'Dusk Map');
export const battleScreen = pick('battle', 'battleScreen', 'Battle');
export const summonScreen = pick('summon', 'summonScreen', 'Lantern Rift');
export const shopScreen = pick('shop', 'shopScreen', 'Shop');
export const questsScreen = pick('quests', 'questsScreen', 'Quests');

export const screenRegistry: Record<Route, ScreenFactory> = {
  hearth: hearthScreen,
  heroes: heroesScreen,
  campaign: campaignScreen,
  battle: battleScreen,
  summon: summonScreen,
  shop: shopScreen,
  quests: questsScreen,
  admin: __ADMIN_BUILD__ ? adminScreen : hearthScreen,
  settings: settingsScreen,
};
