// Emits an upload-ready content pack for R2 (files.hemiller.com):
//   dist-content/content-v<N>.json   -> upload to  content/content-v<N>.json
//   dist-content/manifest.json       -> upload to  content/manifest.json   (upload LAST; it is what clients poll)
// Run:  npm run content:build     (= node scripts/run-ts.mjs scripts/build-content-pack.ts)
// Local only: this script never uploads anything.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildBundledPack, sha256Hex, validateContentPack } from '../src/services/content';

export default async function main(): Promise<void> {
  const pack = buildBundledPack();
  const v = validateContentPack(pack);
  if (!v.ok) { console.error('Content pack invalid:\n - ' + v.errors.join('\n - ')); process.exitCode = 1; return; }
  const text = JSON.stringify(pack);
  const file = `content-v${pack.version}.json`;
  const manifest = { version: pack.version, url: `content/${file}`, sha256: await sha256Hex(text), minAppVersion: pack.minAppVersion };
  mkdirSync('dist-content', { recursive: true });
  writeFileSync(`dist-content/${file}`, text);
  writeFileSync('dist-content/manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote dist-content/${file} (${(text.length / 1024).toFixed(0)} KiB), manifest sha256=${manifest.sha256}`);
}
