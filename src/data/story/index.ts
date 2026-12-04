import type { EnemyDef, Stage } from '../../core/types';
import { chapters } from './chapters';
import { enemies } from '../enemies';
import { activeContent, indexed } from '../registry';

export { chapters } from './chapters';
export { campQuips, chapterIntros, chapterOutros, prologue } from './dialogue';

const stageMap = new Map<string, Stage>(chapters.flatMap((c) => c.stages).map((s) => [s.id, s]));
const enemyMap = new Map<string, EnemyDef>(enemies.map((e) => [e.id, e]));

const activeStage = indexed((p) => new Map(p.chapters.flatMap((c) => c.stages).map((s) => [s.id, s])));
const activeEnemy = indexed((p) => new Map(p.enemies.map((e) => [e.id, e])));
/** Read the active ContentPack (data/registry.ts); fall back to bundled data before boot. */
export const getStage = (id: string): Stage | undefined => (activeContent() ? activeStage(id) : stageMap.get(id));
export const getEnemy = (id: string): EnemyDef | undefined => (activeContent() ? activeEnemy(id) : enemyMap.get(id));
