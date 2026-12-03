// Single place for environment/back-end targets. Release builds never include admin code (see vite.config.ts).
export const CONFIG = {
  apiBase: import.meta.env.VITE_API_BASE ?? 'https://api.hemiller.com',      // Cloudflare Worker (D1)
  filesBase: import.meta.env.VITE_FILES_BASE ?? 'https://files.hemiller.com', // R2 public bucket (art + content packs)
  onlineEnabled: import.meta.env.VITE_ONLINE === '1',                          // false = fully local
  adminEnabled: import.meta.env.VITE_ENABLE_ADMIN === '1',                     // false in release builds
  /** Test builds only: mock billing (no real charge) and the FPS meter. Release builds leave VITE_TEST_BUILD unset. */
  testBuild: import.meta.env.DEV || import.meta.env.VITE_TEST_BUILD === '1',
  saveVersion: 2,
} as const;
