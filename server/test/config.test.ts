import { describe, expect, it } from 'vitest';
import { makeApp } from './helpers';

describe('SKIP_REPLAY_FOR_ADMIN refuses to run outside a local environment', () => {
  it('is off by default and the server serves normally', async () => {
    const app = makeApp();
    expect(app.env.SKIP_REPLAY_FOR_ADMIN).toBeUndefined();
    expect((await app.call('GET', '/v1/leaderboard/boss')).status).toBe(200);
  });
  it('on + ENVIRONMENT=local + localhost: serves', async () => {
    const app = makeApp(); Object.assign(app.env, { SKIP_REPLAY_FOR_ADMIN: '1', ENVIRONMENT: 'local' }); app.host = '127.0.0.1';
    expect((await app.call('GET', '/v1/leaderboard/boss')).status).toBe(200);
  });
  it('on + production environment: every route answers 500 misconfigured', async () => {
    const app = makeApp(); Object.assign(app.env, { SKIP_REPLAY_FOR_ADMIN: '1', ENVIRONMENT: 'production' }); app.host = 'localhost';
    for (const [m, path] of [['GET', '/v1/leaderboard/boss'], ['POST', '/v1/auth/login'], ['GET', '/v1/save'], ['OPTIONS', '/v1/save']] as const) {
      const r = await app.call(m, path, m === 'POST' ? {} : undefined);
      expect(r.status).toBe(500); expect(r.body.error).toBe('misconfigured');
    }
  });
  it('on + unset environment, or a public hostname even with ENVIRONMENT=local: refuses', async () => {
    const a = makeApp(); Object.assign(a.env, { SKIP_REPLAY_FOR_ADMIN: '1' }); a.host = 'localhost';
    expect((await a.call('GET', '/v1/leaderboard/boss')).status).toBe(500);
    const b = makeApp(); Object.assign(b.env, { SKIP_REPLAY_FOR_ADMIN: '1', ENVIRONMENT: 'local' }); b.host = 'api.hemiller.com';
    expect((await b.call('GET', '/v1/leaderboard/boss')).status).toBe(500);
  });
  it('"0" is off and never refuses, whatever the environment', async () => {
    const app = makeApp(); Object.assign(app.env, { SKIP_REPLAY_FOR_ADMIN: '0', ENVIRONMENT: 'production' });
    expect((await app.call('GET', '/v1/leaderboard/boss')).status).toBe(200);
  });
});
