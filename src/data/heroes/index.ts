import type { HeroDef } from '../../core/types';
import { activeContent, indexed } from '../registry';
import { cinderThroneHeroes } from './cinder_throne';
import { tideboundHeroes } from './tidebound';
import { wildrootHeroes } from './wildroot';
import { hollowCourtHeroes } from './hollow_court';
import { dawnOrderHeroes } from './dawn_order';

export const allHeroes: HeroDef[] = [...cinderThroneHeroes, ...tideboundHeroes, ...wildrootHeroes, ...hollowCourtHeroes, ...dawnOrderHeroes];
const byId = new Map(allHeroes.map(h => [h.id, h]));
const activeHero = indexed((p) => new Map(p.heroes.map((h) => [h.id, h])));
/** Reads the active ContentPack (see data/registry.ts); falls back to bundled data before boot. */
export const getHero = (id: string): HeroDef | undefined => (activeContent() ? activeHero(id) : byId.get(id));
