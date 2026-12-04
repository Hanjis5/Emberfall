// Single place for environment/back-end targets. Release builds never include admin code (see vite.config.ts).
export const CONFIG = {
  apiBase: import.meta.env.VITE_API_BASE ?? 'https://api.hemiller.com',      // Cloudflare Worker (D1)
  filesBase: import.meta.env.VITE_FILES_BASE ?? 'https://files.hemiller.com', // R2 public bucket (art + content packs)
  onlineEnabled: import.meta.env.VITE_ONLINE === '1',                          // false = fully local
  adminEnabled: import.meta.env.VITE_ENABLE_ADMIN === '1',                     // false in release builds
  /** Test builds only: mock billing (no real charge) and the FPS meter. Release builds leave VITE_TEST_BUILD unset. */
  testBuild: import.meta.env.DEV || import.meta.env.VITE_TEST_BUILD === '1',
  /** Google sign-in: the OAuth *Web* client id (passed to the plugin as webClientId; ID tokens carry it as `aud`). Empty = no Google button. */
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim(),
  /** 'mock' (default): LocalMockPurchaseProvider in test builds, nothing purchasable otherwise. 'play': Google Play Billing (native app + online only). */
  billingMode: (import.meta.env.VITE_BILLING_MODE === 'play' ? 'play' : 'mock') as 'mock' | 'play',
  saveVersion: 2,
} as const;
