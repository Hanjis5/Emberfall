import { describe, expect, it } from 'vitest';
import { bearer, makeApp, registerUser, type TestApp } from './helpers';
import { newSave } from '../../src/engine/rewards';
import { allHeroes } from '../../src/data/heroes';
import { bossOfDay, BOSS_STAT_REF, runBossTrial, BOSS_DAMAGE_CAP } from '../../src/engine/modes';
import { enemies } from '../../src/data/enemies';
import { bonds } from '../../src/data/bonds';
import { buildSquadMembers } from '../../src/engine/squad';
import { mulberry32 } from '../../src/core/rng';
import { LB_TIERS, lbMail, lbSeeds, lbTierFor, tierCutoff, utcDay, isLbReward } from '../../src/engine/leaderboard';
import { claimMail, addMail } from '../../src/engine/mail';
import { DAY_MS } from '../../src/engine/rewards';
import type { PlayerSave } from '../../src/core/types';

const T0 = Date.UTC(2026, 11, 4, 12);
const heroes = allHeroes.slice(0, 4).map((h) => h.id);
function strongSave(id: string, level = 40, stars = 5): PlayerSave {
  const s = newSave(id, 'T', T0, heroes);
  return { ...s, heroes: s.heroes.map((h) => ({ ...h, level, stars })), squad: s.heroes.map((h) => h.uid) };
}
let n = 0;
async function player(app: TestApp, name: string, save?: PlayerSave) {
  const id = `acc_${String(++n).padStart(8, '0')}-aaaa-bbbb-cccc-dddddddddddd`;
  const sv = save ?? strongSave(id);
  const r = await registerUser(app, `${name.toLowerCase()}@example.com`, { displayName: name, guestSave: { ...sv, accountId: id } });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return { ...r, id, save: { ...sv, accountId: id }, h: bearer(r.token) };
}
const submit = (app: TestApp, p: { h: Record<string, string>; id: string; save: PlayerSave }, over: Record<string, unknown> = {}, attempt = 0) =>
  app.call('POST', '/v1/leaderboard/boss', { seed: lbSeeds(p.id, utcDay(app.clock.t))[attempt], squad: p.save.squad, ...over }, p.h);

/** What the engine itself computes for this save/seed: the ground truth the server must reproduce. */
const expected = (save: PlayerSave, seed: number, at: number) => {
  const boss = enemies.find((e) => e.id === bossOfDay(at))!, ref = enemies.find((e) => e.id === BOSS_STAT_REF)!;
  const members = buildSquadMembers(save, (id) => allHeroes.find((h) => h.id === id), bonds);
  return Math.min(BOSS_DAMAGE_CAP, runBossTrial(members, boss, ref, mulberry32(seed)));
};

describe('boss score: the server replays the fight', () => {
  it('records exactly the damage the shared engine computes, and nothing the client says', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    const seed = lbSeeds(p.id, utcDay(T0))[0]!;
    const t0 = performance.now();
    const r = await submit(app, p, { damage: 999_999, score: 999_999 });
    const ms = performance.now() - t0;
    expect(r.status).toBe(200);
    expect(r.body.damage).toBe(expected(p.save, seed, T0));
    expect(r.body.damage).not.toBe(999_999);
    expect(r.body.rank).toBe(1); expect(r.body.total).toBe(1);
    expect(ms).toBeLessThan(1500);
  });

  it('rejects a faked score: unknown seed, unowned hero, missing name, bad shapes', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice'); const q = await player(app, 'Bobby');
    expect((await submit(app, p, { seed: 12345 })).body.error).toBe('invalid_seed');
    expect((await submit(app, p, { seed: lbSeeds(q.id, utcDay(T0))[0] })).body.error).toBe('invalid_seed');   // another account's seed
    expect((await submit(app, p, { squad: ['h_made_up'] })).body.error).toBe('invalid_squad');
    expect((await submit(app, p, { squad: [] })).body.error).toBe('invalid_submission');
    expect((await submit(app, p, { squad: [p.save.squad[0], p.save.squad[0]] })).body.error).toBe('invalid_submission');
    expect((await submit(app, p, { seed: 'x' })).body.error).toBe('invalid_submission');
    expect((await app.call('POST', '/v1/leaderboard/boss', { seed: 1, squad: ['a'] })).status).toBe(401);
    const noName = await registerUser(app, 'noname@example.com', { guestSave: strongSave('acc_99999999-aaaa-bbbb-cccc-dddddddddddd') });
    expect((await app.call('POST', '/v1/leaderboard/boss', { seed: 1, squad: ['a'] }, bearer(noName.token))).body.error).toBe('display_name_required');
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(0);                             // nothing was recorded
  });

  it('cannot be inflated by editing the cloud save after the fact: the score follows the stored save', async () => {
    const app = makeApp(T0); const weak = await player(app, 'Weakling', strongSave('acc_77777777-aaaa-bbbb-cccc-dddddddddddd', 1, 1));
    const strong = await player(app, 'Strongman', strongSave('acc_88888888-aaaa-bbbb-cccc-dddddddddddd', 60, 5));
    const a = await submit(app, weak), b = await submit(app, strong);
    expect(b.body.damage).toBeGreaterThan(a.body.damage);
  });
});

