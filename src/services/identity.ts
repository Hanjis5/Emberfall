/**
 * Account identity helpers. accountId (core/identity.newAccountId) is stable forever; sign-in methods are
 * LinkedIdentity rows attached to it (local password, guest, Google Play Games, ...).
 */
import type { LinkedIdentity, IdentityProvider } from '../core/identity';
import type { PlayerSave } from '../core/types';
import { NotImplemented } from './save';

export interface ExternalSignIn { provider: IdentityProvider; externalId: string; /** Opaque, one-time; only the server may redeem it. */ serverAuthCode?: string }
export interface ExternalAuthProvider { readonly provider: IdentityProvider; signIn(): Promise<ExternalSignIn> }

/**
 * STUB. Plan: Capacitor plugin wrapping Play Games Services v2 (PlayGamesSdk / GamesSignInClient) returns
 * { playerId, serverAuthCode } after silent/interactive sign-in. The app POSTs the code to
 * `POST /v1/auth/google` (see server/src/index.ts); the Worker exchanges it with Google's token endpoint, reads the
 * verified player id, maps playerId -> accountId in D1 `identities`, and returns a session. If the playerId is already
 * linked to an account, that account is used; otherwise the current account gets the identity (linkIdentity).
 * The client NEVER trusts `playerId` on its own - the server-verified exchange is the proof.
 */
export class GooglePlayGamesAuthProvider implements ExternalAuthProvider {
  readonly provider = 'google_play_games' as const;
  signIn(): Promise<ExternalSignIn> { throw new NotImplemented('GooglePlayGamesAuthProvider.signIn'); }
}

/** Pure and idempotent: adds an identity unless the same provider+externalId is already present. */
export function addIdentity(list: readonly LinkedIdentity[], id: LinkedIdentity): LinkedIdentity[] {
  return list.some((i) => i.provider === id.provider && i.externalId === id.externalId) ? [...list] : [...list, id];
}
export const withIdentities = (save: PlayerSave, identities: LinkedIdentity[]): PlayerSave => ({ ...save, identities });
