/**
 * Google sign-in on the device: gets a Google ID token, which ONLY the server can turn into a session (POST /v1/auth/google verifies
 * the signature, issuer, audience and expiry). The app never trusts the token's contents itself.
 *
 * Behind an interface so the UI does not depend on the plugin:
 *   CapacitorGoogleSignIn   native Android, via @capgo/capacitor-social-login (Credential Manager). Loaded lazily.
 *   UnavailableGoogleSignIn web/dev builds, or VITE_GOOGLE_CLIENT_ID empty: `available` is false and the button is hidden.
 */
import { CONFIG } from '../core/config';

export interface GoogleIdToken { idToken: string; email: string | null }
export interface GoogleSignInService {
  /** False hides every Google button. */
  readonly available: boolean;
  signIn(): Promise<GoogleIdToken>;
}
export class GoogleSignInError extends Error {
  constructor(public readonly code: 'unavailable' | 'cancelled' | 'no_id_token' | 'failed', m: string) { super(m); this.name = 'GoogleSignInError'; }
}

/** The slice of @capgo/capacitor-social-login this app uses (kept structural so tests can fake it). */
export interface SocialLoginLike {
  initialize(o: { google: { webClientId: string; mode?: 'online' } }): Promise<void>;
  login(o: { provider: 'google'; options: { scopes?: string[] } }): Promise<{ provider: string; result: { idToken?: string | null; profile?: { email?: string | null } | null; responseType?: string } }>;
  logout?(o: { provider: 'google' }): Promise<void>;
}

export class UnavailableGoogleSignIn implements GoogleSignInService {
  readonly available = false;
  async signIn(): Promise<GoogleIdToken> { throw new GoogleSignInError('unavailable', 'Google sign-in is not available in this build.'); }
}

export class CapacitorGoogleSignIn implements GoogleSignInService {
  readonly available = true;
  private ready: Promise<SocialLoginLike> | null = null;
  constructor(private readonly webClientId: string, private readonly load: () => Promise<SocialLoginLike> = loadSocialLogin) {}
  private plugin(): Promise<SocialLoginLike> {
    this.ready ??= this.load().then(async (p) => { await p.initialize({ google: { webClientId: this.webClientId, mode: 'online' } }); return p; })
      .catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }
  async signIn(): Promise<GoogleIdToken> {
    let r: Awaited<ReturnType<SocialLoginLike['login']>>;
    try { r = await (await this.plugin()).login({ provider: 'google', options: { scopes: ['email', 'profile'] } }); }
    catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      throw new GoogleSignInError(/cancel/i.test(m) ? 'cancelled' : 'failed', m);
    }
    const idToken = r?.result?.idToken;
    if (!idToken) throw new GoogleSignInError('no_id_token', 'Google did not return an ID token.');
    return { idToken, email: r.result.profile?.email ?? null };
  }
}

async function loadSocialLogin(): Promise<SocialLoginLike> {
  const m = await import('@capgo/capacitor-social-login');
  return m.SocialLogin as unknown as SocialLoginLike;
}

const isNative = (): boolean => !!(globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

/** The Google sign-in for this build: native app + online build + a configured client id, else unavailable (button hidden). */
export function createGoogleSignIn(o: { clientId?: string; online?: boolean; native?: boolean; load?: () => Promise<SocialLoginLike> } = {}): GoogleSignInService {
  const clientId = (o.clientId ?? CONFIG.googleClientId).trim();
  const online = o.online ?? CONFIG.onlineEnabled;
  const native = o.native ?? isNative();
  return clientId && online && native ? new CapacitorGoogleSignIn(clientId, o.load) : new UnavailableGoogleSignIn();
}
