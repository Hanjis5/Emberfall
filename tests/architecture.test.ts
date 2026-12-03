// Architecture guard rails (grep-style). See docs/ARCHITECTURE.md.
//  1. Only services/economy.ts (and pure engine fns it wraps) may write currencies.
//  2. Time and randomness come from core/clock.ts and core/rng.ts only.
//  3. UI never reaches into storage/save/admin directly.
import { describe, expect, it } from 'vitest';

// No node typings in this project: read sources through vite's glob (raw text) and use tiny posix helpers.
const RAW = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const FILES = Object.entries(RAW).map(([k, text]) => ({ path: k.replace('../', ''), text })).filter((f) => !f.path.endsWith('.d.ts'));
const posix = {
  dirname: (p: string) => p.slice(0, p.lastIndexOf('/')),
  join: (...p: string[]) => p.join('/'),
  normalize: (p: string) => { const out: string[] = []; for (const seg of p.split('/')) { if (seg === '..') out.pop(); else if (seg !== '.' && seg !== '') out.push(seg); } return out.join('/'); },
};
const isUi = (p: string) => p.startsWith('src/ui/') || p === 'src/main.ts';

/** Strips comments (naively) but keeps line numbers. */
function code(text: string): string[] {
  const noBlock = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return noBlock.split('\n').map((l) => l.replace(/\/\/.*$/, (c, i) => (/['"`]/.test(l.slice(0, i)) && /['"`]\s*$/.test(l.slice(0, i)) ? c : '')));
}
function scan(files: typeof FILES, re: RegExp, skipLine: (l: string) => boolean = () => false): string[] {
  const hits: string[] = [];
  for (const f of files) {
    const raw = f.text.split('\n');
    code(f.text).forEach((l, i) => { if (re.test(l) && !skipLine(raw[i] ?? '')) hits.push(`${f.path}:${i + 1}: ${l.trim()}`); });
  }
  return hits;
}

const nonUi = FILES.filter((f) => !isUi(f.path));
const ui = FILES.filter((f) => isUi(f.path));
const currencyWriters = FILES.filter((f) => f.path !== 'src/services/economy.ts' && !f.path.startsWith('src/engine/'));
const CURRENCY_WRITE = /currencies\s*:\s*\{|\.currencies\s*=(?!=)|currencies\.(gold|diamonds)\s*([+\-*/]?=)(?!=)|\.currencies\.(gold|diamonds)\s*(\+\+|--)/;
const allowInit = (l: string) => l.includes('arch:allow-currency-init');

describe('architecture: currency writes only in services/economy.ts', () => {
  it('non-UI code (excluding economy + engine)', () => {
    expect(scan(currencyWriters.filter((f) => !isUi(f.path)), CURRENCY_WRITE, allowInit)).toEqual([]);
  });
  it('UI code', () => {
    expect(scan(currencyWriters.filter((f) => isUi(f.path)), CURRENCY_WRITE, allowInit)).toEqual([]);
  });
});

const TIME_RANDOM = /\bDate\.now\s*\(|\bMath\.random\s*\(|\bnew Date\s*\(\s*\)/;
const timeAllowed = new Set(['src/core/clock.ts', 'src/core/rng.ts']);
describe('architecture: Date.now / Math.random only via core/clock and core/rng', () => {
  it('non-UI code', () => {
    expect(scan(nonUi.filter((f) => !timeAllowed.has(f.path)), TIME_RANDOM)).toEqual([]);
  });
  it('UI code', () => {
    expect(scan(ui, TIME_RANDOM)).toEqual([]);
  });
});

describe('architecture: UI layering', () => {
  it('ui/** does not statically import services/storage, services/save (except settings.ts) or admin/', () => {
    const hits: string[] = [];
    for (const f of ui.filter((x) => x.path.startsWith('src/ui/'))) {
      const stmt = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;'"]*?\bfrom\s+)?['"]([^'"]+)['"]/g;
      for (let m; (m = stmt.exec(f.text)); ) {
        const [, isType, , spec] = m;
        if (isType) continue; // erased at build time
        if (!spec!.startsWith('.')) continue;
        const target = posix.normalize(posix.join(posix.dirname(f.path), spec!)).replace(/\.ts$/, '');
        const bad = target === 'src/services/storage' || target === 'src/admin' || target.startsWith('src/admin/')
          || (target === 'src/services/save' && !f.path.endsWith('/settings.ts'));
        if (bad) hits.push(`${f.path}: ${spec}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe('architecture: admin code is only reachable via dynamic import', () => {
  it('no static runtime import of src/admin outside src/admin', () => {
    const hits: string[] = [];
    for (const f of FILES.filter((x) => !x.path.startsWith('src/admin/'))) {
      const stmt = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^;'"]*?\bfrom\s+)?['"]([^'"]+)['"]/g;
      for (let m; (m = stmt.exec(f.text)); ) {
        if (m[1] || !m[3]!.startsWith('.')) continue;
        const target = posix.normalize(posix.join(posix.dirname(f.path), m[3]!));
        if (target === 'src/admin' || target.startsWith('src/admin/')) hits.push(`${f.path}: ${m[3]}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe('architecture: self-check of the scanner', () => {
  it('detects violations in synthetic input', () => {
    const f = [{ path: 'src/x.ts', text: 'const a = { ...s, currencies: { gold: 1 } };\n// Date.now(\nconst t = Date.now();' }];
    expect(scan(f, CURRENCY_WRITE)).toHaveLength(1);
    expect(scan(f, TIME_RANDOM)).toHaveLength(1);
  });
});