describe('daily board', () => {
  it('keeps one best score per player per day and ranks them', async () => {
    const app = makeApp(T0);
    const ps = [await player(app, 'LowLow', strongSave('acc_aaaaaaa1-aaaa-bbbb-cccc-dddddddddddd', 5, 1)), await player(app, 'MidMid', strongSave('acc_aaaaaaa2-aaaa-bbbb-cccc-dddddddddddd', 25, 3)), await player(app, 'HighHi', strongSave('acc_aaaaaaa3-aaaa-bbbb-cccc-dddddddddddd', 60, 5))];
    for (const p of ps) await submit(app, p);
    const g = await app.call('GET', '/v1/leaderboard/boss', undefined, ps[1]!.h);
    expect(g.body.top.map((x: { name: string }) => x.name)).toEqual(['HighHi', 'MidMid', 'LowLow']);
    expect(g.body.me.rank).toBe(2); expect(g.body.total).toBe(3);
    expect(g.body.top[1].you).toBe(true);
    // a worse second attempt does not replace the best
    const before = (await submit(app, ps[2]!)).body;
    const worse = await submit(app, ps[2]!, { squad: [ps[2]!.save.squad[0]] }, 1);
    expect(worse.body.improved).toBe(false); expect(worse.body.best).toBe(before.best);
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(3);
  });

  it('returns at most the top 100 plus your own rank when you are below them', async () => {
    const app = makeApp(T0);
    const db = (app.env.DB as any).raw;
    const me = await player(app, 'Midfield', strongSave('acc_bbbbbbbb-aaaa-bbbb-cccc-dddddddddddd', 20, 3));
    await submit(app, me);
    const day = utcDay(T0);
    for (let i = 0; i < 150; i++) {
      const id = `acc_c${String(i).padStart(7, '0')}-aaaa-bbbb-cccc-dddddddddddd`;
      db.prepare('INSERT INTO accounts (account_id, email, guest, created_at, display_name) VALUES (?, ?, 0, 0, ?)').run(id, `bot${i}@example.com`, `Bot${i}`);
      db.prepare('INSERT INTO leaderboard_boss (day, account_id, boss_id, damage, seed, squad, submitted_at) VALUES (?, ?, ?, ?, 0, ?, ?)').run(day, id, bossOfDay(T0), 1_000_000 + i, '[]', T0);
    }
    const g = (await app.call('GET', '/v1/leaderboard/boss', undefined, me.h)).body;
    expect(g.top).toHaveLength(100);
    expect(g.top[0].rank).toBe(1);
    expect(g.top.every((x: { you: boolean }) => !x.you)).toBe(true);
    expect(g.me.rank).toBe(151); expect(g.total).toBe(151);
  });

  it('resets at midnight UTC: the next day starts empty and seeds change', async () => {
    const app = makeApp(Date.UTC(2026, 11, 4, 23, 59, 0)); const p = await player(app, 'Nightowl');
    const yesterdaySeed = lbSeeds(p.id, utcDay(app.clock.t))[0];
    expect((await submit(app, p)).status).toBe(200);
    app.clock.t += 2 * 60_000;
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(0);
    expect((await submit(app, p, { seed: yesterdaySeed })).body.error).toBe('invalid_seed');
    expect((await submit(app, p)).status).toBe(200);
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(1);
    expect((await app.call('GET', `/v1/leaderboard/boss?day=${utcDay(app.clock.t) - 1}`)).body.total).toBe(1);
  });
});

