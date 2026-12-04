// Real-money purchases (Google Play). LOCAL CODE: nothing here has talked to Google; tests mock every call (env.FETCH).
//
// POST /v1/purchases/verify { sku, purchaseToken, packageName? }   (Bearer session)
//  1. BILLING_MODE must be "play" and PLAY_SERVICE_ACCOUNT_JSON set, else 503 not_configured (mock billing is the default).
//  2. sku must be a real-money item of the shared shop catalog (src/services/catalog.ts); packageName, if sent, must be ours.
//  3. Google Play Developer API purchases.products.get with a service-account access token (RS256 JWT -> oauth2 token, cached).
//  4. purchaseState 0 (purchased) only; pending (2) / cancelled (1) refused; a token Google already consumed/acknowledged without a
//     row here is refused; obfuscatedExternalAccountId (set by the app) must be sha256(accountId).
//  5. orderId -> `purchases` (receipt_id PRIMARY KEY, purchase_token UNIQUE): a replayed orderId or token is refused.
//  6. Grant through the single economy ledger as a server-originated `purchase` txn (ledger.applyServerTxn, same engine grantPurchase).
//  7. Consume (consumables) or acknowledge (one-time starter bundle) with Google. If that fails the grant stands and the row stays
//     acknowledged=0; the client's retry (same token -> 409 already_granted) acknowledges again. Google refunds unacknowledged purchases after 3 days.
import { findItem, isRealMoney, type ShopItem } from '../../src/services/catalog';
import type { VerifiedReceipt } from '../../src/core/economy';
import type { PlayerSave } from '../../src/core/types';
import { authenticate } from './auth';
import { sha256Hex } from './crypto';
import { ensureAuth } from './economy';
import type { Env } from './env';
import { fetchOf } from './google';
import { applyServerTxn, composeSave, logSecurity } from './ledger';
import { err, json, now, readJson } from './util';

export const DEFAULT_PACKAGE = 'com.hemiller.emberfall';
export const PLAY_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const PLAY_API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const GRANTABLE: ShopItem['kind'][] = ['diamond_pack', 'gold_pack', 'pass', 'bundle'];
/** Play product type per catalog kind. One-time items stay owned in Play (acknowledge); the rest are consumed so they can be bought again. */
export const playConsumes = (item: ShopItem): boolean => !item.oneTime;

export const billingMode = (env: Env): 'mock' | 'play' => (env.BILLING_MODE ?? '').trim() === 'play' ? 'play' : 'mock';
export const packageName = (env: Env): string => (env.PLAY_PACKAGE_NAME ?? '').trim() || DEFAULT_PACKAGE;

interface ServiceAccount { client_email: string; private_key: string; token_uri: string }
export function parseServiceAccount(env: Env): ServiceAccount | null {
  const raw = (env.PLAY_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<ServiceAccount>;
    if (typeof j.client_email !== 'string' || typeof j.private_key !== 'string' || !j.private_key.includes('PRIVATE KEY')) return null;
    return { client_email: j.client_email, private_key: j.private_key, token_uri: typeof j.token_uri === 'string' && j.token_uri.startsWith('https://') ? j.token_uri : 'https://oauth2.googleapis.com/token' };
  } catch { return null; }
}

const b64url = (u: Uint8Array): string => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64urlJson = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}
/** Signs the OAuth 2.0 service-account assertion (RS256, WebCrypto). Exported for tests. */
export async function serviceAccountJwt(sa: ServiceAccount, t: number): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key) as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(t / 1000);
  const unsigned = `${b64urlJson({ alg: 'RS256', typ: 'JWT' })}.${b64urlJson({ iss: sa.client_email, scope: PLAY_SCOPE, aud: sa.token_uri, iat, exp: iat + 3600 })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(new Uint8Array(sig))}`;
}

