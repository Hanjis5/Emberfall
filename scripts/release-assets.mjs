// Generates Android launcher icons (legacy + adaptive layers) and splash PNGs from procedural SVG lantern art.
// Renders with the headless Chromium in /opt/playwright-browsers (override with CHROME_BIN).
// Usage: node scripts/release-assets.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const res = join(root, 'android/app/src/main/res');
const chrome = process.env.CHROME_BIN || '/opt/playwright-browsers/chromium-current';
const tmp = join(root, 'android-notes/.render-tmp');
mkdirSync(tmp, { recursive: true });

const INK = '#0b0710';
const defs = `<defs>
 <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffd27a" stop-opacity=".95"/><stop offset=".45" stop-color="#ff8a3d" stop-opacity=".45"/><stop offset="1" stop-color="#ff8a3d" stop-opacity="0"/></radialGradient>
 <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#141f36"/><stop offset=".6" stop-color="#0c1424"/><stop offset="1" stop-color="#060a13"/></linearGradient>
 <linearGradient id="body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe49a"/><stop offset=".5" stop-color="#ffb347"/><stop offset="1" stop-color="#ff7a2e"/></linearGradient>
 <linearGradient id="metal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe49a"/><stop offset="1" stop-color="#a8741a"/></linearGradient>
</defs>`;
// Lantern drawn on a 108x108 canvas, safe zone = centre 66x66.
const lantern = `<g stroke="${INK}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
 <circle cx="54" cy="58" r="30" fill="url(#glow)" stroke="none"/>
 <path d="M54 22V30" fill="none" stroke-width="3" stroke="#f2c14e"/>
 <path d="M48 30a6 6 0 0 1 12 0" fill="none" stroke="#f2c14e" stroke-width="2.5"/>
 <path d="M40 40L47 31H61L68 40Z" fill="url(#metal)"/>
 <path d="M42 40H66V68Q66 72 62 72H46Q42 72 42 68Z" fill="url(#body)"/>
 <path d="M54 46C60 53 60 60 54 66C48 60 48 53 54 46Z" fill="#fff4cf" stroke="#c4361f" stroke-width="1.5"/>
 <path d="M42 54H66M54 40V72" stroke="${INK}" stroke-opacity=".55" stroke-width="1.6" fill="none"/>
 <path d="M38 72H70L67 78H41Z" fill="url(#metal)"/>
</g>`;
const stars = [[14,16,1.2],[90,12,1],[22,88,1],[94,80,1.3],[8,50,.9],[100,46,.9],[70,10,.8],[30,8,.8]]
  .map(([x,y,r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#f3e9d2" opacity=".7"/>`).join('');

const svgDoc = (w, h, vb, inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vb}">${defs}${inner}</svg>`;
const full = svgDoc; // alias
const layers = {
  background: `<rect width="108" height="108" fill="url(#bg)"/>${stars}`,
  foreground: lantern,
  legacy: `<rect width="108" height="108" fill="url(#bg)"/>${stars}<g transform="translate(54 54) scale(1.25) translate(-54 -54)">${lantern}</g>`,
};
const jobs = []; // {file, svg, w, h, transparent}
const add = (file, w, h, svg, transparent = false) => jobs.push({ file, w, h, svg, transparent });

const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(dens)) {
  const dir = join(res, `mipmap-${d}`);
  add(join(dir, 'ic_launcher_foreground.png'), 108 * k, 108 * k, svgDoc(108 * k, 108 * k, '0 0 108 108', layers.foreground), true);
  add(join(dir, 'ic_launcher.png'), 48 * k, 48 * k, svgDoc(48 * k, 48 * k, '0 0 108 108', `<clipPath id="r"><rect x="6" y="6" width="96" height="96" rx="18"/></clipPath><g clip-path="url(#r)">${layers.legacy}</g>`), true);
  add(join(dir, 'ic_launcher_round.png'), 48 * k, 48 * k, svgDoc(48 * k, 48 * k, '0 0 108 108', `<clipPath id="r"><circle cx="54" cy="54" r="48"/></clipPath><g clip-path="url(#r)">${layers.legacy}</g>`), true);
}
// Play Store 512 icon (kept out of res; upload in Play Console)
add(join(root, 'android-notes/play-store-icon-512.png'), 512, 512, svgDoc(512, 512, '0 0 108 108', layers.legacy));
// Splash: portrait + (unused but expected) landscape per density.
const splashSizes = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
const splashSvg = (w, h) => {
  const s = Math.min(w, h) * 0.55 / 108; // lantern size
  const sky = Array.from({ length: 40 }, (_, i) => { const x = (i * 9301 + 49297) % 233280 / 233280 * w, y = (i * 7919 + 1237) % 233280 / 233280 * h; return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.6 + (i % 3) * 0.5) * Math.min(w, h) / 320}" fill="#f3e9d2" opacity="${0.35 + (i % 4) * 0.12}"/>`; }).join('');
  return svgDoc(w, h, `0 0 ${w} ${h}`, `<rect width="${w}" height="${h}" fill="url(#bg)"/>${sky}<g transform="translate(${w / 2 - 54 * s} ${h / 2 - 58 * s}) scale(${s})">${lantern}</g>`);
};
for (const [d, [w, h]] of Object.entries(splashSizes)) {
  add(join(res, `drawable-port-${d}`, 'splash.png'), w, h, splashSvg(w, h));
  add(join(res, `drawable-land-${d}`, 'splash.png'), h, w, splashSvg(h, w));
}
add(join(res, 'drawable', 'splash.png'), 480, 800, splashSvg(480, 800));

for (const [i, j] of jobs.entries()) {
  const svgPath = join(tmp, `a${i}.svg`);
  const html = join(tmp, `a${i}.html`);
  writeFileSync(svgPath, j.svg);
  writeFileSync(html, `<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:transparent}svg{display:block}</style>${j.svg}`);
  mkdirSync(dirname(j.file), { recursive: true });
  execFileSync(chrome, ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
    `--window-size=${Math.round(j.w)},${Math.round(j.h)}`, `--screenshot=${j.file}`, `file://${html}`], { stdio: 'pipe' });
}
rmSync(tmp, { recursive: true, force: true });
console.log(`release-assets: rendered ${jobs.length} PNGs`);
