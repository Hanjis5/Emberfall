// Google ID token verification (Sign in with Google / Credential Manager). WebCrypto only; no Google SDK.
// The token is a JWT signed RS256 by one of Google's rotating keys (JWKS). We check: signature, alg, kid, iss, aud (our
// GOOGLE_CLIENT_ID, comma-separated list allowed), exp / iat / nbf with a small clock skew, and sub. email_verified is
// returned for the caller to require.
import type { Env } from './env';
import { now } from './util';

export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
/** Allowed difference between Google's clock and ours. */
export const ID_TOKEN_SKEW_MS = 2 * 60_000;
const JWKS_DEFAULT_TTL_MS = 3_600_000;
/** An unknown kid forces a refetch (key rotation), but at most this often. */
const JWKS_MIN_REFETCH_MS = 60_000;

export const fetchOf = (env: Env): typeof fetch => env.FETCH ?? ((...a: Parameters<typeof fetch>) => fetch(...a));

const unb64url = (s: string): Uint8Array => {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const b64urlJson = (s: string): Record<string, unknown> | null => {
  try { const v = JSON.parse(new TextDecoder().decode(unb64url(s))); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
};

interface JwksCache { keys: Map<string, CryptoKey>; expiresAt: number; fetchedAt: number }
let jwks: JwksCache | null = null;
/** Tests only. */
export function resetGoogleJwksCache(): void { jwks = null; }

const maxAgeMs = (res: Response): number => {
  const m = /max-age=(\d+)/i.exec(res.headers.get('Cache-Control') ?? '');
  return m ? Math.min(Number(m[1]) * 1000, 24 * JWKS_DEFAULT_TTL_MS) : JWKS_DEFAULT_TTL_MS;
};

async function loadJwks(env: Env, t: number): Promise<JwksCache> {
  const res = await fetchOf(env)(GOOGLE_JWKS_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`jwks HTTP ${res.status}`);
  const body = await res.json() as { keys?: (JsonWebKey & { kid?: string; alg?: string; use?: string })[] };
  const keys = new Map<string, CryptoKey>();
  for (const k of body.keys ?? []) {
    if (!k.kid || k.kty !== 'RSA' || (k.alg && k.alg !== 'RS256') || (k.use && k.use !== 'sig')) continue;
    keys.set(k.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  return { keys, fetchedAt: t, expiresAt: t + maxAgeMs(res) };
}

async function keyFor(env: Env, kid: string, t: number): Promise<CryptoKey | null> {
  if (!jwks || jwks.expiresAt <= t) jwks = await loadJwks(env, t);
  let k = jwks.keys.get(kid);
  if (!k && t - jwks.fetchedAt >= JWKS_MIN_REFETCH_MS) { jwks = await loadJwks(env, t); k = jwks.keys.get(kid); }
  return k ?? null;
}

export interface GoogleClaims { sub: string; email: string | null; emailVerified: boolean; name: string | null; aud: string; iat: number; exp: number }
export type IdTokenResult = { ok: true; claims: GoogleClaims } | { ok: false; reason: string };

/** Client ids from GOOGLE_CLIENT_ID (comma-separated). Empty = Google sign-in not configured. */
export const googleClientIds = (env: Env): string[] => (env.GOOGLE_CLIENT_ID ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export async function verifyGoogleIdToken(env: Env, token: unknown): Promise<IdTokenResult> {
  const audiences = googleClientIds(env);
  if (!audiences.length) return { ok: false, reason: 'not_configured' };
  if (typeof token !== 'string' || token.length > 8192) return { ok: false, reason: 'malformed' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const header = b64urlJson(parts[0]!), payload = b64urlJson(parts[1]!);
  if (!header || !payload) return { ok: false, reason: 'malformed' };
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') return { ok: false, reason: 'bad_alg' };
  const t = now(env);
  let key: CryptoKey | null;
  try { key = await keyFor(env, header.kid, t); } catch { return { ok: false, reason: 'jwks_unavailable' }; }
  if (!key) return { ok: false, reason: 'unknown_kid' };
  let sigOk = false;
  try { sigOk = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]!) as BufferSource, new TextEncoder().encode(`${parts[0]}.${parts[1]}`)); } catch { sigOk = false; }
  if (!sigOk) return { ok: false, reason: 'bad_signature' };
  if (typeof payload.iss !== 'string' || !GOOGLE_ISSUERS.has(payload.iss)) return { ok: false, reason: 'bad_issuer' };
  const aud = payload.aud;
  if (typeof aud !== 'string' || !audiences.includes(aud)) return { ok: false, reason: 'bad_audience' };
  const exp = Number(payload.exp) * 1000, iat = Number(payload.iat) * 1000;
  if (!Number.isFinite(exp) || !Number.isFinite(iat)) return { ok: false, reason: 'malformed' };
  if (exp + ID_TOKEN_SKEW_MS <= t) return { ok: false, reason: 'expired' };
  if (iat - ID_TOKEN_SKEW_MS > t) return { ok: false, reason: 'issued_in_future' };
  if (payload.nbf !== undefined && Number(payload.nbf) * 1000 - ID_TOKEN_SKEW_MS > t) return { ok: false, reason: 'not_yet_valid' };
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255) return { ok: false, reason: 'malformed' };
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : null;
  return { ok: true, claims: { sub: payload.sub, email, emailVerified: payload.email_verified === true || payload.email_verified === 'true', name: typeof payload.name === 'string' ? payload.name : null, aud, iat, exp } };
}