let tokenCache: { email: string; token: string; expiresAt: number } | null = null;
/** Tests only. */
export function resetPlayTokenCache(): void { tokenCache = null; }
async function accessToken(env: Env, sa: ServiceAccount): Promise<string> {
  const t = now(env);
  if (tokenCache && tokenCache.email === sa.client_email && tokenCache.expiresAt > t + 60_000) return tokenCache.token;
  const res = await fetchOf(env)(sa.token_uri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: await serviceAccountJwt(sa, t) }).toString() });
  if (!res.ok) throw new PlayError('play_auth_failed', 503, `token HTTP ${res.status}`);
  const j = await res.json() as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new PlayError('play_auth_failed', 503, 'no access_token');
  tokenCache = { email: sa.client_email, token: j.access_token, expiresAt: t + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

class PlayError extends Error { constructor(public readonly code: string, public readonly status: number, m: string) { super(m); } }

/** The fields of a ProductPurchase we read (androidpublisher v3 purchases.products). */
export interface ProductPurchase {
  purchaseState?: number; consumptionState?: number; acknowledgementState?: number; orderId?: string; productId?: string;
  purchaseTimeMillis?: string; obfuscatedExternalAccountId?: string; purchaseType?: number; kind?: string;
}
const tokenUrl = (pkg: string, sku: string, token: string) => `${PLAY_API}/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(sku)}/tokens/${encodeURIComponent(token)}`;

async function playCall(env: Env, sa: ServiceAccount, url: string, method: 'GET' | 'POST'): Promise<Response> {
  const tok = await accessToken(env, sa);
  let res = await fetchOf(env)(url, { method, headers: { Authorization: `Bearer ${tok}`, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) }, ...(method === 'POST' ? { body: '{}' } : {}) });
  if (res.status === 401) { tokenCache = null; res = await fetchOf(env)(url, { method, headers: { Authorization: `Bearer ${await accessToken(env, sa)}`, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) }, ...(method === 'POST' ? { body: '{}' } : {}) }); }
  return res;
}
async function getPurchase(env: Env, sa: ServiceAccount, pkg: string, sku: string, token: string): Promise<ProductPurchase> {
  const res = await playCall(env, sa, tokenUrl(pkg, sku, token), 'GET');
  if (res.status === 400 || res.status === 404 || res.status === 410) throw new PlayError('purchase_not_found', 402, `products.get HTTP ${res.status}`);
  if (res.status === 401 || res.status === 403) throw new PlayError('play_auth_failed', 503, `products.get HTTP ${res.status}`);
  if (!res.ok) throw new PlayError('play_unavailable', 502, `products.get HTTP ${res.status}`);
  return await res.json() as ProductPurchase;
}
/** Consume (consumables) or acknowledge (one-time). True when Google confirmed it. Never throws. */
async function finish(env: Env, sa: ServiceAccount, pkg: string, item: ShopItem, token: string): Promise<boolean> {
  try {
    const res = await playCall(env, sa, `${tokenUrl(pkg, item.sku, token)}:${playConsumes(item) ? 'consume' : 'acknowledge'}`, 'POST');
    return res.ok;
  } catch { return false; }
}

interface PurchaseRow { receipt_id: string; purchase_token: string; account_id: string; sku: string; state: string; acknowledged: number; verified_at: number }
const receiptOf = (row: Pick<PurchaseRow, 'receipt_id' | 'sku' | 'verified_at'>): VerifiedReceipt => ({ sku: row.sku, receiptId: row.receipt_id, provider: 'google_play', verifiedBy: 'server', at: row.verified_at });
/** The app sets this as Play's obfuscatedAccountId (max 64 chars): sha256 hex of the cloud account id. */
export const obfuscatedAccountId = (accountId: string): Promise<string> => sha256Hex(accountId);

async function currentSave(env: Env, accountId: string, state: PlayerSave): Promise<PlayerSave> {
  const stored = await env.DB.prepare('SELECT json FROM saves WHERE account_id = ?').bind(accountId).first<{ json: string }>();
  return composeSave(state, stored ? JSON.parse(stored.json) as PlayerSave : null, false);
}

