// Active content registry. Set once at boot (setActiveContent) so lookups (getHero/getStage/getEnemy) read the
// downloaded/bundled ContentPack. Until set, accessors fall back to the statically bundled arrays.
import type { ContentPack } from '../core/content';

let active: ContentPack | null = null;
const listeners = new Set<(p: ContentPack) => void>();

export function setActiveContent(pack: ContentPack): void { active = pack; listeners.forEach((l) => l(pack)); }
export const activeContent = (): ContentPack | null => active;
export const onActiveContentChange = (fn: (p: ContentPack) => void): (() => void) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Memoises an index per pack so accessors stay O(1). */
export function indexed<T>(build: (p: ContentPack) => Map<string, T>): (id: string) => T | undefined {
  let pack: ContentPack | null = null, map = new Map<string, T>();
  return (id) => {
    if (active && active !== pack) { pack = active; map = build(active); }
    return map.get(id);
  };
}
