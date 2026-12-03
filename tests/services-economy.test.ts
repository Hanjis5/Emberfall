import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { txnSeed } from '../src/core/rng';
import { newSave } from '../src/engine/rewards';
import { buildBundledPack } from '../src/services/content';
import { EconomyError, LEDGER_CAP, createLocalEconomy, replayTxn, replayTxnDetailed } from '../src/services/economy';
import { migrate } from '../src/services/save';
import { makeSave } from './services-fixtures';

const content = buildBundledPack();
const mk = (t = 1_000_000) => createLocalEconomy({ clock: new FakeClock(t), content });
const fresh = () => { const s = newSave('acc_test', 'T', 1_000_000, content.heroes.slice(0, 4).map((h) => h.id)); return { ...s, currencies: { gold: 50_000, diamonds: 10_000 } }; };
const stage1 = content.chapters[0]!.stages[0]!;

describe('LocalEconomyService', () => {
  it('summon is deterministic per (account, kind, nonce), bumps nonce and fills the ledger', () => {
    const a = mk().summon(fresh(), 'premium', 10, 'currency');
    const b = mk().summon(fresh(), 'premium', 10, 'currency');
    expect(a.txn).toEqual(b.txn);
    expect(a.txn.seed).toBe(txnSeed('acc_test', 'summon', 0));
    expect(a.save.rngNonce).toBe(1);
    expect(a.save.ledger).toHaveLength(1);
    expect(a.txn.deltas.diamonds).toBe(-3000);
    // next txn uses the next nonce => different seed
    expect(mk().summon(a.save, 'premium', 1, 'currency').txn.seed).toBe(txnSeed('acc_test', 'summon', 1));
  });

  it('scroll payment requires scrolls and leaves currency alone', () => {
    const s = fresh(); // starter has 2 premium scrolls
    expect(() => mk().summon(s, 'premium', 10, 'scroll')).toThrow(EconomyError);
    const r = mk().summon(s, 'premium', 1, 'scroll');
    expect(r.txn.deltas.diamonds).toBe(0);
    expect(r.save.quests.counters['item:summon_scroll_premium']).toBe(1);
  });

  it('failed transactions do not consume the nonce or touch the save', () => {
    const s = { ...fresh(), currencies: { gold: 0, diamonds: 0 } };
    expect(() => mk().summon(s, 'premium', 10, 'currency')).toThrow(EconomyError);
    expect(s.rngNonce).toBe(0);
  });

  it('replayTxn verifies summon and stage_clear, and detects tampering', () => {
    const eco = mk();
    const s0 = fresh();
    const sm = eco.summon(s0, 'premium', 10, 'currency');
    expect(replayTxn(s0, sm.txn, content)).toBe(true);
    const forged = { ...sm.txn, result: { ...(sm.txn.result as object), pulls: [] } };
    expect(replayTxn(s0, forged, content)).toBe(false);
    expect(replayTxn(s0, { ...sm.txn, deltas: { gold: 0, diamonds: 99999 } }, content)).toBe(false);

    const claim = { stageId: stage1.id, seed: 5, squad: s0.squad, auto: true, won: true, turns: 12, stars: 3 };
    const sc = eco.completeStage(sm.save, stage1, claim);
    expect(sc.save.progress.clearedStages[stage1.id]).toBe(3);
    expect(sc.txn.deltas.gold).toBeGreaterThan(0);
    expect(replayTxn(sm.save, sc.txn, content)).toBe(true);
    expect(replayTxnDetailed(s0, sc.txn, content).reason).toBe('nonce_mismatch'); // wrong "before" save
    // Inflated client claim of different stars changes rewards/result -> mismatch
    expect(replayTxn(sm.save, { ...sc.txn, input: { ...(sc.txn.input as object), claim: { ...claim, stars: 1 } } }, content)).toBe(false);
  });

  it('ledger is a ring of the last 50 txns', () => {
    let s = fresh();
    const eco = mk();
    for (let i = 0; i < LEDGER_CAP + 7; i++) s = eco.adminGrant(s, { items: [{ kind: 'gold', amount: 1 }] }, 't').save;
    expect(s.ledger).toHaveLength(LEDGER_CAP);
    expect(s.ledger[0]!.nonce).toBe(7);
    expect(s.rngNonce).toBe(LEDGER_CAP + 7);
  });

  it('shop: placeholder receipts are idempotent; daily chest cooldown; convert spends diamonds', () => {
    const clock = new FakeClock(5000);
    const eco = createLocalEconomy({ clock, content });
    const s0 = makeSave('a', { currencies: { gold: 0, diamonds: 100 } });
    const rc = { sku: 'diamonds_80', receiptId: 'order-1', provider: 'google_play' as const, verifiedBy: 'local_placeholder' as const, at: 5000 };
    const a = eco.grantPurchase(s0, 'diamonds_80', rc);
    expect(a.save.currencies.diamonds).toBe(100 + 160);
    const dup = eco.grantPurchase(a.save, 'diamonds_80', rc);
    expect(dup.save).toBe(a.save);
    expect(dup.save.ledger).toHaveLength(1);
    const d1 = eco.claimDailyChest(a.save);
    clock.advance(1000);
    expect(() => eco.claimDailyChest(d1.save)).toThrow(/cooldown/);
    expect(eco.convertDiamondsToGold(d1.save, 'convert_50').txn.deltas).toEqual({ gold: 10_000, diamonds: -50 });
  });

  it('hero spend and sweep go through the economy', () => {
    const eco = mk();
    let s = fresh();
    s = { ...s, currencies: { gold: 1e6, diamonds: 0 }, quests: { ...s.quests, counters: { ...s.quests.counters, 'item:hero_xp': 1e6 } } };
    const uid = s.heroes[0]!.uid;
    const lv = eco.spendOnHero(s, { kind: 'level_up', heroUid: uid, levels: 3 });
    expect(lv.save.heroes[0]!.level).toBe(4);
    expect(replayTxn(s, lv.txn, content)).toBe(true);
    expect(() => eco.sweepStage(s, stage1, 1)).toThrow(/three_stars/);
    const cleared = { ...s, progress: { ...s.progress, clearedStages: { [stage1.id]: 3 } } };
    const sw = eco.sweepStage(cleared, stage1, 3);
    expect(sw.save.energy.value).toBe(cleared.energy.value - stage1.energy * 3);
    expect(replayTxn(cleared, sw.txn, content)).toBe(true);
  });
});

