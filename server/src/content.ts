// The content pack the server replays with: bundled game data, pinned to this build (the same data the app ships).
import { allHeroes } from '../../src/data/heroes';
import { bonds } from '../../src/data/bonds';
import { enemies } from '../../src/data/enemies';
import { quests } from '../../src/data/quests';
import { chapters } from '../../src/data/story/chapters';
import type { BondDef, ContentPack } from '../../src/core/content';
import { CONTENT_VERSION, MIN_APP_VERSION } from '../../src/data/version';
import { sha256Hex } from './crypto';
import type { Env } from './env';
import { json } from './util';

export const CONTENT: ContentPack = { version: CONTENT_VERSION, minAppVersion: MIN_APP_VERSION, heroes: allHeroes, enemies, chapters, quests, bonds: bonds as BondDef[] };

const PARTS = ['heroes', 'enemies', 'chapters', 'quests', 'bonds'] as const;
export interface ServerContentManifest {
  version: number; url: string; sha256: string; minAppVersion: number;
  /** Per-section count + sha256 of JSON.stringify(section), so a mismatch can be narrowed to one list. */
  parts: Record<(typeof PARTS)[number], { count: number; sha256: string }>;
}

let cached: Promise<Omit<ServerContentManifest, 'url'>> | null = null;
/** Hash of exactly what the app bundles: sha256(JSON.stringify(pack)) over the same object shape as src/services/content.ts buildBundledPack. */
export function contentDigest(): Promise<Omit<ServerContentManifest, 'url'>> {
  cached ??= (async () => {
    const parts = {} as ServerContentManifest['parts'];
    for (const k of PARTS) parts[k] = { count: CONTENT[k].length, sha256: await sha256Hex(JSON.stringify(CONTENT[k])) };
    return { version: CONTENT.version, minAppVersion: CONTENT.minAppVersion, sha256: await sha256Hex(JSON.stringify(CONTENT)), parts };
  })();
  return cached;
}

const intParam = (u: URL, k: string): number | null => { const v = u.searchParams.get(k); return v !== null && /^\d{1,9}$/.test(v) ? Number(v) : null; };

/**
 * GET /v1/content/manifest[?appVersion=<APP_VERSION>&contentVersion=<n>&sha256=<hex>]
 * The server replays every transaction with its own bundled pack, so this manifest describes THAT pack. An app whose content API level
 * (APP_VERSION) is below the pack's minAppVersion gets 426 update_required. With contentVersion/sha256 the reply says whether the app's
 * pack is the server's (`action`: ok | download | update_app).
 */
export async function getManifest(req: Request, env: Env): Promise<Response> {
  const u = new URL(req.url);
  const d = await contentDigest();
  const m: ServerContentManifest = { ...d, url: `${env.CONTENT_PREFIX || 'content/'}content-v${d.version}.json` };
  const appVersion = intParam(u, 'appVersion');
  if (appVersion !== null && appVersion < d.minAppVersion) return json({ error: 'update_required', message: 'This version of the app is too old. Update it from Google Play to keep playing online.', ...m }, 426);
  const cv = intParam(u, 'contentVersion'), sha = u.searchParams.get('sha256');
  if (cv === null && sha === null) return json(m);
  const match = cv === d.version && (sha === null || sha === d.sha256);
  const action = match ? 'ok' : cv !== null && cv > d.version ? 'update_app' : 'download';
  return json({ ...m, match, action }, 200, { 'Cache-Control': 'no-store' });
}
