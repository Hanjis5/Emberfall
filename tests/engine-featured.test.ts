// Featured Ultra banner (engine + service): the premium banner's exact odds and cost, its own pity, and the 50/50 + guarantee rule.
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { mulberry32 } from '../src/core/rng';
import type { PlayerSave } from '../src/core/types';
import { ITEM, addCounter, getCounter, newSave } from '../src/engine/rewards';
import { PITY, SUMMON_COST, SUMMON_RATES, summonOnce } from '../src/engine/summon';
import { EV, EVENT_KINDS, FEATURED_ROTATION, FEATURED_WIN_CHANCE, featuredHeroId, featuredPity, featuredSummon, type EventInstance, type FeaturedOutcome } from '../src/engine/events';
import { diffProtected } from '../src/engine/ledgerGuard';
import { buildBundledPack } from '../src/services/content';
import { createLocalEconomy, replayTxnDetailed } from '../src/services/economy';

const content = buildBundledPack();
const pool = content.heroes;
const T = Date.UTC(2026, 11, 15, 12);
const fb = (over: Partial<EventInstance> = {}): EventInstance => ({ id: 'fban:1486', type: 'featured_banner', start: T - 86_400_000, end: T + 13 * 86_400_000, config: { window: 1486, hero: 0 }, live: true, cinders: true, ...over });
const FEAT = FEATURED_ROTATION[0];
/** A save with `gems` gems and no Premium Scrolls (a new save starts with a few). */
const rich = (gems = 10_000_000): PlayerSave => { const s = newSave('acc_feat', 'F', T, pool.slice(0, 4).map((h) => h.id)); return addCounter({ ...s, currencies: { ...s.currencies, diamonds: gems } }, ITEM.scrollPremium, -999); };

describe('Featured banner: approved rates unchanged', () => {
  it('the rotation is the Ultra pool, every hero exists and is Ultra Rare; the kind is an event kind', () => {
    for (const id of FEATURED_ROTATION) expect(pool.find((h) => h.id === id)?.rarity).toBe('ultra_rare');
    expect(new Set(FEATURED_ROTATION).size).toBe(pool.filter((h) => h.rarity === 'ultra_rare').length);
    expect(featuredHeroId(fb())).toBe(FEAT);
    expect(featuredHeroId(fb({ config: { window: 1, hero: 99 } }))).toBeUndefined();
    expect(EVENT_KINDS).toContain('featured_summon');
    expect(SUMMON_RATES.premium).toEqual({ common: 0.43, uncommon: 0.35, rare: 0.2, ultra_rare: 0.02 });
    expect(PITY.premium).toEqual({ rare: 10, ultra: 80, softStart: 60 });
  });
  it('single-pull rarity split from zero pity matches 43/35/20/2 (seeded, 40,000 pulls, within 4 sigma)', () => {
    const n = 40_000, got = { common: 0, uncommon: 0, rare: 0, ultra_rare: 0 };
    const s = rich();
    for (let i = 0; i < n; i++) {
      const r = featuredSummon(s, fb(), FEAT, 1, pool, T, mulberry32(1_000 + i));
      if (!r.ok) throw new Error(r.reason);
      got[r.results[0]!.rarity]++;
    }
    for (const [k, p] of Object.entries(SUMMON_RATES.premium)) {
      const sigma = Math.sqrt((p * (1 - p)) / n);
      expect(Math.abs(got[k as keyof typeof got] / n - p)).toBeLessThan(4 * sigma);
    }
  });
  it('soft pity from 60 and hard pity at 80 apply exactly as on the premium banner', () => {
    const at79 = addCounter(rich(), EV.featPityUltra, 79);
    for (let seed = 1; seed <= 50; seed++) {
      const r = featuredSummon(at79, fb(), FEAT, 1, pool, T, mulberry32(seed));
      expect(r.ok && r.results[0]!.rarity).toBe('ultra_rare');
    }
    // pulls per Ultra over long seeded streams: featured and premium agree (the hero choice never touches the rarity roll)
    let s = rich(), ultras = 0, pulls = 0, maxGap = 0, gap = 0;
    for (let i = 0; i < 600; i++) {
      const r = featuredSummon(s, fb(), FEAT, 10, pool, T, mulberry32(77_000 + i));
      if (!r.ok) throw new Error(r.reason);
      s = r.save;
      for (const x of r.results) { pulls++; gap++; if (x.rarity === 'ultra_rare') { ultras++; maxGap = Math.max(maxGap, gap); gap = 0; } }
    }
    let ps = { pityRare: 0, pityUltra: 0, totalSummons: 0 }, pu = 0;
    const rng = mulberry32(5);
    for (let i = 0; i < pulls; i++) { const r = summonOnce(ps, 'premium', pool, rng); ps = r.state; if (r.results[0]!.rarity === 'ultra_rare') pu++; }
    expect(maxGap).toBeLessThanOrEqual(PITY.premium.ultra);
    expect(Math.abs(ultras / pu - 1)).toBeLessThan(0.08);
  });
  it('costs exactly the premium banner: 300 gems a pull, Premium Scrolls first', () => {
    const r = featuredSummon(rich(5_000), fb(), FEAT, 10, pool, T, mulberry32(1));
    expect(r.ok && r.save.currencies.diamonds).toBe(5_000 - 10 * SUMMON_COST.premium.diamonds);
    const sc = addCounter(rich(0), ITEM.scrollPremium, 1);
    const r1 = featuredSummon(sc, fb(), FEAT, 1, pool, T, mulberry32(1));
    expect(r1.ok && getCounter(r1.save, ITEM.scrollPremium)).toBe(0);
    expect(featuredSummon(rich(299), fb(), FEAT, 1, pool, T, mulberry32(1))).toMatchObject({ ok: false, reason: 'not_enough_diamonds' });
  });
});

