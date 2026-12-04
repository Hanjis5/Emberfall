// SHARED UI CONTRACT (lead-owned). Every screen is `(ctx: AppContext) => Screen`.
import type { PlayerSave } from '../core/types';
import type { Session } from '../services/auth';
import type { Clock } from '../core/clock';
import type { EconomyService } from '../core/economy';
import type { ContentPack } from '../core/content';
import type { SaveService } from '../services/save';
import type { PurchaseProvider, ReceiptVerifier } from '../services/purchases';

export type Route = 'hearth' | 'heroes' | 'campaign' | 'summon' | 'shop' | 'quests' | 'battle' | 'squad' | 'inbox' | 'admin' | 'settings' | 'trials' | 'arena' | 'events' | 'bossrush';

export interface Screen {
  el: HTMLElement;                 // root element, mounted in the shell's content area
  destroy?: () => void;            // clear timers/listeners
}

export interface AppContext {
  session: Session;
  getSave(): PlayerSave;
  /** Immutable update; persists via autosave and re-renders the currency bar. */
  update(fn: (save: PlayerSave) => PlayerSave): void;
  /** Screens MUST NOT: call Date.now/Math.random, import services/storage or services/save, or edit currencies. Use these instead. */
  clock: Clock;                    // only time source
  now(): number;                   // = clock.now()
  economy: EconomyService;         // only way to change gold/diamonds/scrolls/shards/rewards (pass result.save to update())
  content: ContentPack;            // heroes, enemies, chapters, quests, bonds (versioned, may be downloaded later)
  saves: SaveService;              // only for export/import in Settings
  purchaseProvider: PurchaseProvider;  // real-money purchase flow (local mock now, Google Play Billing later)
  verifier: ReceiptVerifier;       // approves receipts before economy.grantPurchase
  newSeed(kind: string): number;   // seeded battle/summon seeds derived from account + nonce (battle claims carry this seed)
  /** Admin-only features exist only when __ADMIN_BUILD__ is true; the shell dynamically imports them behind that flag. */
  navigate(route: Route, params?: Record<string, string>): void;
  params: Record<string, string>;
  toast(message: string, kind?: 'info' | 'good' | 'bad'): void;
  /** Shows a modal; resolves when closed. */
  modal(content: HTMLElement, opts?: { title?: string; dismissable?: boolean }): { close(): void };
  adminState: { godMode: boolean; speedMultiplier: number; infiniteEnergy: boolean; skipBattles: boolean };
}

export type ScreenFactory = (ctx: AppContext) => Screen;
