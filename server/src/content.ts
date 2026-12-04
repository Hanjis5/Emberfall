// The content pack the server replays with: bundled game data, pinned to this build (the same data the app ships).
import { allHeroes } from '../../src/data/heroes';
import { bonds } from '../../src/data/bonds';
import { enemies } from '../../src/data/enemies';
import { quests } from '../../src/data/quests';
import { chapters } from '../../src/data/story/chapters';
import type { BondDef, ContentPack } from '../../src/core/content';
import { CONTENT_VERSION, MIN_APP_VERSION } from '../../src/data/version';

export const CONTENT: ContentPack = { version: CONTENT_VERSION, minAppVersion: MIN_APP_VERSION, heroes: allHeroes, enemies, chapters, quests, bonds: bonds as BondDef[] };
