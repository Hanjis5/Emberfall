import { beforeEach, describe, expect, it } from 'vitest';
import { bearer, guestSave, makeApp, registerUser, type TestApp } from './helpers';
import { makeKey, pemOf, type TestKey } from './google-keys';
import { DEFAULT_PACKAGE, obfuscatedAccountId, resetPlayTokenCache, type ProductPurchase } from '../src/purchases';
import { loadAuth, rebuildFromLedger } from '../src/ledger';
import { diffProtected } from '../../src/engine/ledgerGuard';
import { Sim } from './sim';
import { CONTENT } from '../src/content';
import { applyDailyLogin, bookkeep, dailyIdsOf } from '../../src/engine/bookkeep';

const TOKEN_URI = 'https://oauth2.example.test/token';
let saKey: TestKey;
beforeEach(async () => { resetPlayTokenCache(); saKey ??= await makeKey('sa'); });

/** A fake Google: OAuth token endpoint (checks the RS256 assertion) and the Play Developer API products endpoints. */
function fakeGoogle() {
  const g = {
    purchases: new Map<string, ProductPurchase & { pkg: string; sku: string }>(),
    calls: [] as string[],
    failFinish: false,
    tokenRequests: 0,
    add(token: string, sku: string, p: ProductPurchase = {}, pkg = DEFAULT_PACKAGE) { g.purchases.set(token, { pkg, sku, purchaseState: 0, consumptionState: 0, acknowledgementState: 0, orderId: `GPA.${token}`, purchaseType: 0, ...p }); },
  };
  const fetch = (async (url: string, init: RequestInit = {}) => {
    g.calls.push(`${init.method ?? 'GET'} ${url}`);
    if (url === TOKEN_URI) {
      g.tokenRequests++;
      const form = new URLSearchParams(String(init.body));
      const [h, p, s] = form.get('assertion')!.split('.');
      const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await crypto.subtle.importKey('jwk', saKey.jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
        Uint8Array.from(atob(s!.replace(/-/g, '+').replace(/_/g, '/') + '=='.slice(0, (4 - s!.length % 4) % 4)), (c) => c.charCodeAt(0)), new TextEncoder().encode(`${h}.${p}`));
      const claims = JSON.parse(atob(p!.replace(/-/g, '+').replace(/_/g, '/')));
      if (!ok || form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || claims.scope !== 'https://www.googleapis.com/auth/androidpublisher' || claims.aud !== TOKEN_URI) return new Response('{}', { status: 400 });
      return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }));
    }
    const m = /^https:\/\/androidpublisher\.googleapis\.com\/androidpublisher\/v3\/applications\/([^/]+)\/purchases\/products\/([^/]+)\/tokens\/([^/:]+)(?::(consume|acknowledge))?$/.exec(url);
    if (!m) throw new Error(`unexpected fetch ${url}`);
    if ((init.headers as Record<string, string>).Authorization !== 'Bearer ya29.test') return new Response('{}', { status: 401 });
    const [, pkg, sku, token, op] = m.map((x) => x && decodeURIComponent(x));
    const p = g.purchases.get(token!);
    if (!p || p.pkg !== pkg || p.sku !== sku) return new Response('{"error":{"code":404}}', { status: 404 });
    if (op) {
      if (g.failFinish) return new Response('{}', { status: 500 });
      if (op === 'consume') p.consumptionState = 1;
      p.acknowledgementState = 1;
      return new Response(null, { status: 204 });
    }
    const { pkg: _p, sku: _s, ...body } = p;
    return new Response(JSON.stringify({ kind: 'androidpublisher#productPurchase', ...body }));
  }) as unknown as typeof globalThis.fetch;
  return { g, fetch };
}

async function playApp(): Promise<{ app: TestApp; g: ReturnType<typeof fakeGoogle>['g'] }> {
  const app = makeApp();
  const { g, fetch } = fakeGoogle();
  Object.assign(app.env, { BILLING_MODE: 'play', FETCH: fetch, PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({ type: 'service_account', client_email: 'play@emberfall.iam.gserviceaccount.com', private_key: await pemOf(saKey), token_uri: TOKEN_URI }) });
  return { app, g };
}
const verify = (app: TestApp, token: string, body: Record<string, unknown>) => app.call('POST', '/v1/purchases/verify', body, bearer(token));
const gems = async (app: TestApp, token: string) => (await app.call('GET', '/v1/save', undefined, bearer(token))).body.save.currencies.diamonds as number;