describe('Featured banner: 50/50 and the guarantee', () => {
  it('about half of non-guaranteed Ultras are the featured hero; a lost 50/50 always makes the next Ultra the featured hero', () => {
    let s = rich(); const all: FeaturedOutcome[] = []; let featuredCount = 0, ultraCount = 0;
    for (let i = 0; i < 1_500; i++) {
      const r = featuredSummon(s, fb(), FEAT, 10, pool, T, mulberry32(9_000 + i));
      if (!r.ok) throw new Error(r.reason);
      s = r.save; all.push(...r.outcomes);
      for (const x of r.results) if (x.rarity === 'ultra_rare') { ultraCount++; if (x.def.id === FEAT) featuredCount++; else expect(x.def.rarity).toBe('ultra_rare'); }
      expect(featuredPity(s).guaranteed).toBe(all.at(-1) === 'lost');
    }
    expect(all.length).toBe(ultraCount);
    for (let i = 1; i < all.length; i++) if (all[i - 1] === 'lost') expect(all[i]).toBe('guaranteed');
    for (let i = 1; i < all.length; i++) if (all[i] === 'guaranteed') expect(all[i - 1]).toBe('lost');
    const coin = all.filter((o) => o !== 'guaranteed'), won = coin.filter((o) => o === 'won').length;
    expect(Math.abs(won / coin.length - FEATURED_WIN_CHANCE)).toBeLessThan(4 * Math.sqrt(0.25 / coin.length));
    expect(featuredCount / ultraCount).toBeGreaterThan(0.6); expect(featuredCount / ultraCount).toBeLessThan(0.73);   // 2/3 in the long run
  });
  it('a lost 50/50 gives an off-banner Ultra and sets the guarantee; the guarantee pays out on the next Ultra and clears', () => {
    const at79 = addCounter(rich(), EV.featPityUltra, 79);
    let lost: PlayerSave | null = null;
    for (let seed = 1; seed < 200 && !lost; seed++) {
      const r = featuredSummon(at79, fb(), FEAT, 1, pool, T, mulberry32(seed));
      if (r.ok && r.outcomes[0] === 'lost') { expect(r.results[0]!.def.id).not.toBe(FEAT); expect(r.pity).toEqual({ pityRare: 0, pityUltra: 0, guaranteed: true }); lost = r.save; }
    }
    expect(lost).not.toBeNull();
    const again = addCounter(lost!, EV.featPityUltra, 79);
    const g = featuredSummon(again, fb(), FEAT, 1, pool, T, mulberry32(3));
    expect(g.ok && g.outcomes).toEqual(['guaranteed']);
    expect(g.ok && g.results[0]!.def.id).toBe(FEAT);
    expect(g.ok && g.pity.guaranteed).toBe(false);
  });
  it('featured pity is its own: premium pity is untouched by featured pulls, and featured pity carries into the next window', () => {
    const s0 = rich();
    const r = featuredSummon(s0, fb(), FEAT, 10, pool, T, mulberry32(42));
    if (!r.ok) throw new Error(r.reason);
    expect(r.save.summon.pityUltra).toBe(s0.summon.pityUltra); expect(r.save.summon.pityRare).toBe(s0.summon.pityRare);
    expect(r.save.summon.totalSummons).toBe(s0.summon.totalSummons + 10);
    const next = fb({ id: 'fban:1487', start: T + 13 * 86_400_000, end: T + 27 * 86_400_000, config: { window: 1487, hero: 1 } });
    const r2 = featuredSummon(r.save, next, FEATURED_ROTATION[1], 1, pool, T + 14 * 86_400_000, mulberry32(43));
    if (!r2.ok) throw new Error(r2.reason);
    const before = featuredPity(r.save).pityUltra;
    expect(r2.pity.pityUltra).toBe(r2.results[0]!.rarity === 'ultra_rare' ? 0 : before + 1);
  });
});

