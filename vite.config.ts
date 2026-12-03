import { defineConfig } from 'vite';
// Release builds (mode=production) exclude admin/cheat code entirely: VITE_ENABLE_ADMIN must be '1' AND mode must not be production.
export default defineConfig(({ mode }) => ({
  base: './',
  build: { target: 'es2022', outDir: 'dist' },
  define: { __ADMIN_BUILD__: JSON.stringify(mode !== 'production' && process.env.VITE_ENABLE_ADMIN === '1') },
  test: { include: ['tests/**/*.test.ts'] },
}));
