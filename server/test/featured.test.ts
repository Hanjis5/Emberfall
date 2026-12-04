// Events batch 2, part 2: the Featured Ultra banner. Server-scheduled 14-day windows, ledgered featured_summon, behind FEATURED_BANNER.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bearer, makeApp, registerUser, seedAuth, type TestApp } from './helpers';
import { Sim } from './sim';
import { CONTENT } from '../src/content';
import { loadAuth, rebuildFromLedger } from '../src/ledger';
import { FEATURED_FIRST_WINDOW, featuredWindow } from '../src/events';
import { EV, FEATURED_ROTATION, FEATURED_WINDOW_DAYS, featuredHeroId, featuredPity, type EventInstance, type FeaturedOutcome } from '../../src/engine/events';
import { ITEM, addCounter, DAY_MS } from '../../src/engine/rewards';
import { diffProtected } from '../../src/engine/ledgerGuard';
import { replayTxnDetailed } from '../../src/services/economy';
import type { EconomyTxn } from '../../src/core/economy';
import type { PlayerSave } from '../../src/core/types';

const W1 = Date.UTC(2026, 11, 15, 12), W2 = Date.UTC(2026, 11, 29, 12);          // inside the windows that start Mon 2026-12-14 and Mon 2026-12-28
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-f1f1-f2f2-f3f3-f4f4f4f4f4f4`;
interface P { id: string; h: Record<string, string>; sim: Sim }
async function player(app: TestApp, tweak?: (s: PlayerSave) => PlayerSave): Promise<P> {
  const sim = new Sim(newId(), app.clock.t);
  const r = await registerUser(app, `fb${n}@example.com`, { displayName: `Feat${n}`, guestSave: sim.save });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  if (tweak) { sim.save = tweak(sim.save); seedAuth(app, sim.save); }
  return { id: sim.id, h: bearer(r.token), sim };
}
type View = { events: EventInstance[]; upcoming: EventInstance[]; rewardsLive: boolean; bannerLive: boolean };
const events = async (app: TestApp, p: P) => (await app.call('GET', '/v1/events', undefined, p.h)).body as View;
const banner = async (app: TestApp, p: P) => (await events(app, p)).events.find((e) => e.type === 'featured_banner')!;
const claim = (app: TestApp, p: P, txns: EconomyTxn[] = p.sim.txns) => app.call('POST', '/v1/economy/claim', { txns }, p.h);
const auth = async (app: TestApp, p: P) => (await loadAuth(app.env, p.id))!.save;
const on = (app: TestApp) => { app.env.EVENT_REWARDS = '1'; app.env.FEATURED_BANNER = '1'; };
const gems = (k: number) => (s: PlayerSave): PlayerSave => addCounter({ ...s, currencies: { ...s.currencies, diamonds: k } }, ITEM.scrollPremium, -999);
const pull = (p: P, e: EventInstance, count: 1 | 10 = 10, hero = featuredHeroId(e)!) => p.sim.do((x, s) => x.featuredSummon(s, e, hero, count, 'currency'));

describe('Featured banner: the switch (FEATURED_BANNER, "0" in wrangler.toml until the owner approves)', () => {
  it('is "0" in wrangler.toml, and the approved switches are unchanged', () => {
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    expect(toml).toMatch(/^FEATURED_BANNER = "0"/m);
    expect(toml).toMatch(/^EVENT_REWARDS = "1"/m); expect(toml).toMatch(/^EVENT_SHOP_REWARDS = "1"/m); expect(toml).toMatch(/^ARENA_REWARDS = "1"/m); expect(toml).toMatch(/^LB_REWARDS = "1"/m);
  });
  it('while off: the banner is listed (with its hero and countdown) but pulls are refused in the app and on the server (banner_off)', async () => {
    const app = makeApp(W1); app.env.EVENT_REWARDS = '1'; const p = await player(app, gems(10_000));
    const v = await events(app, p), b = v.events.find((e) => e.type === 'featured_banner')!;
    expect(v.rewardsLive).toBe(true); expect(v.bannerLive).toBe(false);
    expect(b.live).toBe(false); expect(featuredHeroId(b)).toBe(FEATURED_ROTATION[0]);
    expect(v.events.find((e) => e.type === 'login_calendar')!.live).toBe(true);                       // the other events are unaffected
    expect(() => pull(p, b)).toThrow(/banner_off/);
    pull(p, { ...b, live: true });                                                                       // a client that pretends the banner is on
    expect((await claim(app, p)).body.rejected?.reason).toBe('banner_off');
    expect((await auth(app, p)).currencies.diamonds).toBe(10_000);
  });
  it('FEATURED_BANNER never works without EVENT_REWARDS', async () => {
    const app = makeApp(W1); app.env.FEATURED_BANNER = '1'; const p = await player(app);
    const v = await events(app, p);
    expect(v.bannerLive).toBe(false); expect(v.events.find((e) => e.type === 'featured_banner')!.live).toBe(false);
  });
});

describe('Featured banner: the schedule is the server\'s', () => {
  it('14-day windows from Monday 00:00 UTC; the featured hero comes from the Ultra pool; the next window is listed for the countdown', async () => {
    const app = makeApp(W1); on(app); const p = await player(app);
    const b = await banner(app, p);
    expect(b.id).toBe(`fban:${FEATURED_FIRST_WINDOW}`); expect(featuredWindow(W1)).toBe(FEATURED_FIRST_WINDOW);
    expect(new Date(b.start).toISOString()).toBe('2026-12-14T00:00:00.000Z'); expect(b.end - b.start).toBe(FEATURED_WINDOW_DAYS * DAY_MS);
    expect(b.live).toBe(true);
    const hero = CONTENT.heroes.find((x) => x.id === featuredHeroId(b))!;
    expect(hero.rarity).toBe('ultra_rare');
    const next = (await events(app, p)).upcoming.find((e) => e.type === 'featured_banner')!;
    expect(next.start).toBe(b.end); expect(featuredHeroId(next)).toBe(FEATURED_ROTATION[1]);
    app.clock.t = W2; const b2 = await banner(app, p);
    expect(b2.id).toBe(next.id); expect(featuredHeroId(b2)).not.toBe(featuredHeroId(b));
  });
  it('the owner can switch a window off in D1 (pulls then fail as event_mismatch)', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(10_000));
    const b = await banner(app, p);
    pull(p, b);
    (app.env.DB as any).raw.prepare('UPDATE events SET enabled = 0 WHERE id = ?').run(b.id);
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_mismatch');
    expect((await events(app, p)).events.map((e) => e.type)).not.toContain('featured_banner');
  });
});

describe('Featured banner: pulls are ledgered and replayed', () => {
  it('an honest 10-pull: same cost as premium (3,000 gems), the server agrees exactly, premium pity untouched', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(10_000));
    const b = await banner(app, p), pity0 = p.sim.save.summon;
    const r = pull(p, b);
    expect(r.txn.deltas.diamonds).toBe(-3_000);
    expect(p.sim.save.summon.pityUltra).toBe(pity0.pityUltra); expect(p.sim.save.summon.pityRare).toBe(pity0.pityRare);
    expect((await claim(app, p)).body.rejected).toBeNull();
    const a = await auth(app, p);
    expect(a.currencies.diamonds).toBe(7_000);
    expect(diffProtected(a, p.sim.save)).toEqual([]);
    expect(featuredPity(a)).toEqual(featuredPity(p.sim.save));
  });
  it('replay determinism: every stored featured pull rebuilds to the same state, and replaying a txn twice gives the same result', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(40_000));
    const b = await banner(app, p);
    const before = p.sim.save;
    for (let i = 0; i < 5; i++) pull(p, b);
    pull(p, b, 1);
    expect((await claim(app, p)).body.rejected).toBeNull();
    const rebuilt = await rebuildFromLedger(app.env, p.id);
    expect(diffProtected(rebuilt!, await auth(app, p))).toEqual([]);
    const t0 = p.sim.txns[0]!;
    const a = replayTxnDetailed(before, t0, CONTENT), c = replayTxnDetailed(before, t0, CONTENT);
    expect(a.match).toBe(true); expect(c.actual!.result).toEqual(a.actual!.result);
  });
  it('a forged featured hero id is rejected (input changed; config changed; app refuses another hero)', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(10_000));
    const b = await banner(app, p);
    expect(() => pull(p, b, 10, FEATURED_ROTATION[3])).toThrow(/wrong_featured_hero/);
    pull(p, b);
    const t = JSON.parse(JSON.stringify(p.sim.txns)) as EconomyTxn[];
    const asOther = JSON.parse(JSON.stringify(t)) as EconomyTxn[]; (asOther[0]!.input as any).hero = FEATURED_ROTATION[3];
    expect((await claim(app, p, asOther)).body.rejected?.reason).toMatch(/wrong_featured_hero|result_mismatch/);
    const extra = JSON.parse(JSON.stringify(t)) as EconomyTxn[]; (extra[0]!.input as any).rate = 1;
    expect((await claim(app, p, extra)).body.rejected?.reason).toBe('invalid_input');
    const q = await player(app, gems(10_000));
    const forged = { ...b, config: { ...b.config, hero: 3 } };                                           // the client edits which hero is featured
    pull(q, forged);
    expect((await claim(app, q)).body.rejected?.reason).toBe('event_mismatch');
    expect((await auth(app, q)).currencies.diamonds).toBe(10_000);
    const lucky = JSON.parse(JSON.stringify(t)) as EconomyTxn[];                                         // forged results (an extra featured Ultra)
    (lucky[0]!.result as any).pulls[0] = { defId: featuredHeroId(b), rarity: 'ultra_rare', isNew: true, shards: 0, pity: false };
    expect((await claim(app, p, lucky)).body.rejected?.reason).toBe('result_mismatch');
    expect((await claim(app, p)).body.rejected).toBeNull();
  });
  it('outside the window: closed in the app; a widened window is a mismatch; a stale claim is refused', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(10_000));
    const b = await banner(app, p);
    app.clock.t = W2; p.sim.at(W2);
    expect(() => pull(p, b)).toThrow(/event_closed/);
    pull(p, { ...b, end: b.end + FEATURED_WINDOW_DAYS * DAY_MS });
    expect((await claim(app, p)).body.rejected?.reason).toBe('event_mismatch');
    const q = await player(app, gems(10_000));
    app.clock.t = W1; q.sim.at(W1);
    q.sim.at(b.end - 60_000); pull(q, b);                                                                 // made inside the window, sent after it closed
    app.clock.t = W2;
    expect((await claim(app, q)).body.rejected?.reason).toBe('event_stale');
    expect((await auth(app, q)).currencies.diamonds).toBe(10_000);
  });
  it('a device clock set forward into the next window does not open it (clock_ahead)', async () => {
    const app = makeApp(W2); on(app); const p0 = await player(app); const next = await banner(app, p0);
    app.clock.t = W1; const p = await player(app, gems(10_000));
    p.sim.at(W2); pull(p, next);
    expect((await claim(app, p)).body.rejected?.reason).toBe('clock_ahead');
    expect((await auth(app, p)).currencies.diamonds).toBe(10_000);
  });
});

describe('Featured banner: 50/50, guarantee, pity carry-over (server-replayed)', () => {
  it('after a lost 50/50, the next Ultra on the featured banner is the featured hero; the server agrees on every step', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(600_000));
    const b = await banner(app, p), feat = featuredHeroId(b)!;
    const seq: FeaturedOutcome[] = [];
    let sawGuarantee = false;
    for (let i = 0; i < 150 && !sawGuarantee; i++) {
      const r = pull(p, b);
      const res = r.txn.result as { pulls: { defId: string; rarity: string }[]; featured: FeaturedOutcome[] };
      const ultras = res.pulls.filter((x) => x.rarity === 'ultra_rare');
      expect(ultras.length).toBe(res.featured.length);
      res.featured.forEach((o, k) => { if (o === 'lost') expect(ultras[k]!.defId).not.toBe(feat); else expect(ultras[k]!.defId).toBe(feat); });
      for (const o of res.featured) { if (seq.at(-1) === 'lost') expect(o).toBe('guaranteed'); if (o === 'guaranteed') sawGuarantee = true; seq.push(o); }
      if (p.sim.txns.length >= 150) break;
    }
    expect(seq).toContain('lost'); expect(sawGuarantee).toBe(true);
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(featuredPity(await auth(app, p))).toEqual(featuredPity(p.sim.save));
  });
  it('a save edited to hold the guarantee or high featured pity is rejected by the server\'s record', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(10_000));
    const b = await banner(app, p);
    p.sim.save = addCounter(addCounter(p.sim.save, EV.featGuarantee, 1), EV.featPityUltra, 79);         // the device edits its own counters
    pull(p, b, 1);
    const r = await claim(app, p);
    expect(r.body.rejected).toMatchObject({ kind: 'featured_summon', reason: 'result_mismatch' });
    expect(featuredPity(await auth(app, p))).toEqual({ pityRare: 0, pityUltra: 0, guaranteed: false });
  });
  it('featured pity carries over to the next window and is separate from the premium banner', async () => {
    const app = makeApp(W1); on(app); const p = await player(app, gems(100_000));
    const b1 = await banner(app, p);
    pull(p, b1); pull(p, b1);
    const mid = featuredPity(p.sim.save);
    p.sim.do((x, s) => x.summon(s, 'premium', 10, 'currency'));                                          // premium pulls never move the featured counters
    expect(featuredPity(p.sim.save)).toEqual(mid);
    const premium = { ...p.sim.save.summon };
    expect((await claim(app, p)).body.rejected).toBeNull();
    app.clock.t = W2; p.sim.at(W2);
    const b2 = await banner(app, p);
    expect(b2.id).not.toBe(b1.id);
    const r = pull(p, b2, 1);
    const got = (r.txn.result as { pulls: { rarity: string }[]; pity: { pityUltra: number } });
    expect(got.pity.pityUltra).toBe(got.pulls[0]!.rarity === 'ultra_rare' ? 0 : mid.pityUltra + 1);   // carried, not reset by the new window
    expect(p.sim.save.summon.pityUltra).toBe(premium.pityUltra); expect(p.sim.save.summon.pityRare).toBe(premium.pityRare);   // and featured pulls never move the premium ones
    expect((await claim(app, p)).body.rejected).toBeNull();
    expect(diffProtected(await auth(app, p), p.sim.save)).toEqual([]);
  });
});