describe('save v1 -> v2 migration', () => {
  it('keeps all progress and adds nonce/identities/ledger', () => {
    const v1 = { ...fresh(), version: 1 } as Record<string, unknown>;
    delete v1.rngNonce; delete v1.identities; delete v1.ledger;
    const s0 = { ...(v1 as object), currencies: { gold: 1234, diamonds: 56 },
      progress: { clearedStages: { a: 3, b: 1 }, chapterUnlocked: 3 }, purchases: [{ id: 'diamonds_80#x', at: 9 }] } as Record<string, unknown>;
    const m = migrate(JSON.parse(JSON.stringify(s0)));
    expect(m.version).toBe(2);
    expect(m.rngNonce).toBe(0);
    expect(m.identities).toEqual([]);
    expect(m.ledger).toEqual([]);
    expect(m.currencies).toEqual({ gold: 1234, diamonds: 56 });
    expect(m.progress).toEqual({ clearedStages: { a: 3, b: 1 }, chapterUnlocked: 3 });
    expect(m.heroes).toHaveLength(4);
    expect(m.quests.counters['item:hero_xp']).toBe(1000);
    expect(m.purchases).toEqual([{ id: 'diamonds_80#x', at: 9 }]);
    expect(m.accountId).toBe('acc_test');
  });
});
