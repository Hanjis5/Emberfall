// Single place for environment/back-end targets. Release builds never include admin code (see vite.config.ts).
export const CONFIG = {
  apiBase: import.meta.env.VITE_API_BASE ?? 'https://api.hemiller.com',      // Cloudflare Worker (D1)
  filesBase: import.meta.env.VITE_FILES_BASE ?? 'https://files.hemiller.com', // R2 public bucket (art + content packs)
  onlineEnabled: import.meta.env.VITE_ONLINE === '1',                          // false = fully local
  adminEnabled: import.meta.env.VITE_ENABLE_ADMIN === '1',                     // false in release builds
  saveVersion: 2,
} as const;
