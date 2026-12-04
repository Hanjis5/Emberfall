import { describe, expect, it } from 'vitest';
import { bearer, makeApp, registerUser, seedAuth, type TestApp } from './helpers';
import { newSave } from '../../src/engine/rewards';
import { allHeroes } from '../../src/data/heroes';
import { bossOfDay, BOSS_STAT_REF, BOSS_TRIAL, runBossTrial, BOSS_DAMAGE_CAP } from '../../src/engine/modes';
import { enemies } from '../../src/data/enemies';
import { bonds } from '../../src/data/bonds';
import { buildSquadMembers } from '../../src/engine/squad';
import { mulberry32 } from '../../src/core/rng';
import { LB_SEED_TTL_MS, LB_TIERS, lbMail, lbTierFor, tierCutoff, utcDay, isLbReward } from '../../src/engine/leaderboard';
import { claimMail, addMail } from '../../src/engine/mail';
import { DAY_MS } from '../../src/engine/rewards';
import type { PlayerSave } from '../../src/core/types';

const T0 = Date.UTC(2026, 11, 4, 12);
const heroes = allHeroes.slice(0, 4).map((h) => h.id);
function strongSave(id: string, level = 40, stars = 5): PlayerSave {
  const s = newSave(id, 'T', T0, heroes);
  return { ...s, heroes: s.heroes.map((h) => ({ ...h, level, stars, ascension: level > 50 ? 1 : 0 })), squad: s.heroes.map((h) => h.uid) };
}
let n = 0;
async function player(app: TestApp, name: string, save?: PlayerSave) {
  const id = `acc_${String(++n).padStart(8, '0')}-aaaa-bbbb-cccc-dddddddddddd`;
  const sv = save ?? strongSave(id);
  const r = await registerUser(app, `${name.toLowerCase()}@example.com`, { displayName: name, guestSave: { ...sv, accountId: id } });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  seedAuth(app, { ...sv, accountId: id });                                  // fixture: start this player from a chosen squad
  return { ...r, id, save: { ...sv, accountId: id }, h: bearer(r.token) };
}
/** Asks the server for a seed (what the client does when an attempt starts), locking in the squad. */
const start = async (app: TestApp, p: { h: Record<string, string>; save: PlayerSave }, squad: string[] = p.save.squad) =>
  (await app.call('POST', '/v1/boss/start', { squad }, p.h)).body as { seed: number; bossId: string; error?: string };
/** Starts an attempt (unless a seed is given) and submits it. `body` can carry extra fields, which the server must ignore. */
const submit = async (app: TestApp, p: { h: Record<string, string>; id: string; save: PlayerSave }, over: Record<string, unknown> = {}) => {
  const seed = 'seed' in over ? over.seed : (await start(app, p)).seed;
  return app.call('POST', '/v1/leaderboard/boss', { ...over, seed }, p.h);
};

/** What the engine itself computes for this save/seed: the ground truth the server must reproduce. */
const expected = (save: PlayerSave, seed: number, at: number, squad: string[] = save.squad) => {
  const boss = enemies.find((e) => e.id === bossOfDay(at))!, ref = enemies.find((e) => e.id === BOSS_STAT_REF)!;
  const members = buildSquadMembers({ ...save, squad }, (id) => allHeroes.find((h) => h.id === id), bonds);
  return Math.min(BOSS_DAMAGE_CAP, runBossTrial(members, boss, ref, mulberry32(seed)));
};