describe('Featured banner: refusals, ledger, replay', () => {
  it('refuses a wrong hero, the switch off, a closed window, a bad count, and a non-Ultra or unknown featured hero', () => {
    const s = rich();
    expect(featuredSummon(s, fb(), FEATURED_ROTATION[1], 1, pool, T, mulberry32(1))).toMatchObject({ ok: false, reason: 'wrong_featured_hero' });
    expect(featuredSummon(s, fb({ live: false }), FEAT, 1, pool, T, mulberry32(1))).toMatchObject({ ok: false, reason: 'banner_off' });
    expect(featuredSummon(s, fb(), FEAT, 1, pool, T + 30 * 86_400_000, mulberry32(1))).toMatchObject({ ok: false, reason: 'event_closed' });
    expect(featuredSummon(s, fb(), FEAT, 5, pool, T, mulberry32(1))).toMatchObject({ ok: false, reason: 'invalid_count' });
    expect(featuredSummon(s, fb({ config: { window: 1, hero: 42 } }), FEAT, 1, pool, T, mulberry32(1))).toMatchObject({ ok: false, reason: 'no_featured_hero' });
    expect(featuredSummon(s, { ...fb(), type: 'cinder_shop' }, FEAT, 1, pool, T, mulberry32(1))).toMatchObject({ ok: false, reason: 'wrong_event' });
  });
  it('a featured pull is a ledgered featured_summon that replays to the same result; the same seed gives the same pulls', () => {
    const e = createLocalEconomy({ clock: new FakeClock(T), content });
    const s = rich(50_000);
    const a = e.featuredSummon(s, fb(), FEAT, 10, 'currency');
    expect(a.txn.kind).toBe('featured_summon');
    expect(a.txn.input).toEqual({ event: fb(), count: 10, payWith: 'currency', hero: FEAT });
    expect(a.txn.deltas.diamonds).toBe(-3_000);
    expect(replayTxnDetailed(s, a.txn, content).match).toBe(true);
    const b = createLocalEconomy({ clock: new FakeClock(T), content }).featuredSummon(s, fb(), FEAT, 10, 'currency');
    expect(b.txn.result).toEqual(a.txn.result); expect(diffProtected(a.save, b.save)).toEqual([]);
    const forged = { ...a.txn, input: { ...(a.txn.input as object), hero: FEATURED_ROTATION[2] } };
    expect(replayTxnDetailed(s, forged, content)).toMatchObject({ match: false, reason: 'wrong_featured_hero' });
    expect(() => e.featuredSummon(s, fb(), FEAT, 1, 'gems' as 'currency')).toThrow(/invalid_input/);
    expect(() => e.featuredSummon(s, fb(), FEAT, 1, 'scroll')).toThrow(/not_enough_scrolls/);
  });
  it('featured pity and the guarantee flag are protected: a save edited to set them differs from the server record', () => {
    const s = rich();
    expect(diffProtected(s, addCounter(s, EV.featGuarantee, 1))).toEqual(['items']);
    expect(diffProtected(s, addCounter(s, EV.featPityUltra, 79))).toEqual(['items']);
    expect(diffProtected(s, addCounter(s, EV.featPityRare, 9))).toEqual(['items']);
  });
});
