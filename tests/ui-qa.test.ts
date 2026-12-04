import { describe, expect, it } from 'vitest';
import { fmtCompact } from '../src/ui/util';

describe('ui qa regressions', () => {
  it('fmtCompact keeps the top bar short for big balances', () => {
    expect(fmtCompact(0)).toBe('0');
    expect(fmtCompact(99_999)).toBe('99,999');
    expect(fmtCompact(123_456)).toBe('123.4K');
    expect(fmtCompact(1_234_567)).toBe('1.2M');
    expect(fmtCompact(999_999)).toBe('999.9K');
    expect(fmtCompact(999_999_999)).toBe('999.9M');
    expect(fmtCompact(2_500_000_000)).toBe('2.5B');
  });
});

const RAW = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
describe('Arena visibility', () => {
  it('the Arena button and screen sit behind the cloud service, which only exists when VITE_ONLINE=1', () => {
    expect(RAW['../src/ui/screens/hearth.ts']).toMatch(/\(ctx as ShellContext\)\.services\.cloud\) \{\s*\n\s*const open = arenaUnlocked/);
    expect(RAW['../src/services/bootstrap.ts']).toMatch(/const cloud = online \? new CloudService/);
    expect(RAW['../src/ui/screens/arena.ts']).toMatch(/if \(!cloud\) \{ root\.appendChild\(h\('div', 'ef-panel', '<p class="ef-body">Arena needs an online build/);
  });
});