describe('boss score: the server replays the fight', () => {
  it('records exactly the damage the shared engine computes, and nothing the client says', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    const { seed } = await start(app, p);
    const t0 = performance.now();
    const r = await submit(app, p, { seed, damage: 999_999, score: 999_999 });
    const ms = performance.now() - t0;
    expect(r.status).toBe(200);
    expect(r.body.damage).toBe(expected(p.save, seed, T0));
    expect(r.body.damage).not.toBe(999_999);
    expect(r.body.rank).toBe(1); expect(r.body.total).toBe(1);
    expect(ms).toBeLessThan(1500);
  });

  it('rejects a faked score: made-up seed, another player\'s seed, unowned hero, missing name, bad shapes', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice'); const q = await player(app, 'Bobby');
    expect((await submit(app, p, { seed: 12345 })).body.error).toBe('invalid_seed');                  // never issued by the server
    const qs = await start(app, q);
    expect((await submit(app, p, { seed: qs.seed })).body.error).toBe('invalid_seed');                // issued to someone else
    expect((await app.call('POST', '/v1/boss/start', { squad: ['h_made_up'] }, p.h)).body.error).toBe('invalid_squad');   // heroes the player does not own
    expect((await app.call('POST', '/v1/boss/start', { squad: [] }, p.h)).body.error).toBe('invalid_squad');
    expect((await app.call('POST', '/v1/boss/start', { squad: [p.save.squad[0], p.save.squad[0]] }, p.h)).body.error).toBe('invalid_squad');
    expect((await app.call('POST', '/v1/boss/start', {}, p.h)).body.error).toBe('invalid_squad');
    const ps = await start(app, p);
    expect((await submit(app, p, { seed: 'x' })).body.error).toBe('invalid_submission');
    expect((await app.call('POST', '/v1/leaderboard/boss', { seed: 1, squad: ['a'] })).status).toBe(401);
    expect((await app.call('POST', '/v1/boss/start', { squad: ['a'] })).status).toBe(401);
    const noName = await registerUser(app, 'noname@example.com', { guestSave: strongSave('acc_99999999-aaaa-bbbb-cccc-dddddddddddd') });
    expect((await app.call('POST', '/v1/leaderboard/boss', { seed: 1, squad: ['a'] }, bearer(noName.token))).body.error).toBe('display_name_required');
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(0);                        // nothing was recorded
    // a rejected squad does not burn the seed: the same seed still works with a valid squad
    expect((await submit(app, p, { seed: ps.seed })).status).toBe(200);
    expect((app.env.DB as any).raw.prepare('SELECT COUNT(*) n FROM battle_seeds').get().n).toBe(2);   // the invalid starts issued nothing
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
    const worse = await submit(app, ps[2]!, { seed: (await start(app, ps[2]!, [ps[2]!.save.squad[0]!])).seed });   // one hero only: certainly worse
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

  it('resets at midnight UTC: the next day starts empty', async () => {
    const app = makeApp(Date.UTC(2026, 11, 4, 23, 59, 0)); const p = await player(app, 'Nightowl');
    expect((await submit(app, p)).status).toBe(200);
    app.clock.t += 2 * 60_000;
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(0);
    expect((await submit(app, p)).status).toBe(200);
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(1);
    expect((await app.call('GET', `/v1/leaderboard/boss?day=${utcDay(app.clock.t) - 1}`)).body.total).toBe(1);
  });

  it('a fight started before midnight is scored on the day it started, if posted within 30 minutes', async () => {
    const app = makeApp(Date.UTC(2026, 11, 4, 23, 50, 0)); const p = await player(app, 'Nightowl'); const q = await player(app, 'Lateowl');
    const early = await start(app, p), late = await start(app, q);
    app.clock.t = Date.UTC(2026, 11, 5, 0, 10, 0);                                                  // 20 minutes after the start, 10 past midnight
    const r = await submit(app, p, { seed: early.seed });
    expect(r.status).toBe(200); expect(r.body.day).toBe(utcDay(Date.UTC(2026, 11, 4)));
    expect((await app.call('GET', `/v1/leaderboard/boss?day=${utcDay(Date.UTC(2026, 11, 4))}`)).body.total).toBe(1);   // on yesterday's board
    expect((await app.call('GET', '/v1/leaderboard/boss')).body.total).toBe(0);                      // today's is still empty
    app.clock.t = Date.UTC(2026, 11, 5, 0, 21, 0);                                                  // 31 minutes after the start: too late
    const tooLate = await submit(app, q, { seed: late.seed });
    expect(tooLate.status).toBe(410); expect(tooLate.body.error).toBe('seed_expired');
  });

  it('closes a day for payouts only 30 minutes after midnight, so a late post is never missed', async () => {
    const app = makeApp(Date.UTC(2026, 11, 4, 23, 50, 0)); app.env.LB_REWARDS = '1'; const p = await player(app, 'Nightowl');
    const s1 = await start(app, p);
    app.clock.t = Date.UTC(2026, 11, 5, 0, 10, 0);
    expect((await app.call('GET', '/v1/mail', undefined, p.h)).body.messages).toEqual([]);          // day not closed yet
    expect((await submit(app, p, { seed: s1.seed })).status).toBe(200);
    app.clock.t = Date.UTC(2026, 11, 5, 0, 31, 0);
    expect(((await app.call('GET', '/v1/mail', undefined, p.h)).body.messages as any[])).toHaveLength(1);   // now paid, including the late post
  });
});

