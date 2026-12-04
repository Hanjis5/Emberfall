/**
 * Content packs: heroes/enemies/chapters/quests/bonds as one versioned JSON document.
 *  - BundledContentProvider: built from src/data/* (always available, offline-first).
 *  - RemoteContentProvider: `${CONFIG.filesBase}/content/manifest.json` -> pack JSON on R2. sha256 verified with
 *    WebCrypto, structure validated (validateContentPack), cached in the KeyValueStore; falls back cache -> bundled.
 * Published by `scripts/build-content-pack.ts`. NOTE: the sha256 protects against corruption/CDN mixups, not a
 * malicious bucket owner; the manifest is served from the same origin. Gameplay rewards are re-checked server side.
 */
import type { BondDef, ContentManifest, ContentPack, ContentProvider } from '../core/content';
import { CONFIG } from '../core/config';
import { allHeroes } from '../data/heroes';
import { chapters } from '../data/story';
import { enemies } from '../data/enemies';
import { quests } from '../data/quests';
import { bonds } from '../data/bonds';
import { APP_VERSION, CONTENT_VERSION, MIN_APP_VERSION } from '../data/version';
import { getDefaultStore, type KeyValueStore } from './storage';

export function buildBundledPack(): ContentPack {
  return { version: CONTENT_VERSION, minAppVersion: MIN_APP_VERSION, heroes: allHeroes, enemies, chapters, quests, bonds: bonds as BondDef[] };
}

export class BundledContentProvider implements ContentProvider {
  async load(): Promise<ContentPack> { return buildBundledPack(); }
  async checkForUpdate(): Promise<ContentManifest | null> { return null; }
}

// ---- validation ---------------------------------------------------------------
export interface ValidationResult { ok: boolean; errors: string[] }
const isArr = (v: unknown): v is unknown[] => Array.isArray(v);

/** Structural + referential-integrity check. Pure; safe to run on untrusted JSON. */
export function validateContentPack(input: unknown, appVersion: number = APP_VERSION): ValidationResult {
  const errors: string[] = [];
  const p = input as Partial<ContentPack> | null;
  if (!p || typeof p !== 'object') return { ok: false, errors: ['pack is not an object'] };
  if (!Number.isInteger(p.version) || (p.version as number) < 1) errors.push('version must be a positive integer');
  if (!Number.isInteger(p.minAppVersion)) errors.push('minAppVersion must be an integer');
  else if ((p.minAppVersion as number) > appVersion) errors.push(`pack needs app version ${p.minAppVersion}, this app is ${appVersion}`);
  for (const k of ['heroes', 'enemies', 'chapters', 'quests', 'bonds'] as const) if (!isArr(p[k])) errors.push(`${k} must be an array`);
  if (errors.length) return { ok: false, errors };

  const dupes = (label: string, ids: string[]) => { const seen = new Set<string>(); for (const id of ids) { if (seen.has(id)) errors.push(`duplicate ${label} id ${id}`); seen.add(id); } return seen; };
  const heroIds = dupes('hero', p.heroes!.map((h) => h.id));
  const enemyIds = dupes('enemy', p.enemies!.map((e) => e.id));
  const stages = p.chapters!.flatMap((c) => c.stages ?? []);
  dupes('stage', stages.map((s) => s.id));
  dupes('quest', p.quests!.map((q) => q.id));
  for (const h of p.heroes!) if (!h.base || !isArr(h.skills) || !h.skills.length) errors.push(`hero ${h.id} missing base/skills`);
  for (const c of p.chapters!) {
    if (c.boss && !enemyIds.has(c.boss)) errors.push(`chapter ${c.id} boss ${c.boss} is not an enemy`);
    if (!isArr(c.stages) || !c.stages.length) errors.push(`chapter ${c.id} has no stages`);
  }
  for (const s of stages) {
    for (const w of s.waves ?? []) for (const e of w) if (!enemyIds.has(e)) errors.push(`stage ${s.id} references unknown enemy ${e}`);
    for (const r of [s.firstClear, s.repeat]) for (const it of r?.items ?? []) if (it.kind === 'hero' && !heroIds.has(it.defId)) errors.push(`stage ${s.id} rewards unknown hero ${it.defId}`);
  }
  for (const q of p.quests!) for (const it of q.reward?.items ?? []) if (it.kind === 'hero' && !heroIds.has(it.defId)) errors.push(`quest ${q.id} rewards unknown hero ${it.defId}`);
  for (const b of p.bonds!) for (const id of b.heroIds ?? []) if (!heroIds.has(id)) errors.push(`bond ${b.id} references unknown hero ${id}`);
  return { ok: errors.length === 0, errors };
}

// ---- hashing ------------------------------------------------------------------
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---- remote -------------------------------------------------------------------
export const CONTENT_CACHE_KEY = 'content:cache';
interface Cached { manifest: ContentManifest; text: string }
export interface RemoteContentOptions {
  store?: KeyValueStore;
  fetch?: typeof fetch;
  filesBase?: string;
  appVersion?: number;
  /** Fallback when nothing valid is cached. Default: built from src/data. */
  bundled?: () => ContentPack;
}
export class ContentIntegrityError extends Error { constructor(m: string) { super(m); this.name = 'ContentIntegrityError'; } }

