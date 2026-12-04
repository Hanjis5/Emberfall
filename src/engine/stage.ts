// Turns a stage's enemy id lists into battle specs, applying the stage's enemy level.
import type { EnemyDef, Stage } from '../core/types';
import type { EnemySpec } from './types';

export function stageWaves(stage: Pick<Stage, 'waves' | 'enemyLevel'>, getEnemy: (id: string) => EnemyDef | undefined): EnemySpec[][] {
  const level = stage.enemyLevel ?? 1;
  return stage.waves.map((w) => w.map((id) => getEnemy(id)).filter((e): e is EnemyDef => !!e).map((def) => ({ def, level })));
}

import { computeStats, statsPower } from './stats';
/** Combined power of every enemy in the stage at its enemy level (sum over waves). Recommended power is a calibrated fraction of this. */
export function stageEnemyPower(stage: Pick<Stage, 'waves' | 'enemyLevel'>, getEnemy: (id: string) => EnemyDef | undefined): number {
  return stageWaves(stage, getEnemy).flat().reduce((t, e) => t + statsPower(computeStats(e.def, { level: e.level ?? 1, stars: e.stars ?? 1 })), 0);
}
