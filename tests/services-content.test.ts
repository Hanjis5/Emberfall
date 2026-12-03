import { afterEach, describe, expect, it } from 'vitest';
import { getHero } from '../src/data/heroes';
import { getEnemy, getStage } from '../src/data/story';
import { setActiveContent } from '../src/data/registry';
import { CONTENT_VERSION } from '../src/data/version';
import type { ContentPack } from '../src/core/content';
import { BundledContentProvider, CONTENT_CACHE_KEY, RemoteContentProvider, buildBundledPack, sha256Hex, validateContentPack } from '../src/services/content';
import { MemoryStore } from '../src/services/storage';

const bundled = buildBundledPack();
const clone = (): ContentPack => JSON.parse(JSON.stringify(bundled));
const BASE = 'https://files.test';

async function server(pack: ContentPack, over: { tamper?: boolean; minApp?: number; fail?: boolean } = {}) {
  const text = JSON.stringify(pack);
  const manifest = { version: pack.version, url: `content/content-v${pack.version}.json`, sha256: await sha256Hex(text), minAppVersion: over.minApp ?? pack.minAppVersion };
  const f = (async (url: string) => {
    if (over.fail) throw new TypeError('offline');
    if (url === `${BASE}/content/manifest.json`) return new Response(JSON.stringify(manifest));
    if (url === `${BASE}/${manifest.url}`) return new Response(over.tamper ? text.replace('"name"', '"nome"') : text);
    return new Response('nope', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, manifest };
}
const newer = (): ContentPack => ({ ...clone(), version: CONTENT_VERSION + 1 });

describe('content packs', () => {
  it('bundled pack is valid and versioned from CONTENT_VERSION', async () => {
    const p = await new BundledContentProvider().load();
    expect(p.version).toBe(CONTENT_VERSION);
    expect(validateContentPack(p)).toEqual({ ok: true, errors: [] });
    expect(p.heroes).toHaveLength(120);
  });
  it('validate catches referential errors and minAppVersion', () => {
    const p = clone();
    p.chapters[0]!.stages[0]!.waves[0]!.push('ghost_enemy');
    p.bonds[0]!.heroIds.push('ghost_hero');
    const r = validateContentPack(p);
    expect(r.ok).toBe(false);
    expect(r.errors.join('|')).toMatch(/ghost_enemy/);
    expect(r.errors.join('|')).toMatch(/ghost_hero/);
    expect(validateContentPack({ ...clone(), minAppVersion: 99 }).ok).toBe(false);
    expect(validateContentPack(null).ok).toBe(false);
  });
  it('remote: downloads a newer pack, verifies sha256 and caches it', async () => {
    const store = new MemoryStore(), { f } = await server(newer());
    const prov = new RemoteContentProvider({ store, fetch: f, filesBase: BASE });
    expect((await prov.load()).version).toBe(CONTENT_VERSION + 1);
    expect(prov.source).toBe('remote');
    expect(await store.get(CONTENT_CACHE_KEY)).toBeTruthy();
    // offline next launch -> served from cache
    const off = new RemoteContentProvider({ store, fetch: (await server(newer(), { fail: true })).f, filesBase: BASE });
    expect((await off.load()).version).toBe(CONTENT_VERSION + 1);
    expect(off.source).toBe('cache');
  });
  it('remote: tampered pack is rejected and we fall back to bundled', async () => {
    const store = new MemoryStore();
    const prov = new RemoteContentProvider({ store, fetch: (await server(newer(), { tamper: true })).f, filesBase: BASE });
    const p = await prov.load();
    expect(p.version).toBe(CONTENT_VERSION);
    expect(prov.source).toBe('bundled');
    expect(prov.lastError).toMatch(/sha256/);
    expect(await store.get(CONTENT_CACHE_KEY)).toBeNull();
  });
  it('remote: tampered cache is ignored; network failure falls back to bundled', async () => {
    const store = new MemoryStore();
    await new RemoteContentProvider({ store, fetch: (await server(newer())).f, filesBase: BASE }).load();
    const c = JSON.parse((await store.get(CONTENT_CACHE_KEY))!);
    c.text = c.text.replace('"id"', '"idd"');
    await store.set(CONTENT_CACHE_KEY, JSON.stringify(c));
    const prov = new RemoteContentProvider({ store, fetch: (await server(newer(), { fail: true })).f, filesBase: BASE });
    expect((await prov.load()).version).toBe(CONTENT_VERSION);
    expect(prov.source).toBe('bundled');
  });
  it('remote: pack needing a newer app is skipped; checkForUpdate reports newer manifests only', async () => {
    const store = new MemoryStore();
    const tooNew = new RemoteContentProvider({ store, fetch: (await server(newer(), { minApp: 5 })).f, filesBase: BASE });
    expect((await tooNew.load()).version).toBe(CONTENT_VERSION);
    expect(await tooNew.checkForUpdate()).toBeNull();
    const ok = new RemoteContentProvider({ store, fetch: (await server(newer())).f, filesBase: BASE });
    expect((await ok.checkForUpdate())?.version).toBe(CONTENT_VERSION + 1);
  });
});

describe('activeContent registry', () => {
  afterEach(() => setActiveContent(bundled));
  it('getHero/getStage/getEnemy read the active pack', () => {
    const p = clone();
    const h = p.heroes[0]!;
    p.heroes[0] = { ...h, name: 'Renamed By Content Pack' };
    setActiveContent(p);
    expect(getHero(h.id)?.name).toBe('Renamed By Content Pack');
    expect(getStage(p.chapters[0]!.stages[0]!.id)).toBeTruthy();
    expect(getEnemy(p.enemies[0]!.id)).toBeTruthy();
    p.enemies = p.enemies.slice(1);
    setActiveContent({ ...p });
    expect(getEnemy(bundled.enemies[0]!.id)).toBeUndefined();
  });
});
