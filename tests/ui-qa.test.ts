import { describe, expect, it } from 'vitest';
import { fmtCompact } from '../src/ui/util';

describe('ui qa regressions', () => {
  it('fmtCompact keeps the top bar short for big balances', () => {
    expect(fmtCompact(0)).toBe('0');
    expect(fmtCompact(99_999)).toBe('99,999');
    expect(fmtCompact(123_456)).toBe('123.4K');
    expect(fmtCompact(1_234_567)).toBe('1.23M');
    expect(fmtCompact(999_999)).toBe('999.9K');
    expect(fmtCompact(999_999_999)).toBe('999.99M');
    expect(fmtCompact(2_500_000_000)).toBe('2.5B');
  });
});
