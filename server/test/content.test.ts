import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';
import { buildBundledPack, checkServerContent, sha256Hex } from '../../src/services/content';
import { APP_VERSION, CONTENT_VERSION, MIN_APP_VERSION } from '../../src/data/version';

describe('GET /v1/content/manifest', () => {
  it('describes exactly the pack the app bundles (same version and sha256), no auth needed', async () => {
    const app = makeApp();
    const r = await app.call('GET', '/v1/content/manifest');
    expect(r.status).toBe(200);
    const pack = buildBundledPack();
    expect(r.body.version).toBe(CONTENT_VERSION);
    expect(r.body.minAppVersion).toBe(MIN_APP_VERSION);
    expect(r.body.sha256).toBe(await sha256Hex(JSON.stringify(pack)));
    expect(r.body.url).toBe(`content/content-v${CONTENT_VERSION}.json`);
    expect(r.body.parts.heroes.count).toBe(pack.heroes.length);
    expect(r.body.parts.chapters.sha256).toBe(await sha256Hex(JSON.stringify(pack.chapters)));
    expect(r.body.serverTime).toBeTypeOf('number');
  });
  it('says ok for a matching pack, download for an older or different one, update_app for a newer one', async () => {
    const app = makeApp();
    const sha = await sha256Hex(JSON.stringify(buildBundledPack()));
    expect((await app.call('GET', `/v1/content/manifest?appVersion=${APP_VERSION}&contentVersion=${CONTENT_VERSION}&sha256=${sha}`)).body).toMatchObject({ match: true, action: 'ok' });
    expect((await app.call('GET', `/v1/content/manifest?contentVersion=${CONTENT_VERSION}&sha256=${'0'.repeat(64)}`)).body).toMatchObject({ match: false, action: 'download' });
    expect((await app.call('GET', `/v1/content/manifest?contentVersion=0`)).body.action).toBe('download');
    expect((await app.call('GET', `/v1/content/manifest?contentVersion=${CONTENT_VERSION + 1}`)).body.action).toBe('update_app');
  });
  it('answers 426 update_required to an app build below minAppVersion', async () => {
    const app = makeApp();
    const r = await app.call('GET', `/v1/content/manifest?appVersion=${MIN_APP_VERSION - 1}`);
    expect(r.status).toBe(426);
    expect(r.body.error).toBe('update_required');
    expect(r.body.minAppVersion).toBe(MIN_APP_VERSION);
    expect(r.body.message).toMatch(/update/i);
  });
  it('the app-side check agrees with the server', async () => {
    const app = makeApp();
    const api = { get: async <T>(path: string): Promise<T> => { const r = await app.call('GET', path); if (r.status >= 400) throw Object.assign(new Error(r.body.error), { status: r.status, code: r.body.error, body: r.body }); return r.body as T; } };
    expect(await checkServerContent(api, buildBundledPack())).toMatchObject({ kind: 'ok', version: CONTENT_VERSION });
    expect((await checkServerContent(api, { ...buildBundledPack(), quests: [] })).kind).toBe('download');
    expect(await checkServerContent(api, buildBundledPack(), MIN_APP_VERSION - 1)).toMatchObject({ kind: 'update_required', minAppVersion: MIN_APP_VERSION });
    expect((await checkServerContent({ get: async () => { throw new TypeError('network down'); } }, buildBundledPack())).kind).toBe('unknown');
  });
});
