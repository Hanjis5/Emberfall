// Enemy level per stage (n = 0..59). Chapter 1 stays gentle (it is the tutorial run); from Chapter 2 enemies out-scale a squad that
// only taps Fight, so players have to level, star up and gear their heroes. Calibrated with tests/econ-sim.ts (see docs/ECONOMY-7DAY.md).
export const ENEMY_LEVEL_FROM_STAGE = 10;
export const ENEMY_LEVEL_JUMP = 12;
export const ENEMY_LEVEL_SLOPE = 0.6;
export const enemyLevelFor = (n: number): number => (n < ENEMY_LEVEL_FROM_STAGE ? 1 : 1 + ENEMY_LEVEL_JUMP + Math.round((n - ENEMY_LEVEL_FROM_STAGE) * ENEMY_LEVEL_SLOPE));

/** Recommended squad power. Chapter 1: a starter squad levelling ~0.8 levels per stage (~274 power per hero at Lv1, ~215 from non-scaling stats).
 *  Later: what an on-pace player (levelled, starred, geared, bonds on) has when they first clear the stage, fitted to tests/econ-sim.ts. */
export const recommendedPowerFor = (n: number, boss: boolean): number => {
  const raw = n < 10 ? 4 * (274 * (1 + Math.round(n * 0.8) * 0.06) + 215) : 2700 + 137 * (n - 10);
  return Math.round((raw * (boss ? 1.08 : 1)) / 10) * 10;
};