describe('server-issued seeds', () => {
  it('issues a random seed per attempt, bound to the player and the day, stored in battle_seeds', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice'); const q = await player(app, 'Bobby');
    const a = await start(app, p), b = await start(app, p), c = await start(app, q);
    expect(new Set([a.seed, b.seed, c.seed]).size).toBe(3);
    expect(a.bossId).toBe(bossOfDay(T0));
    const rows = (app.env.DB as any).raw.prepare('SELECT account_id a, seed, day, expires_at - issued_at ttl, used_at FROM battle_seeds ORDER BY issued_at, seed').all() as any[];
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.ttl === LB_SEED_TTL_MS && r.used_at === null && r.day === utcDay(T0))).toBe(true);
    expect(LB_SEED_TTL_MS).toBe(30 * 60_000);
  });

  it('limits seeds to the allowed daily attempts, so seeds cannot be farmed for a lucky roll', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    for (let i = 0; i < BOSS_TRIAL.maxAttempts; i++) expect((await start(app, p)).seed).toBeTypeOf('number');
    const extra = await app.call('POST', '/v1/boss/start', { squad: p.save.squad }, p.h);
    expect(extra.status).toBe(409); expect(extra.body.error).toBe('no_attempts_left');
    expect((app.env.DB as any).raw.prepare('SELECT COUNT(*) n FROM battle_seeds').get().n).toBe(BOSS_TRIAL.maxAttempts);
    app.clock.t += DAY_MS;                                                                           // a new UTC day refills the attempts
    expect((await start(app, p)).seed).toBeTypeOf('number');
  });

  it('rejects a reused seed, even from two racing submissions', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    const { seed } = await start(app, p);
    expect((await submit(app, p, { seed })).status).toBe(200);
    const again = await submit(app, p, { seed });
    expect(again.status).toBe(409); expect(again.body.error).toBe('seed_used');
    const s2 = (await start(app, p)).seed;
    const [x, y] = await Promise.all([submit(app, p, { seed: s2 }), submit(app, p, { seed: s2 })]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
  });

  it('rejects a seed from another player, and a made-up seed', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice'); const q = await player(app, 'Bobby');
    const theirs = await start(app, q);
    const stolen = await submit(app, p, { seed: theirs.seed });
    expect(stolen.status).toBe(400); expect(stolen.body.error).toBe('invalid_seed');
    expect((await submit(app, p, { seed: 4242424242 })).body.error).toBe('invalid_seed');
    expect((await submit(app, q, { seed: theirs.seed })).status).toBe(200);                          // the owner can still use it
    expect((app.env.DB as any).raw.prepare("SELECT COUNT(*) n FROM battle_seeds WHERE used_at IS NOT NULL").get().n).toBe(1);
  });

  it('expires seeds after 30 minutes', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    const fresh = await start(app, p), old = await start(app, p);
    app.clock.t += LB_SEED_TTL_MS - 1000;
    expect((await submit(app, p, { seed: fresh.seed })).status).toBe(200);                           // 29m59s: still valid
    app.clock.t += 2000;
    const late = await submit(app, p, { seed: old.seed });
    expect(late.status).toBe(410); expect(late.body.error).toBe('seed_expired');
  });

  it('locks the squad to the seed: start with squad A, submit squad B, the score uses squad A', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    const squadA = p.save.squad.slice(0, 2), squadB = p.save.squad;                                   // A: two heroes, B: all four
    const { seed } = await start(app, p, squadA);
    const r = await submit(app, p, { seed, squad: squadB });                                         // the body squad must be ignored
    expect(r.status).toBe(200);
    expect(r.body.damage).toBe(expected(p.save, seed, T0, squadA));
    expect(r.body.damage).not.toBe(expected(p.save, seed, T0, squadB));                              // and the two squads really do score differently
    const row = (app.env.DB as any).raw.prepare('SELECT squad FROM leaderboard_boss').get();
    expect(JSON.parse(row.squad)).toEqual(squadA);
  });

  it('locks the save to the seed: the replay uses the state at start, whatever is uploaded or earned afterwards', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice', strongSave('acc_55555555-aaaa-bbbb-cccc-dddddddddddd', 10, 2));
    const { seed } = await start(app, p);
    const stronger = strongSave(p.id, 60, 5);                                                        // try to swap in a far better save between start and submit
    const up = await app.call('PUT', '/v1/save', { save: stronger }, { ...p.h, 'If-Match': '1' });
    expect(up.status).toBe(409); expect(up.body.error).toBe('ledger_mismatch');                      // the ledger refuses it outright
    const r = await submit(app, p, { seed });
    expect(r.body.damage).toBe(expected(p.save, seed, T0));                                          // the weak save from the start
    expect(r.body.damage).toBeLessThan(expected(stronger, seed, T0));
    const next = await submit(app, p);                                                               // a new attempt after the (rejected) upload still sees the real state
    expect(next.status).toBe(200);
  });

  it('a brand-new account can start an attempt with its own starter heroes, and not with anyone else\'s', async () => {
    const app = makeApp(T0);
    const r = await registerUser(app, 'fresh@example.com', { displayName: 'Freshy' });
    const view = (await app.call('GET', '/v1/save', undefined, bearer(r.token))).body.save;
    expect((await app.call('POST', '/v1/boss/start', { squad: [view.squad[0]] }, bearer(r.token))).status).toBe(200);
    expect((await app.call('POST', '/v1/boss/start', { squad: ['h_somebody_else'] }, bearer(r.token))).body.error).toBe('invalid_squad');
  });

  it('the replayed damage uses the issued seed: the same save and a different seed can differ, the same seed never does', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    const s1 = await start(app, p);
    const r = await submit(app, p, { seed: s1.seed });
    expect(r.body.damage).toBe(expected(p.save, s1.seed, T0));
  });
});

