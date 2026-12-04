// Password hashing and session tokens (WebCrypto only). Nothing here logs or returns secrets.
// Cloudflare Workers caps PBKDF2 at 100,000 iterations, so that is the production value (the required minimum).
export const PBKDF2_ITERATIONS = 100_000;
export const SALT_BYTES = 16;

const b64 = (u: Uint8Array): string => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (u: Uint8Array): string => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const randomSaltB64 = (): string => b64(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
export async function pbkdf2(password: string, saltB64: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64) as BufferSource, iterations }, key, 256);
  return b64(new Uint8Array(bits));
}
export async function hashPassword(password: string): Promise<{ hash: string; salt: string; iterations: number }> {
  const salt = randomSaltB64();
  return { hash: await pbkdf2(password, salt, PBKDF2_ITERATIONS), salt, iterations: PBKDF2_ITERATIONS };
}
export function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export const newToken = (): string => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const newAccountId = (): string => `acc_${crypto.randomUUID()}`;
