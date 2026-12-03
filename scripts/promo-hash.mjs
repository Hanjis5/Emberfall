// Prints the entry to paste into public/promo/codes.json for a promo code (only the hash is stored, never the code).
// Usage: node scripts/promo-hash.mjs CODE [id] [startsAt ISO] [endsAt ISO]
import { webcrypto as crypto } from 'node:crypto';
const [code, id = 'new_code', startsAt = '2026-12-01T00:00:00Z', endsAt = '2027-12-31T00:00:00Z'] = process.argv.slice(2);
if (!code) { console.error('usage: node scripts/promo-hash.mjs CODE [id] [startsAt] [endsAt]'); process.exit(1); }
const SALT = 'emberfall.promo.v1', ITER = 100_000; // must match src/services/promo.ts
const norm = code.toUpperCase().replace(/[\s-]+/g, '');
const enc = new TextEncoder();
const key = await crypto.subtle.importKey('raw', enc.encode(norm), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(SALT), iterations: ITER }, key, 256);
const codeHash = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
console.log(JSON.stringify({ id, codeHash, title: 'Promo reward', body: 'Thanks for playing!', reward: { diamonds: 50 }, startsAt, endsAt }, null, 2));
