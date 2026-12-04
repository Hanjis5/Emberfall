import { describe, expect, it } from 'vitest';
import { bearer, makeApp, registerUser, seedAuth } from './helpers';
import { Sim } from './sim';
import { loadAuth, rebuildFromLedger, CLOCK_SKEW_MS } from '../src/ledger';
import { diffProtected } from '../../src/engine/ledgerGuard';
import type { EconomyTxn } from '../../src/core/economy';
import { getCounter } from '../../src/engine/rewards';
import { createBattle, stepTurn } from '../../src/engine/battle';
import { BOSS_STAT_REF, BOSS_TRIAL, bossDamage, bossOfDay, bossTrialDef } from '../../src/engine/modes';
import { initialOp } from '../../src/engine/replay';
import { mulberry32 } from '../../src/core/rng';
import { CONTENT } from '../src/content';

const T0 = Date.UTC(2026, 11, 4, 12);
let n = 0;
const newId = () => `acc_${String(++n).padStart(8, '0')}-1111-2222-3333-444444444444`;

async function setup(tweak?: ConstructorParameters<typeof Sim>[2]) {
  const app = makeApp(T0);
  const sim = new Sim(newId(), T0, tweak);
  const r = await registerUser(app, `p${n}@example.com`, { displayName: `Player${n}`, guestSave: sim.save });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  if (tweak) seedAuth(app, sim.save);                                               // fixture: a state the tests start from (no history needed)
  const claim = (txns: EconomyTxn[] = sim.txns, extra: Record<string, unknown> = {}) => app.call('POST', '/v1/economy/claim', { txns, ...extra }, bearer(r.token));
  const auth = async () => (await loadAuth(app.env, sim.id))!.save;
  return { app, sim, claim, auth, token: r.token };
}
const play = (sim: Sim) => {
  sim.at(T0 + 60_000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll'));
  sim.at(T0 + 120_000); expect(sim.clear('c1s1', 101)).toBe(true);
  sim.at(T0 + 180_000); expect(sim.clear('c1s2', 102, 'manual')).toBe(true);   // a manual fight with hand-picked skills, then Auto
  sim.at(T0 + 240_000); sim.do((e, s) => e.spendOnHero(s, { kind: 'level_up', heroUid: s.heroes[0]!.uid, levels: 3 }));
  sim.at(T0 + 250_000); sim.do((e, s) => e.visitShop(s));
};

describe('POST /v1/economy/claim: an honest session', () => {
  it('replays summon, stage clears (auto and manual), level-ups and shop visits to exactly the client state', async () => {
    const { sim, claim, auth } = await setup(); play(sim);
    const r = await claim();
    expect(r.status).toBe(200); expect(r.body.rejected).toBeNull();
    expect(r.body.accepted).toEqual(sim.txns.map((t) => t.nonce));
    expect(r.body.nonce).toBe(sim.save.rngNonce);
    expect(diffProtected(await auth(), sim.save)).toEqual([]);                       // gems, heroes, gear, progress all agree
    expect((await auth()).progress.clearedStages).toEqual(sim.save.progress.clearedStages);
  });

  it('keeps the ledger in txns and can rebuild the state from baseline + txns alone', async () => {
    const { app, sim, claim, auth } = await setup(); play(sim); await claim();
    const rows = (app.env.DB as any).raw.prepare('SELECT kind, verified FROM txns ORDER BY nonce').all() as any[];
    expect(rows.map((x) => x.kind)).toEqual(sim.txns.map((t) => t.kind));
    expect(rows.every((x) => x.verified === 1)).toBe(true);
    const rebuilt = await rebuildFromLedger(app.env, sim.id);
    expect(diffProtected(rebuilt!, await auth())).toEqual([]);
  });

  it('accepts a retried batch and partial batches in order', async () => {
    const { sim, claim } = await setup(); play(sim);
    const half = sim.txns.length >> 1;
    expect((await claim(sim.txns.slice(0, half))).body.accepted).toHaveLength(half);
    const again = await claim(sim.txns);                                              // resend everything
    expect(again.body.skipped).toBe(half); expect(again.body.accepted).toHaveLength(sim.txns.length - half); expect(again.body.rejected).toBeNull();
  });

  it('returns the server save, which the client can adopt', async () => {
    const { sim, claim } = await setup(); play(sim);
    const r = await claim();
    expect(r.body.save.currencies).toEqual(sim.save.currencies);
    expect(r.body.save.economyId).toBe(sim.id);
    expect(r.body.save.ledger).toEqual([]);
  });
});

describe('POST /v1/economy/claim: forgeries are rejected and logged', () => {
  const rejectedWith = async (mutate: (txns: EconomyTxn[], sim: Sim) => EconomyTxn[], reason: string, prep: (sim: Sim) => void = play) => {
    const { app, sim, claim, auth } = await setup(); prep(sim);
    const before = await auth();
    const r = await claim(mutate(JSON.parse(JSON.stringify(sim.txns)), sim));
    expect(r.status).toBe(200); expect(r.body.rejected?.reason).toBe(reason);
    expect((app.env.DB as any).raw.prepare("SELECT COUNT(*) n FROM security_log WHERE kind = 'txn_rejected'").get().n).toBeGreaterThanOrEqual(1);
    return { app, sim, r, before, auth };
  };

  it('extra gems claimed in a txn result', async () => {
    const { auth, before, r } = await rejectedWith((t) => { const s = t.find((x) => x.kind === 'summon')!; s.deltas.diamonds += 5000; return t; }, 'result_mismatch');
    expect(r.body.accepted).toEqual([]);                                              // nothing from the forged txn onward was applied
    expect((await auth()).currencies.diamonds).toBe(before.currencies.diamonds);
  });
  it('a forged summon result (a better hero than the seed gives)', async () => {
    await rejectedWith((t) => { const s = t.find((x) => x.kind === 'summon')!; (s.result as any).pulls[0].rarity = 'ultra_rare'; return t; }, 'result_mismatch');
  });
  it('a skipped transaction (nonce gap)', async () => { await rejectedWith((t) => t.filter((_, i) => i !== 1), 'nonce_gap'); });
  it('a seed made for another account id (summon luck shopping)', async () => {
    await rejectedWith((t) => { t[0]!.seed = (t[0]!.seed + 1) >>> 0; return t; }, 'seed_mismatch');
  });
  it('a stage clear with the wrong turn count', async () => {
    await rejectedWith((t) => { const c = t.find((x) => x.kind === 'stage_clear')!; (c.input as any).claim.turns += 1; return t; }, 'replay_mismatch');
  });
  it('a stage clear for a stage the squad cannot actually beat', async () => {
    await rejectedWith((t) => {
      const c = t.find((x) => x.kind === 'stage_clear')!;
      c.input = { stageId: 'c6s10', claim: { ...(c.input as any).claim, stageId: 'c6s10' } }; return t;
    }, 'replay_not_won');
  });
  it('a stage clear with no stage start (no energy paid)', async () => {
    await rejectedWith((t) => t, 'no_battle_ticket', (sim) => { sim.at(T0 + 60_000); const claim = sim.battle('c1s1', 401)!; sim.do((e, s) => e.completeStage(s, sim.stage('c1s1'), claim)); });
  });
  it('one battle claimed twice with the same seed', async () => {
    await rejectedWith((t) => t, 'seed_reused', (sim) => { sim.at(T0 + 60_000); sim.clear('c1s1', 501); sim.at(T0 + 120_000); sim.clear('c1s1', 501); });
  });
  it('timestamps going backwards or far into the future', async () => {
    await rejectedWith((t) => { t[2]!.at = t[1]!.at - 1000; return t; }, 'clock_backwards');
    await rejectedWith((t) => { t[t.length - 1]!.at = T0 + CLOCK_SKEW_MS + 60_000; return t; }, 'clock_ahead');
  });
  it('purchases, promo codes and admin edits (no server-side tables yet)', async () => {
    for (const kind of ['purchase', 'promo_redeem', 'admin'] as const) {
      await rejectedWith((t) => { t[t.length - 1] = { ...t[t.length - 1]!, kind } as EconomyTxn; return t; }, 'unsupported_online');
    }
  });
  it('an unknown kind', async () => { await rejectedWith((t) => { (t[0] as any).kind = 'free_gems'; return t; }, 'unsupported_online'); });
  it('garbage entries are ignored, never crash', async () => {
    const { claim } = await setup();
    const r = await claim([null, 5, 'x', {}, { kind: 'summon' }] as any);
    expect(r.status).toBe(200); expect(r.body.accepted).toEqual([]); expect(r.body.rejected).toBeNull();
  });
});

describe('boss proofs', () => {
  const ready = (s: any) => ({ ...s, progress: { ...s.progress, chapterUnlocked: 4, clearedStages: { c1s10: 3, c2s10: 3 } } });
  const fight = (sim: Sim) => {
    const boss = CONTENT.enemies.find((e) => e.id === bossOfDay(sim.clock.now()))!, ref = CONTENT.enemies.find((e) => e.id === BOSS_STAT_REF)!;
    const squad = sim.save.squad.slice(0, 4);
    const b = createBattle(sim.members(squad), [[{ def: bossTrialDef(boss, ref), level: BOSS_TRIAL.level }]], { rng: mulberry32(777), auto: true, maxTurns: BOSS_TRIAL.maxTurns });
    const ops = [initialOp(b, true)];
    let g = 0; while (b.state === 'running' && g++ < 100000) stepTurn(b);
    return { damage: bossDamage(b.events), proof: { seed: 777, squad, ops, upTo: b.events.length } };
  };
  it('accepts a boss settle the replay reproduces, rejects an inflated one and one with no proof', async () => {
    const ok = await setup(ready); ok.sim.at(T0 + 60_000); ok.sim.do((e, s) => e.bossStart(s));
    const { damage, proof } = fight(ok.sim);
    ok.sim.do((e, s) => e.bossSettle(s, damage, proof));
    const r = await ok.claim();
    expect(r.body.rejected).toBeNull();
    expect(getCounter(await ok.auth(), 'daily:boss_settled')).toBe(getCounter(ok.sim.save, 'daily:boss_settled'));
    expect(diffProtected(await ok.auth(), ok.sim.save)).toEqual([]);

    const forged = await setup(ready); forged.sim.at(T0 + 60_000); forged.sim.do((e, s) => e.bossStart(s));
    forged.sim.do((e, s) => e.bossSettle(s, damage + 5000, proof));
    expect((await forged.claim()).body.rejected?.reason).toBe('replay_mismatch');

    const noProof = await setup(ready); noProof.sim.at(T0 + 60_000); noProof.sim.do((e, s) => e.bossStart(s)); noProof.sim.do((e, s) => e.bossSettle(s, 40_000));
    expect((await noProof.claim()).body.rejected?.reason).toBe('missing_proof');
  });
});

describe('owner-granted admin role with SKIP_REPLAY_FOR_ADMIN (local dev only)', () => {
  it('trusts dev batches (admin edits are not replayable) and logs them; a normal account never gets this', async () => {
    const { app, sim, claim } = await setup();
    sim.at(T0 + 60_000); sim.do((e, s) => e.adminSetCurrencies(s, { diamonds: 99_999 }, 'test'));
    expect((await claim()).body.rejected?.reason).toBe('unsupported_online');            // a player: refused
    (app.env.DB as any).raw.prepare("INSERT INTO admin_roles (account_id, role, granted_by, granted_at) VALUES (?, 'admin', 'owner', 0)").run(sim.id);
    expect((await claim()).body.rejected?.reason).toBe('unsupported_online');        // the role alone does nothing: the flag is off by default
    Object.assign(app.env, { SKIP_REPLAY_FOR_ADMIN: '1', ENVIRONMENT: 'local' }); app.host = 'localhost';
    const r = await claim();
    expect(r.body.rejected).toBeNull(); expect(r.body.accepted).toEqual(sim.txns.map((t) => t.nonce));
    expect((app.env.DB as any).raw.prepare("SELECT COUNT(*) n FROM security_log WHERE kind = 'admin_batch_trusted'").get().n).toBe(1);
  });
});

describe('rank-reward mail through the ledger', () => {
  const addMail = async (sim: Sim, msg: any) => { const { addMail: add } = await import('../../src/engine/mail'); sim.save = add(sim.save, { ...msg, source: 'server' }); };
  it('a delivered rank reward is claimed through the ledger and pays exactly the tier reward', async () => {
    const { app, sim, claim, auth, token } = await setup();
    app.env.LB_REWARDS = '1';
    const h = bearer(token);
    const st = await app.call('POST', '/v1/boss/start', { squad: sim.save.squad }, h);
    expect((await app.call('POST', '/v1/leaderboard/boss', { seed: st.body.seed }, h)).status).toBe(200);
    app.clock.t += 86_400_000;                                                   // the next UTC day
    const mail = (await app.call('GET', '/v1/mail', undefined, h)).body.messages as any[];
    expect(mail).toHaveLength(1);
    sim.at(app.clock.t); await addMail(sim, mail[0]);
    const before = sim.save.currencies.diamonds;
    sim.do((e, s) => e.claimMail(s, mail[0].id));
    expect(sim.save.currencies.diamonds).toBe(before + 60);                       // Top 1% of a field of one
    expect((await claim()).body.rejected).toBeNull();
    expect((await auth()).currencies.diamonds).toBe(sim.save.currencies.diamonds);
  });

  it('a forged reward mail (one the server never sent) cannot be claimed', async () => {
    const { app, sim, claim, auth } = await setup();
    const before = (await auth()).currencies.diamonds;
    sim.at(T0 + 60_000);
    await addMail(sim, { id: 'lb:1:forged', title: 'Boss Trial ranking: Top 1%', body: 'x', sentAt: 1, reward: { items: [{ kind: 'diamonds', amount: 60 }, { kind: 'gold', amount: 12000 }, { kind: 'dust', amount: 20 }] } });
    sim.do((e, s) => e.claimMail(s, 'lb:1:forged'));
    const r = await claim();
    expect(r.body.rejected?.reason).toBe('unknown_mail');
    expect((await auth()).currencies.diamonds).toBe(before);
    void app;
  });
});
