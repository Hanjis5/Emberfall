// Release gate: builds in production mode and fails if admin/cheat code leaked into dist/.
//   npm run verify:release            (or: node scripts/verify-release.mjs [--no-build] [--dir dist])
// Production mode forces __ADMIN_BUILD__=false (vite.config.ts), so `if (__ADMIN_BUILD__) await import('../admin')` is dead code.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : 'dist';
const FORBIDDEN = ['grantAllHeroes', 'adminLog', 'renderAdminPanel', 'clearAllStages', 'resetDailyQuests', 'Wipe save', 'VITE_ADMIN_BOOTSTRAP_PASSWORD'];

if (!args.includes('--no-build')) {
  const r = spawnSync('npx', ['vite', 'build', '--mode', 'production', '--outDir', dir, '--emptyOutDir'], { stdio: 'inherit', env: { ...process.env, VITE_ENABLE_ADMIN: '1' } });
  if (r.status !== 0) { console.error('vite build failed'); process.exit(r.status ?? 1); }
}
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dir).filter((f) => /\.(js|mjs|html|css|map)$/.test(f));
const leaks = [];
for (const f of files) { const t = readFileSync(f, 'utf8'); for (const s of FORBIDDEN) if (t.includes(s)) leaks.push(`${f}: contains "${s}"`); }
if (leaks.length) { console.error('RELEASE BLOCKED: admin code found in production bundle:\n' + leaks.join('\n')); process.exit(1); }
console.log(`verify-release OK: ${files.length} files in ${dir}/ contain no admin code.`);