export async function verifyPurchase(req: Request, env: Env): Promise<Response> {
  if (billingMode(env) !== 'play') return err('not_configured', 503, { billingMode: 'mock', detail: 'Real-money purchases are off on this server (BILLING_MODE is not "play").' });
  const sa = parseServiceAccount(env);
  if (!sa) return err('not_configured', 503, { billingMode: 'play', detail: 'PLAY_SERVICE_ACCOUNT_JSON is missing or invalid.' });
  const u = await authenticate(req, env);
  if (!u) return err('unauthorized', 401);
  const body = await readJson(req, 10_000);
  if (!body) return err('invalid_body', 400);
  const sku = body.sku, token = body.purchaseToken;
  if (typeof token !== 'string' || token.length < 8 || token.length > 4096) return err('invalid_token', 400);
  const item = typeof sku === 'string' ? findItem(sku) : undefined;
  if (!item || !isRealMoney(item) || !GRANTABLE.includes(item.kind)) return err('unknown_sku', 400);
  const pkg = packageName(env);
  if (body.packageName !== undefined && body.packageName !== pkg) { await logSecurity(env, u.accountId, 'purchase_rejected', { reason: 'wrong_package', sku }); return err('wrong_package', 400); }

  // A token we have seen: the same player retrying gets its receipt back (and a second try at acknowledging); anyone else is refused.
  const seen = await env.DB.prepare('SELECT * FROM purchases WHERE purchase_token = ?').bind(token).first<PurchaseRow>();
  if (seen) {
    if (seen.account_id !== u.accountId || seen.sku !== item.sku) { await logSecurity(env, u.accountId, 'purchase_rejected', { reason: 'receipt_in_use', sku }); return err('receipt_in_use', 409); }
    if (seen.state !== 'granted') return err('purchase_rejected', 409, { state: seen.state });
    let acknowledged = !!seen.acknowledged;
    if (!acknowledged && await finish(env, sa, pkg, item, token)) { acknowledged = true; await env.DB.prepare('UPDATE purchases SET acknowledged = 1 WHERE receipt_id = ?').bind(seen.receipt_id).run(); }
    await ensureAuth(env, u.accountId);
    const st = await env.DB.prepare('SELECT json FROM auth_state WHERE account_id = ?').bind(u.accountId).first<{ json: string }>();
    return err('already_granted', 409, { receipt: receiptOf(seen), acknowledged, save: await currentSave(env, u.accountId, JSON.parse(st!.json) as PlayerSave) });
  }

  let p: ProductPurchase;
  try { p = await getPurchase(env, sa, pkg, item.sku, token); }
  catch (e) { const x = e as PlayError; await logSecurity(env, u.accountId, 'purchase_rejected', { reason: x.code ?? 'play_error', sku }); return err(x.code ?? 'play_unavailable', x.status ?? 502); }
  const refuse = async (reason: string, status = 402) => { await logSecurity(env, u.accountId, 'purchase_rejected', { reason, sku, orderId: p.orderId ?? null }); return err(reason, status); };
  if (p.productId !== undefined && p.productId !== item.sku) return refuse('sku_mismatch', 400);
  if (p.purchaseState === 2) return refuse('purchase_pending');
  if (p.purchaseState !== 0) return refuse('purchase_cancelled');
  if (p.consumptionState === 1) return refuse('already_consumed', 409);
  if (p.acknowledgementState === 1) return refuse('already_acknowledged', 409);
  if (typeof p.orderId !== 'string' || !p.orderId) return refuse('no_order_id');
  if (p.obfuscatedExternalAccountId !== undefined && p.obfuscatedExternalAccountId !== await obfuscatedAccountId(u.accountId)) return refuse('account_mismatch', 409);

  const t = now(env);
  const replay = await env.DB.prepare('SELECT 1 AS x FROM purchases WHERE receipt_id = ?').bind(p.orderId).first();
  if (replay) return refuse('order_replayed', 409);
  try {
    await env.DB.prepare("INSERT INTO purchases (receipt_id, purchase_token, account_id, sku, state, acknowledged, verified_at) VALUES (?, ?, ?, ?, 'verified', 0, ?)").bind(p.orderId, token, u.accountId, item.sku, t).run();
  } catch { return refuse('order_replayed', 409); }

  const receipt: VerifiedReceipt = { sku: item.sku, receiptId: p.orderId, provider: 'google_play', verifiedBy: 'server', at: t };
  await ensureAuth(env, u.accountId);
  const g = await applyServerTxn(env, u.accountId, (e, s) => e.grantPurchase(s, item.sku, receipt));
  if (!g.txn) {
    // Paid but not grantable (e.g. the one-time starter pack already owned). Not consumed or acknowledged: Google refunds it after 3 days.
    await env.DB.prepare("UPDATE purchases SET state = 'rejected' WHERE receipt_id = ?").bind(p.orderId).run();
    await logSecurity(env, u.accountId, 'purchase_rejected', { reason: 'grant_refused', detail: g.rejected, sku, orderId: p.orderId });
    return err('grant_refused', 409, { reason: g.rejected?.reason ?? 'unknown' });
  }
  await env.DB.prepare("UPDATE purchases SET state = 'granted' WHERE receipt_id = ?").bind(p.orderId).run();
  const acknowledged = await finish(env, sa, pkg, item, token);
  if (acknowledged) await env.DB.prepare('UPDATE purchases SET acknowledged = 1 WHERE receipt_id = ?').bind(p.orderId).run();
  else await logSecurity(env, u.accountId, 'purchase_ack_failed', { sku, orderId: p.orderId });
  return json({ ...receipt, acknowledged, test: p.purchaseType === 0, nonce: g.state.rngNonce, txn: g.txn, save: await currentSave(env, u.accountId, g.state) });
}