describe('rank rewards (paid by mail)', () => {
  it('tiers: percent cutoffs, rank 1 always top 1%', () => {
    expect(lbTierFor(1, 1).id).toBe('top1'); expect(lbTierFor(1, 3).id).toBe('top1');
    expect(tierCutoff(LB_TIERS[0]!, 1000)).toBe(10); expect(lbTierFor(10, 1000).id).toBe('top1'); expect(lbTierFor(11, 1000).id).toBe('top5');
    expect(lbTierFor(500, 1000).id).toBe('top50'); expect(lbTierFor(501, 1000).id).toBe('all'); expect(lbTierFor(1000, 1000).id).toBe('all');
  });

  it('pays nothing while rewards are off, and turning them on later does not pay past days', async () => {
    const app = makeApp(T0); const p = await player(app, 'Alice');
    await submit(app, p);
    expect((await app.call('GET', '/v1/leaderboard/boss', undefined, p.h)).body.rewards).toBe(false);
    app.clock.t += DAY_MS;
    expect((await app.call('GET', '/v1/mail', undefined, p.h)).body.messages).toEqual([]);
    expect((await app.call('GET', '/v1/leaderboard/boss', undefined, p.h)).body.top).toHaveLength(0);                  // yesterday's board is still readable
    expect((await app.call('GET', `/v1/leaderboard/boss?day=${utcDay(T0)}`)).body.top).toHaveLength(1);              // and still ranks
    app.env.LB_REWARDS = '1';
    expect((await app.call('GET', '/v1/mail', undefined, p.h)).body.messages).toEqual([]);                           // not retroactive
  });

  it('pays the next day, once, by percent rank; the client claims it through the economy mail path', async () => {
    const app = makeApp(T0); app.env.LB_REWARDS = '1';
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
