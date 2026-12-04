// One difficulty curve for the whole game, indexed by n = normal stage number 0..59 (Hard, Nightmare and the dungeons read it at n + shift).
// Chapter 1 stays gentle (it is the tutorial run); from Chapter 2 enemies out-scale a squad that only taps Fight, so players have to level,
// star up, gear and enhance their heroes. Calibrated with tests/econ-sim.ts (see docs/ECONOMY-7DAY.md).
export const CURVE = { from: 10, jump: 14, slope: 1.3, recFrom: 2650, recSlope: 255 };
export const enemyLevelFor = (n: number): number => (n < CURVE.from ? 1 : 1 + CURVE.jump + Math.round((n - CURVE.from) * CURVE.slope));

/** Recommended squad power. Chapter 1: a starter squad levelling ~0.8 levels per stage (~274 power per hero at Lv1, ~215 from non-scaling stats).
 *  Later: what an on-pace player (levelled, starred, geared, bonds on) has when they first clear the stage, fitted to tests/econ-sim.ts. */
export const recommendedPowerFor = (n: number, boss: boolean): number => {
  const raw = n < 10 ? 4 * (274 * (1 + Math.round(n * 0.8) * 0.06) + 215) : CURVE.recFrom + CURVE.recSlope * (n - 10);
  return Math.round((raw * (boss ? 1.08 : 1)) / 10) * 10;
};
