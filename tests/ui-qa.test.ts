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

describe('Events visibility', () => {
  it('the Events button, the fetch and the screen all sit behind the cloud service (hidden with VITE_ONLINE=0)', () => {
    expect(RAW['../src/ui/screens/hearth.ts']).toMatch(/\(ctx as ShellContext\)\.services\.cloud\) \{\s*\n\s*eventsBtn = button/);
    expect(RAW['../src/ui/screens/events.ts']).toMatch(/if \(!cloud\) \{ root\.appendChild\(h\('div', 'ef-panel', '<p class="ef-body">Events need an online build/);
    expect(RAW['../src/ui/screens/shared/events.ts']).toMatch(/if \(!cloud\?\.session\) return null/);
  });
  it('the weekend bonus comes only from the server-fetched list, never from the device date', () => {
    expect(RAW['../src/ui/screens/battle.ts']).toMatch(/activeEvent\('weekend_double'/);
    expect(RAW['../src/ui/screens/shared/events.ts']).not.toMatch(/new Date|getUTCDay|Date\.now/);
  });
});

describe('Cinder Shop visibility', () => {
  it('lives on the Events screen (behind the cloud service) and its buy buttons are disabled unless the server says the shop is live', () => {
    const ev = RAW['../src/ui/screens/events.ts']!;
    expect(ev).toMatch(/const shopOn = live && v\.shopLive === true;/);
    expect(ev).toMatch(/if \(sold \|\| !shopOn \|\| cinderBalance\(save\) < it\.price\) b\.setAttribute\('disabled', ''\)/);
    expect(ev.indexOf('if (!cloud) {')).toBeLessThan(ev.indexOf('cinderStock('));
  });
});

describe('Featured banner visibility', () => {
  it('the Featured tab exists only with the cloud service (online builds) and an active server banner; pulls are disabled unless the server says the banner is live', () => {
    const su = RAW['../src/ui/screens/summon.ts']!;
    expect(su).toMatch(/if \(!cloud\) return null;/);
    expect(su).toMatch(/\.\.\.\(fb \? \[\['featured', 'Featured'\]/);
    expect(su).toMatch(/if \(tab === 'featured' && !eventsView\(\)\?\.bannerLive\) b\.setAttribute\('disabled', ''\)/);
    expect(su).not.toMatch(/new Date|Date\.now/);
  });
  it('shows the odds and the 50/50 + guarantee rule on screen', () => {
    const su = RAW['../src/ui/screens/summon.ts']!;
    expect(su).toMatch(/Odds are the Premium banner's/);
    expect(su).toMatch(/your next Ultra Rare on a featured banner is guaranteed to be the featured hero/);
  });
});
