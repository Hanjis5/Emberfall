// Test-only RSA keys and a fake Google: JWKS endpoint, signed ID tokens, OAuth token endpoint and Play Developer API stubs.
const b64url = (u: Uint8Array | ArrayBuffer): string => { let s = ''; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

export interface TestKey { kid: string; priv: CryptoKey; jwk: JsonWebKey & { kid: string } }
export async function makeKey(kid: string): Promise<TestKey> {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { kid, priv: kp.privateKey, jwk: { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', use: 'sig', kid } };
}
export async function signJwt(key: TestKey, payload: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const h = enc({ alg: 'RS256', typ: 'JWT', kid: key.kid, ...header }), p = enc(payload);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.priv, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}
/** PKCS#8 PEM of a test private key (what a service-account JSON carries). */
export async function pemOf(key: TestKey): Promise<string> {
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', key.priv));
  let s = ''; for (const b of der) s += String.fromCharCode(b);
  return `-----BEGIN PRIVATE KEY-----\n${btoa(s).replace(/.{64}/g, '$&\n')}\n-----END PRIVATE KEY-----\n`;
}

export const CLIENT_ID = '1234-test.apps.googleusercontent.com';
export function idClaims(t: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const s = Math.floor(t / 1000);
  return { iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1000001', email: 'player@gmail.com', email_verified: true, iat: s - 10, exp: s + 3600, ...extra };
}
