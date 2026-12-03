// Runs a TypeScript script with the project's vite config (no tsx/vite-node needed):
//   node scripts/run-ts.mjs scripts/build-content-pack.ts [args...]
import { createServer } from 'vite';
import { resolve } from 'node:path';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/run-ts.mjs <file.ts> [args]'); process.exit(2); }
const server = await createServer({ appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false }, logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  const mod = await server.ssrLoadModule(resolve(file));
  if (typeof mod.default === 'function') await mod.default(process.argv.slice(3));
} catch (e) { console.error(e); process.exitCode = 1; }
finally { await server.close(); }
