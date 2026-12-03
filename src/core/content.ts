// CONTENT CONTRACT. Heroes/enemies/stages/quests/bonds load from a versioned ContentPack so new content can be downloaded from R2.
import type { HeroDef, EnemyDef, Chapter, Quest } from './types';
export interface BondDef { id: string; name: string; heroIds: string[]; blurb: string; bonus: Partial<Record<'hp'|'atk'|'def'|'spd'|'critRate'|'res', number>> }
export interface ContentPack { version: number; minAppVersion: number; heroes: HeroDef[]; enemies: EnemyDef[]; chapters: Chapter[]; quests: Quest[]; bonds: BondDef[]; }
export interface ContentManifest { version: number; url: string; sha256: string; minAppVersion: number }
export interface ContentProvider { load(): Promise<ContentPack>; checkForUpdate(): Promise<ContentManifest | null>; }