describe('rank rewards (paid by mail)', () => {
  it('tiers: percent cutoffs, rank 1 always top 1%', () => {
    expect(lbTierFor(1, 1).id).toBe('top1'); expect(lbTierFor(1, 3).id).toBe('top1');
    expect(tierCutoff(LB_TIERS[0]!, 1000)).toBe(10); expect(lbTierFor(10, 1000).id).toBe('top1'); expect(lbTierFor(11, 1000).id).toBe('top5');
    expect(lbTierFor(500, 1000).id).toBe('top50'); expect(lbTierFor(501, 1000).id).toBe('all'); expect(lbTierFor(1000, 1000).id).toBe('all');
  });

  it('pays the next day, once, by percent rank; the client claims it through the economy mail path', async () => {
    const app = makeApp(T0);
    const names = ['PlayerA', 'PlayerB', 'PlayerC', 'PlayerD'];
    const ps = [];
    for (let i = 0; i < 4; i++) { const p = await player(app, names[i]!, strongSave(`acc_dddddd${i}d-aaaa-bbbb-cccc-dddddddddddd`, 10 + i * 15, 1 + i)); await submit(app, p); ps.push(p); }
    const board = (await app.call('GET', '/v1/leaderboard/boss')).body.top as { name: string }[];
    expect((await app.call('GET', '/v1/mail', undefined, ps[0]!.h)).body.messages).toEqual([]);     // same day: nothing yet
    app.clock.t += DAY_MS;
    const winner = ps.find((p) => p.body.displayName === board[0]!.name)!, last = ps.find((p) => p.body.displayName === board[3]!.name)!;
    const wm = (await app.call('GET', '/v1/mail', undefined, winner.h)).body.messages as any[];
    expect(wm).toHaveLength(1);
    expect(wm[0].id).toBe(`lb:${utcDay(T0)}:${winner.id}`);
    expect(wm[0].title).toContain('Top 1%');
    expect(wm[0].reward.items).toEqual(LB_TIERS[0]!.reward);
    expect(isLbReward(wm[0].reward)).toBe(true);
    const lm = (await app.call('GET', '/v1/mail', undefined, last.h)).body.messages as any[];
    expect(lm[0].title).toContain('Participant');
    expect((await app.call('GET', '/v1/mail', undefined, winner.h)).body.messages).toHaveLength(1);  // not paid twice
    expect((app.env.DB as any).raw.prepare('SELECT COUNT(*) n FROM mail').get().n).toBe(4);

    // client side: claim through the engine mail path (EconomyService.claimMail wraps exactly this)
    const local = strongSave('acc_local');
    const withMail = addMail(local, { ...wm[0], source: 'server' });
    const claimed = claimMail(withMail, wm[0].id, mulberry32(1), app.clock.t);
    expect(claimed.ok).toBe(true);
    if (claimed.ok) expect(claimed.save.currencies.diamonds).toBe(local.currencies.diamonds + 60);
  });

  it('the client refuses a tampered leaderboard reward', () => {
    const forged = { ...lbMail(1, 'acc_x', 1, 10, 0), reward: { items: [{ kind: 'diamonds' as const, amount: 99_999 }] } };
    const s = addMail(strongSave('acc_local'), forged);
    const r = claimMail(s, forged.id, mulberry32(1), 1000);
    expect(r.ok).toBe(false);
  });
});
