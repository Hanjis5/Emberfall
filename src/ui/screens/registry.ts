// Route -> screen factory table.
import type { Route, ScreenFactory } from '../context';
import { campaignScreen } from './campaign';
import { battleScreen } from './battle';
import { summonScreen } from './summon';
import { shopScreen } from './shop';
import { questsScreen } from './quests';
import { hearthScreen } from './hearth';
import { heroesScreen } from './heroes';
import { squadScreen } from './squad';
import { inboxScreen } from './inbox';
import { settingsScreen } from './settings';
import { adminScreen } from './admin';
import { trialsScreen } from './trials';
import { arenaScreen } from './arena';
import { eventsScreen } from './events';
import { bossRushScreen } from './bossRush';
export const screenRegistry: Record<Route, ScreenFactory> = {
  hearth: hearthScreen,
  heroes: heroesScreen,
  campaign: campaignScreen,
  battle: battleScreen,
  summon: summonScreen,
  shop: shopScreen,
  quests: questsScreen,
  admin: __ADMIN_BUILD__ ? adminScreen : hearthScreen,
  squad: squadScreen,
  inbox: inboxScreen,
  settings: settingsScreen,
  trials: trialsScreen,
  arena: arenaScreen,
  events: eventsScreen,
  bossrush: bossRushScreen,
};