export class RemoteContentProvider implements ContentProvider {
  private readonly store: KeyValueStore;
  private readonly f: typeof fetch;
  private readonly base: string;
  private readonly appVersion: number;
  private readonly bundled: () => ContentPack;
  /** Why the last load() did not use the network (for diagnostics/tests). */
  lastError: string | null = null;
  source: 'remote' | 'cache' | 'bundled' = 'bundled';

  constructor(o: RemoteContentOptions = {}) {
    this.store = o.store ?? getDefaultStore();
    this.f = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.base = (o.filesBase ?? CONFIG.filesBase).replace(/\/$/, '');
    this.appVersion = o.appVersion ?? APP_VERSION;
    this.bundled = o.bundled ?? buildBundledPack;
  }

  private async fetchManifest(): Promise<ContentManifest> {
    const r = await this.f(`${this.base}/content/manifest.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`manifest HTTP ${r.status}`);
    const m = (await r.json()) as ContentManifest;
    if (!m || !Number.isInteger(m.version) || typeof m.url !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) throw new Error('malformed manifest');
    return m;
  }
  private url(m: ContentManifest): string { return /^https?:\/\//.test(m.url) ? m.url : `${this.base}/${m.url.replace(/^\//, '')}`; }

  /** Verifies hash + structure; throws ContentIntegrityError. */
  private async verify(m: ContentManifest, text: string): Promise<ContentPack> {
    if ((await sha256Hex(text)) !== m.sha256) throw new ContentIntegrityError('sha256 mismatch');
    const pack = JSON.parse(text) as ContentPack;
    const v = validateContentPack(pack, this.appVersion);
    if (!v.ok) throw new ContentIntegrityError('invalid pack: ' + v.errors.slice(0, 3).join('; '));
    if (pack.version !== m.version) throw new ContentIntegrityError('manifest/pack version mismatch');
    return pack;
  }
  private async readCache(): Promise<{ pack: ContentPack; cached: Cached } | null> {
    try {
      const raw = await this.store.get(CONTENT_CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw) as Cached;
      return { pack: await this.verify(cached.manifest, cached.text), cached };
    } catch { return null; }
  }

  async load(): Promise<ContentPack> {
    this.lastError = null;
    const bundled = this.bundled();
    const cache = await this.readCache();
    let best: { pack: ContentPack; src: 'cache' | 'bundled' | 'remote' } = cache && cache.pack.version > bundled.version ? { pack: cache.pack, src: 'cache' } : { pack: bundled, src: 'bundled' };
    try {
      const m = await this.fetchManifest();
      if (m.version > best.pack.version && m.minAppVersion <= this.appVersion) {
        const r = await this.f(this.url(m));
        if (!r.ok) throw new Error(`pack HTTP ${r.status}`);
        const text = await r.text();
        const pack = await this.verify(m, text);
        await this.store.set(CONTENT_CACHE_KEY, JSON.stringify({ manifest: m, text } satisfies Cached)).catch(() => undefined);
        best = { pack, src: 'remote' };
      }
    } catch (e) { this.lastError = e instanceof Error ? e.message : String(e); }
    this.source = best.src;
    return best.pack;
  }

  async checkForUpdate(): Promise<ContentManifest | null> {
    try {
      const m = await this.fetchManifest();
      const cache = await this.readCache();
      const have = Math.max(this.bundled().version, cache?.pack.version ?? 0);
      return m.version > have && m.minAppVersion <= this.appVersion ? m : null;
    } catch { return null; }
  }
}

// ---- server agreement -----------------------------------------------------------
/** What the Worker answers on GET /v1/content/manifest (see server/src/content.ts). */
export type ServerContentCheck =
  | { kind: 'ok'; version: number; sha256: string }
  /** The server replays with a different pack: download it (RemoteContentProvider) before playing online. */
  | { kind: 'download'; version: number; sha256: string }
  /** This app build is too old for the server's content (426 update_required, or the server is ahead of what this build can read). */
  | { kind: 'update_required'; minAppVersion: number; message: string }
  | { kind: 'unknown'; error: string };
export interface ManifestGetter { get<T>(path: string): Promise<T> }

/** Asks the server which content version it replays with and whether this app's pack is the same one. Never throws. */
export async function checkServerContent(api: ManifestGetter, pack: ContentPack, appVersion: number = APP_VERSION): Promise<ServerContentCheck> {
  try {
    const sha = await sha256Hex(JSON.stringify(pack));
    const m = await api.get<{ version: number; sha256: string; minAppVersion: number; action?: string }>(`/v1/content/manifest?appVersion=${appVersion}&contentVersion=${pack.version}&sha256=${sha}`);
    if (m.minAppVersion > appVersion || m.action === 'update_app') return { kind: 'update_required', minAppVersion: m.minAppVersion, message: 'Update the app from Google Play to keep playing online.' };
    return m.action === 'ok' ? { kind: 'ok', version: m.version, sha256: m.sha256 } : { kind: 'download', version: m.version, sha256: m.sha256 };
  } catch (e) {
    const x = e as { status?: number; code?: string; body?: { minAppVersion?: number; message?: string } };
    if (x?.status === 426 || x?.code === 'update_required') return { kind: 'update_required', minAppVersion: x.body?.minAppVersion ?? appVersion + 1, message: x.body?.message ?? 'Update the app from Google Play to keep playing online.' };
    return { kind: 'unknown', error: e instanceof Error ? e.message : String(e) };
  }
}
