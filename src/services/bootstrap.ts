/**
 * Single wiring point. UI/main call `await createGameServices()` once; nothing else constructs services.
 *   local  (CONFIG.onlineEnabled=false): systemClock, LocalSaveService, BundledContentProvider, LocalPlaceholderVerifier, mock billing
 *   online (VITE_ONLINE=1): OffsetClock synced from API responses, local saves + CloudService (cloud mirror), RemoteContentProvider
 *          (cache -> bundled fallback), RemoteReceiptVerifier, GooglePlayBillingProvider.
 * The economy is always the LocalEconomyService (optimistic client); online, the Worker re-validates its ledger.
 */
import { CONFIG } from '../core/config';
import { OffsetClock, systemClock, type Clock } from '../core/clock';
import type { ContentPack } from '../core/content';
import { hashSeed, txnSeed } from '../core/rng';
import type { PlayerSave } from '../core/types';
import { setActiveContent } from '../data/registry';
import { LocalAuthService, type AuthService } from './auth';
import { BundledContentProvider, RemoteContentProvider, buildBundledPack, checkServerContent, type ServerContentCheck } from './content';
import { createLocalEconomy, type LocalEconomyService } from './economy';
import { GooglePlayBillingProvider, LocalMockPurchaseProvider, UnavailablePurchaseProvider, LocalPlaceholderVerifier, RemoteReceiptVerifier, type PurchaseProvider, type ReceiptVerifier } from './purchases';
import { ApiClient, KeyValueOfflineQueue } from './remote/api';
import { createGoogleSignIn, UnavailableGoogleSignIn, type GoogleSignInService } from './googleSignIn';
import { CloudService } from './remote/cloud';
import { LocalFileMailProvider, RemoteMailProvider, type MailProvider } from './mail';
import { LocalHashedPromoProvider, RemotePromoProvider, type PromoProvider } from './promo';
import { TxnHistory } from './history';
import { LocalSaveService, type SaveService } from './save';
import { getDefaultStore, type KeyValueStore } from './storage';

export interface GameServices {
  clock: Clock;
  store: KeyValueStore;
  auth: AuthService;
  saves: SaveService;
  economy: LocalEconomyService;
  content: ContentPack;
  /** Online only: does the server replay with this pack, and is this app new enough for it? null when local. */
  contentCheck: Promise<ServerContentCheck> | null;
  purchaseProvider: PurchaseProvider;
  verifier: ReceiptVerifier;
  mail: MailProvider;
  /** Google sign-in (native + online + VITE_GOOGLE_CLIENT_ID only; otherwise `available` is false and the UI hides it). */
  googleSignIn: GoogleSignInService;
  promos: PromoProvider;
  /** Seed for a battle/summon claim, derived from the active save's nonce. Call bindSave first. */
  newSeed(kind: string): number;
  /** Tells the seeder where the current save lives (UI: `bindSave(() => currentSave)`). */
  bindSave(getSave: () => PlayerSave | null): void;
  /** The complete txn log of a local account (what a new cloud account is built from). One instance per account. */
  history(accountId: string): TxnHistory;
  /** null when running locally. */
  api: ApiClient | null;
  /** Online account + cloud save; null when running locally (VITE_ONLINE=0). */
  cloud: CloudService | null;
}
export interface BootOptions { store?: KeyValueStore; clock?: Clock; online?: boolean; fetch?: typeof fetch; getSave?: () => PlayerSave | null; getToken?: () => string | null }

/**
 * Deterministic per-account seeds: hash(txnSeed(account, 'seed:'+kind, rngNonce), calls-since-nonce-change). Calls within
 * one nonce get distinct seeds; the economy bumps the nonce on every committed txn. The server cannot recompute the
 * call counter, so it treats claim.seed as client-chosen but single-use (stored in D1) and replays outcomes from it.
 */
export function createSeeder(getSave: () => PlayerSave | null): (kind: string) => number {
  let lastNonce = -1, calls = 0;
  return (kind) => {
    const s = getSave();
    if (!s) throw new Error('newSeed: no active save (call bindSave first)');
    if (s.rngNonce !== lastNonce) { lastNonce = s.rngNonce; calls = 0; }
    return hashSeed(txnSeed(s.accountId, 'seed:' + kind, s.rngNonce), calls++);
  };
}

export async function createGameServices(opts: BootOptions = {}): Promise<GameServices> {
  const online = opts.online ?? CONFIG.onlineEnabled;
  const baseUrl: string = (import.meta as unknown as { env: { BASE_URL?: string } }).env.BASE_URL ?? './';
  const store = opts.store ?? getDefaultStore();
  const offset = online && !opts.clock ? new OffsetClock(systemClock) : null;
  const clock: Clock = opts.clock ?? offset ?? systemClock;
  const cloud = online ? new CloudService(store, () => clock.now()) : null;
  const api = online ? new ApiClient({ fetch: opts.fetch, getToken: opts.getToken ?? (() => cloud?.token() ?? null), clock: offset ?? undefined, queue: new KeyValueOfflineQueue(store, () => clock.now()) }) : null;
  if (cloud && api) { cloud.bind(api); await cloud.init(); }

  const local = new LocalSaveService({ store, clock });
  const saves: SaveService = local;
  const auth = new LocalAuthService({ store, clock, onAccountDeleted: async (id) => { await saves.delete(id).catch(() => undefined); } });
  const provider = online ? new RemoteContentProvider({ store, fetch: opts.fetch }) : new BundledContentProvider();
  const content = await provider.load().catch(() => buildBundledPack());
  setActiveContent(content);

  const histories = new Map<string, TxnHistory>();
  let getSave = opts.getSave ?? (() => null);
  const seed = createSeeder(() => getSave());
  return {
    clock, store, auth, saves, api, cloud, content,
    contentCheck: api ? checkServerContent(api, content) : null,
    googleSignIn: online ? createGoogleSignIn({ online }) : new UnavailableGoogleSignIn(),
    history: (id) => (histories.get(id) ?? histories.set(id, new TxnHistory(store, id)).get(id)!),
    economy: createLocalEconomy({ clock, content }),
    purchaseProvider: online ? new GooglePlayBillingProvider() : CONFIG.testBuild ? new LocalMockPurchaseProvider() : new UnavailablePurchaseProvider(),
    verifier: api ? new RemoteReceiptVerifier(api) : new LocalPlaceholderVerifier(clock),
    mail: api ? new RemoteMailProvider(api, () => !!cloud?.session) : new LocalFileMailProvider(`${baseUrl}mail/mail.json`, opts.fetch),
    promos: api ? new RemotePromoProvider(api) : new LocalHashedPromoProvider({ store, url: `${baseUrl}promo/codes.json`, fetchFn: opts.fetch, adminCodes: typeof __ADMIN_BUILD__ !== 'undefined' && __ADMIN_BUILD__ }),
    newSeed: seed,
    bindSave: (g) => { getSave = g; },
  };
}
