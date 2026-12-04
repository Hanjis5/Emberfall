// ACCOUNT IDENTITY. accountId is a stable random UUID minted at first run and NEVER changes; sign-in methods attach to it.
export type IdentityProvider = 'local_password' | 'guest' | 'google_play_games' | 'google';
export interface LinkedIdentity { provider: IdentityProvider; externalId: string; linkedAt: number }
export const newAccountId = (): string => 'acc_' + crypto.randomUUID();