describe('POST /v1/purchases/verify: configuration', () => {
  it('mock billing (the default) and a missing service account answer 503 not_configured', async () => {
    const app = makeApp();
    const u = await registerUser(app, 'a@example.com');
    let r = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-12345678' });
    expect([r.status, r.body.error, r.body.billingMode]).toEqual([503, 'not_configured', 'mock']);
    app.env.BILLING_MODE = 'play';
    r = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-12345678' });
    expect([r.status, r.body.error, r.body.billingMode]).toEqual([503, 'not_configured', 'play']);
    app.env.PLAY_SERVICE_ACCOUNT_JSON = '{"client_email":"x"}';
    expect((await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-12345678' })).body.error).toBe('not_configured');
  });
  it('needs a session', async () => {
    const { app } = await playApp();
    expect((await app.call('POST', '/v1/purchases/verify', { sku: 'diamonds_80', purchaseToken: 'tok-12345678' })).status).toBe(401);
  });
});

describe('POST /v1/purchases/verify: Google Play', () => {
  it('grants a valid purchase once, through the ledger, then consumes it; the ledger still rebuilds', async () => {
    const { app, g } = await playApp();
    const u = await registerUser(app, 'a@example.com');
    g.add('tok-aaaa-1111', 'diamonds_80', { obfuscatedExternalAccountId: await obfuscatedAccountId(u.accountId) });
    const before = await gems(app, u.token);
    const r = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-aaaa-1111', packageName: DEFAULT_PACKAGE });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sku: 'diamonds_80', receiptId: 'GPA.tok-aaaa-1111', provider: 'google_play', verifiedBy: 'server', acknowledged: true, test: true });
    expect(r.body.txn.kind).toBe('purchase');
    expect(r.body.save.currencies.diamonds).toBe(before + 160);                 // 80 base, doubled on the first purchase
    expect(await gems(app, u.token)).toBe(before + 160);
    expect(g.purchases.get('tok-aaaa-1111')!.consumptionState).toBe(1);
    expect(g.calls.some((c) => c.startsWith('POST') && c.endsWith(':consume'))).toBe(true);
    const row = (app.env.DB as any).raw.prepare('SELECT * FROM purchases').all();
    expect(row).toMatchObject([{ receipt_id: 'GPA.tok-aaaa-1111', account_id: u.accountId, state: 'granted', acknowledged: 1 }]);
    const txns = (app.env.DB as any).raw.prepare("SELECT kind, d_diamonds FROM txns WHERE account_id = ?").all(u.accountId);
    expect(txns).toEqual([{ kind: 'purchase', d_diamonds: 160 }]);
    expect(diffProtected((await rebuildFromLedger(app.env, u.accountId))!, (await loadAuth(app.env, u.accountId))!.save)).toEqual([]);
    // the same token again: refused as already granted, nothing more paid, the original receipt comes back
    const again = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-aaaa-1111' });
    expect([again.status, again.body.error, again.body.receipt.receiptId]).toEqual([409, 'already_granted', 'GPA.tok-aaaa-1111']);
    expect(await gems(app, u.token)).toBe(before + 160);
    expect(g.tokenRequests).toBe(1);                                            // access token cached
  });
  it('refuses a replayed orderId under a new token, and a token used by another account', async () => {
    const { app, g } = await playApp();
    const a = await registerUser(app, 'a@example.com'), b = await registerUser(app, 'b@example.com');
    const startB = await gems(app, b.token);
    g.add('tok-first-0001', 'diamonds_500');
    expect((await verify(app, a.token, { sku: 'diamonds_500', purchaseToken: 'tok-first-0001' })).status).toBe(200);
    g.add('tok-second-002', 'diamonds_500', { orderId: 'GPA.tok-first-0001' });
    const r = await verify(app, a.token, { sku: 'diamonds_500', purchaseToken: 'tok-second-002' });
    expect([r.status, r.body.error]).toEqual([409, 'order_replayed']);
    const other = await verify(app, b.token, { sku: 'diamonds_500', purchaseToken: 'tok-first-0001' });
    expect([other.status, other.body.error]).toEqual([409, 'receipt_in_use']);
    expect(await gems(app, b.token)).toBe(startB);
  });
  it('refuses pending, cancelled, already consumed/acknowledged, and another account\'s purchase', async () => {
    const { app, g } = await playApp();
    const u = await registerUser(app, 'a@example.com');
    const before = await gems(app, u.token);
    g.add('tok-pending-01', 'diamonds_80', { purchaseState: 2 });
    g.add('tok-cancel-001', 'diamonds_80', { purchaseState: 1 });
    g.add('tok-consumed-1', 'diamonds_80', { consumptionState: 1, acknowledgementState: 1 });
    g.add('tok-acked-0001', 'diamonds_80', { acknowledgementState: 1 });
    g.add('tok-someone-01', 'diamonds_80', { obfuscatedExternalAccountId: await obfuscatedAccountId('acc_someone-else') });
    const cases: [string, number, string][] = [['tok-pending-01', 402, 'purchase_pending'], ['tok-cancel-001', 402, 'purchase_cancelled'], ['tok-consumed-1', 409, 'already_consumed'], ['tok-acked-0001', 409, 'already_acknowledged'], ['tok-someone-01', 409, 'account_mismatch']];
    for (const [tok, status, error] of cases) {
      const r = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: tok });
      expect([r.status, r.body.error], tok).toEqual([status, error]);
    }
    expect(await gems(app, u.token)).toBe(before);
    expect((app.env.DB as any).raw.prepare('SELECT COUNT(*) AS n FROM purchases').get().n).toBe(0);
  });
  it('refuses unknown and non-money skus, a wrong package, and tokens Google does not know', async () => {
    const { app, g } = await playApp();
    const u = await registerUser(app, 'a@example.com');
    g.add('tok-valid-0001', 'diamonds_80');
    expect((await verify(app, u.token, { sku: 'diamonds_999999', purchaseToken: 'tok-valid-0001' })).body.error).toBe('unknown_sku');
    expect((await verify(app, u.token, { sku: 'convert_50', purchaseToken: 'tok-valid-0001' })).body.error).toBe('unknown_sku');
    expect((await verify(app, u.token, { sku: 'ember_pass_daily', purchaseToken: 'tok-valid-0001' })).body.error).toBe('unknown_sku');
    const wp = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-valid-0001', packageName: 'com.evil.clone' });
    expect([wp.status, wp.body.error]).toEqual([400, 'wrong_package']);
    g.add('tok-other-app1', 'diamonds_80', {}, 'com.evil.clone');               // a real token, but for another app: Google answers 404 under our package
    const other = await verify(app, u.token, { sku: 'diamonds_80', purchaseToken: 'tok-other-app1' });
    expect([other.status, other.body.error]).toEqual([402, 'purchase_not_found']);
    const wrongSku = await verify(app, u.token, { sku: 'diamonds_500', purchaseToken: 'tok-valid-0001' });
    expect(wrongSku.body.error).toBe('purchase_not_found');
  });
  it('one-time starter pack is acknowledged (not consumed); a second one is refused and left unacknowledged for Google to refund', async () => {
    const { app, g } = await playApp();
    const u = await registerUser(app, 'a@example.com');
    g.add('tok-starter-01', 'starter_bundle');
    const r = await verify(app, u.token, { sku: 'starter_bundle', purchaseToken: 'tok-starter-01' });
    expect(r.status).toBe(200);
    expect(g.purchases.get('tok-starter-01')).toMatchObject({ acknowledgementState: 1, consumptionState: 0 });
    expect(r.body.acknowledged).toBe(true);
    g.add('tok-starter-02', 'starter_bundle');
    const twice = await verify(app, u.token, { sku: 'starter_bundle', purchaseToken: 'tok-starter-02' });
    expect([twice.status, twice.body.error]).toEqual([409, 'grant_refused']);
    expect(g.purchases.get('tok-starter-02')!.acknowledgementState).toBe(0);
  });
  it('a failed consume keeps the grant and is retried when the client retries the token', async () => {
    const { app, g } = await playApp();
    const u = await registerUser(app, 'a@example.com');
    g.add('tok-retry-0001', 'gold_20k'); g.failFinish = true;
    const r = await verify(app, u.token, { sku: 'gold_20k', purchaseToken: 'tok-retry-0001' });
    expect([r.status, r.body.acknowledged]).toEqual([200, false]);
    g.failFinish = false;
    const again = await verify(app, u.token, { sku: 'gold_20k', purchaseToken: 'tok-retry-0001' });
    expect([again.status, again.body.error, again.body.acknowledged]).toEqual([409, 'already_granted', true]);
    expect(g.purchases.get('tok-retry-0001')!.consumptionState).toBe(1);
  });
  it('the client keeps playing from the server state after a purchase: its next transactions replay', async () => {
    const { app, g } = await playApp();
    const sim = new Sim('acc_12121212-2222-3333-4444-555555555555', app.clock.t);
    const u = await registerUser(app, 'a@example.com', { guestSave: guestSave(sim.id), genesis: { createdAt: sim.save.createdAt } });
    g.add('tok-play-00001', 'diamonds_1200');
    app.clock.t += 60_000;
    const r = await verify(app, u.token, { sku: 'diamonds_1200', purchaseToken: 'tok-play-00001' });
    expect(r.status).toBe(200);
    sim.at(app.clock.t + 1000); sim.save = bookkeep(applyDailyLogin(r.body.save, app.clock.t + 1000, dailyIdsOf(CONTENT.quests)), app.clock.t + 1000, CONTENT.quests);
    sim.do((e, s) => e.summon(s, 'premium', 1, 'currency'));
    app.clock.t += 2000;
    const c = await app.call('POST', '/v1/economy/claim', { txns: sim.txns }, bearer(u.token));
    expect(c.body.rejected).toBeNull();
    expect(c.body.accepted).toEqual([r.body.nonce]);
    expect(diffProtected((await rebuildFromLedger(app.env, u.accountId))!, (await loadAuth(app.env, u.accountId))!.save)).toEqual([]);
  });
  it('a client cannot submit a purchase txn itself', async () => {
    const { app } = await playApp();
    const sim = new Sim('acc_34343434-2222-3333-4444-555555555555', app.clock.t);
    const u = await registerUser(app, 'a@example.com', { guestSave: guestSave(sim.id), genesis: { createdAt: sim.save.createdAt } });
    sim.at(app.clock.t + 1000);
    sim.do((e, s) => e.grantPurchase(s, 'diamonds_80', { sku: 'diamonds_80', receiptId: 'GPA.forged', provider: 'google_play', verifiedBy: 'server', at: app.clock.t }));
    app.clock.t += 2000;
    const c = await app.call('POST', '/v1/economy/claim', { txns: sim.txns }, bearer(u.token));
    expect(c.body.rejected).toMatchObject({ kind: 'purchase', reason: 'unsupported_online' });
  });
});

