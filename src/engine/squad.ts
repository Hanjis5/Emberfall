// Squad assembly shared by the UI and the economy service: the saved squad with gear and active Echo Bonds applied.
import type { HeroDef, PlayerSave } from '../core/types';
import { heroGear } from './rewards';
import type { SquadMember, StatBonus } from './types';

export interface BondLike { heroIds: string[]; bonus: Partial<Record<string, number>> }

export const activeBondsFor = <B extends BondLike>(squadDefIds: string[], list: B[]): B[] => list.filter((b) => b.heroIds.every((id) => squadDefIds.includes(id)));
/** Bond percents -> StatBonus (hp/atk/def/spd fractional, critRate/res additive fractions). */
export function bondStatBonus(active: BondLike[]): StatBonus {
  const out: StatBonus = {};
  for (const b of active) for (const [k, v] of Object.entries(b.bonus)) { const key = k as keyof StatBonus; out[key] = (out[key] ?? 0) + (v as number) / 100; }
  return out;
}
export function buildSquadMembers(save: PlayerSave, getHero: (id: string) => HeroDef | undefined, bonds: BondLike[]): SquadMember[] {
  const base = save.squad.slice(0, 4).flatMap((uid) => { const inst = save.heroes.find((x) => x.uid === uid); const def = inst ? getHero(inst.defId) : undefined; return inst && def ? [{ inst, def }] : []; });
  const bonus = bondStatBonus(activeBondsFor(base.map((b) => b.def.id), bonds));
  return base.map(({ inst, def }) => ({ def, inst, gear: heroGear(save, inst), bonds: bonus }));
}