describe('CloudService.verifyPurchase against the real Worker', () => {
  it('pushes pending txns first, adopts the server state, and treats a retry as a duplicate', async () => {
    const { ApiClient } = await import('../../src/services/remote/api');
    const { CloudService } = await import('../../src/services/remote/cloud');
    const { MemoryStore } = await import('../../src/services/storage');
    const { workerFetch, PASSWORD } = await import('./helpers');
    const { app, g } = await playApp();
    const cloud = new CloudService(new MemoryStore(), () => app.clock.t);
    cloud.bind(new ApiClient({ fetch: workerFetch(app), getToken: cloud.token, retries: 0, sleep: async () => undefined }));
    const sim = new Sim('acc_56565656-2222-3333-4444-555555555555', app.clock.t);
    const reg = await cloud.register('c@example.com', PASSWORD, undefined, sim.save, { createdAt: sim.save.createdAt, txns: [] });
    sim.save = reg.save;
    sim.at(app.clock.t + 1000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
    await cloud.noteTxns(sim.txns);
    app.clock.t += 2000;
    g.add('tok-cloud-0001', 'diamonds_80');
    const out = await cloud.verifyPurchase(sim.save, 'diamonds_80', 'tok-cloud-0001');
    expect(out.duplicate).toBe(false);
    expect(out.save.rngNonce).toBe(sim.save.rngNonce + 1);                     // the summon went first, then the purchase
    expect(out.save.currencies.diamonds).toBe(sim.save.currencies.diamonds + 160);
    expect(out.save.accountId).toBe(sim.id);
    const again = await cloud.verifyPurchase(out.save, 'diamonds_80', 'tok-cloud-0001');
    expect(again.duplicate).toBe(true);
    expect(again.save.currencies.diamonds).toBe(out.save.currencies.diamonds);
  });
});
