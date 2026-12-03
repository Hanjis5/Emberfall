import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { DAY_MS, ENERGY_REFILLS_KEY, ENERGY_REGEN_MS, FREE_REFILL_ENERGY, accountLevel, addEnergy, energyCap, energyCapForLevel, fullRefillPrice, getCounter, msToFreeRefill, newSave, regenEnergy, spendEnergy, startStage } from '../src/engine/rewards';
import { buildBundledPack } from '../src/services/content';
import { EconomyError, createLocalEconomy, replayTxn } from '../src/services/economy';
import { findItem, shopCatalog } from '../src/services/catalog';

const content = buildBundledPack();
const T0 = 20_000 * DAY_MS + 5 * 3600_000; // 05:00 UTC
const fresh = (over: Record<string, unknown> = {}) => ({ ...newSave('acc_e', 'E', T0, content.heroes.slice(0, 4).map((h) => h.id)), ...over });
const eco = (t = T0) => createLocalEconomy({ clock: new FakeClock(t), content });
const stage = content.chapters[0]!.stages[0]!;

describe('energy cap and regen', () => {
  it('starts at 100 and grows by one per account level', () => {
    expect(energyCap(fresh())).toBe(100);
    expect(energyCapForLevel(11)).toBe(110);
    expect(energyCapForLevel(500)).toBe(160);
  });
  it('regens 1 per 3 minutes up to the cap and never decays overflow', () => {
    expect(regenEnergy({ value: 0, updatedAt: 0 }, 5 * ENERGY_REGEN_MS, 100).value).toBe(5);
    expect(regenEnergy({ value: 180, updatedAt: 0 }, 99 * ENERGY_REGEN_MS, 100).value).toBe(180);
    expect(spendEnergy({ value: 180, updatedAt: 0 }, 10, 777, 100)).toEqual({ ok: true, energy: { value: 170, updatedAt: 777 } });
  });
  it('overflow comes from rewards and refills and keeps the clock stopped', () => {
    const s = addEnergy(fresh(), 80, T0);
    expect(s.energy.value).toBe(180);
    expect(regenEnergy(s.energy, T0 + 10 * ENERGY_REGEN_MS, 100).value).toBe(180);
  });
  it('account level rises with lifetime energy spent and pays energy', () => {
    const s = fresh({ energy: { value: 100, updatedAt: T0 } });
    s.quests.counters.energy_spent = 29;
    const r = startStage(s, { ...stage, energy: 6 }, T0);
    expect(r.ok && r.levelUp).toEqual({ from: 1, to: 2 });
    expect(r.ok && r.save.energy.value).toBe(100 - 6 + 20);
    expect(accountLevel(r.ok ? r.save : s).level).toBe(2);
  });
});

describe('gem refills', () => {
  it('price ladder 50, 75, 100, 150 and resets with the daily reset', () => {
    expect([0, 1, 2, 3].map(fullRefillPrice)).toEqual([50, 75, 100, 150]);
    let s = { ...fresh({ energy: { value: 0, updatedAt: T0 } }), currencies: { gold: 0, diamonds: 1000 } };
    const prices: number[] = [];
    for (let i = 0; i < 4; i++) { const t = eco().buyEnergy(s, 'full'); prices.push(-t.txn.deltas.diamonds); s = t.save; }
    expect(prices).toEqual([50, 75, 100, 150]);
    expect(s.energy.value).toBe(400);
    expect(getCounter(s, ENERGY_REFILLS_KEY)).toBe(4);
    const next = eco(T0 + DAY_MS).buyEnergy(s, 'full');
    expect(-next.txn.deltas.diamonds).toBe(50);
  });
  it('small refill is +30 for 20 flat and leaves the ladder alone', () => {
    const s = { ...fresh(), currencies: { gold: 0, diamonds: 100 } };
    const t = eco().buyEnergy(s, 'small');
    expect(t.txn.deltas.diamonds).toBe(-20); expect(t.save.energy.value).toBe(130);
    expect(getCounter(t.save, ENERGY_REFILLS_KEY)).toBe(0);
  });
  it('refuses without enough diamonds, keeps the save and nonce', () => {
    const s = { ...fresh(), currencies: { gold: 0, diamonds: 49 } };
    expect(() => eco().buyEnergy(s, 'full')).toThrow(EconomyError);
    expect(s.rngNonce).toBe(0);
  });
  it('is replayable by the server', () => {
    const s = { ...fresh({ energy: { value: 3, updatedAt: T0 } }), currencies: { gold: 0, diamonds: 500 } };
    const t = eco().buyEnergy(s, 'full');
    expect(replayTxn(s, t.txn, content)).toBe(true);
  });
});

describe('free refills', () => {
  it('two windows a day at noon and 18:00 local, one claim each', () => {
    const s = fresh({ energy: { value: 10, updatedAt: T0 } });
    expect(msToFreeRefill(s, T0)).toBe(7 * 3600_000); // 05:00 -> noon
    const noon = T0 + 7 * 3600_000;
    const a = eco(noon).claimFreeEnergy(s, 0);
    expect(a.save.energy.value).toBe(100 + FREE_REFILL_ENERGY); // 7h of regen fills to the cap first
    expect(() => eco(noon + 60_000).claimFreeEnergy(a.save, 0)).toThrow(EconomyError);
    expect(msToFreeRefill(a.save, noon + 60_000)).toBe(5 * 3600_000 + 59 * 60_000);
    const evening = eco(noon + 6 * 3600_000).claimFreeEnergy(a.save, 0);
    expect(evening.save.energy.value).toBeGreaterThan(a.save.energy.value);
    expect(msToFreeRefill(evening.save, noon + 6 * 3600_000)).toBe(18 * 3600_000);
  });
  it('a missed window does not stack', () => {
    const s = fresh();
    const a = eco(T0 + 14 * 3600_000).claimFreeEnergy(s, 0); // 19:00, both windows passed
    expect(() => eco(T0 + 14 * 3600_000 + 1000).claimFreeEnergy(a.save, 0)).toThrow(EconomyError);
  });
  it('respects the player timezone', () => {
    const s = fresh();
    expect(msToFreeRefill(s, T0, 7 * 60)).toBe(0); // 12:00 local at UTC+7
  });
});

describe('energy shop items', () => {
  it('starter pack is $4.99 with energy and a rare hero, no diamond pack above $49.99', () => {
    const sp = findItem('starter_bundle')!;
    expect(sp.priceUsd).toBe(4.99); expect(sp.grants.energy).toBeGreaterThan(0); expect(sp.grants.heroDefId).toBeTruthy();
    expect(content.heroes.find((h) => h.id === sp.grants.heroDefId)?.rarity).toBe('rare');
    expect(Math.max(...shopCatalog.filter((i) => i.kind === 'diamond_pack').map((i) => i.priceUsd ?? 0))).toBe(49.99);
    expect(Math.min(...shopCatalog.filter((i) => i.kind === 'diamond_pack').map((i) => i.priceUsd ?? 99))).toBe(0.99);
  });
  it('energy pass grants energy now and energy + gems daily', () => {
    const e = eco();
    const receipt = { sku: 'energy_pass', receiptId: 'energy_pass#t1', provider: 'local_mock' as const, verifiedBy: 'local_placeholder' as const, at: T0 };
    const bought = e.grantPurchase(fresh(), 'energy_pass', receipt);
    expect(bought.save.energy.value).toBe(200);
    const d = eco(T0 + 1000).claimPassDaily(bought.save, 'energy_pass_daily');
    expect(d.save.energy.value).toBe(260); expect(d.txn.deltas.diamonds).toBe(50);
    expect(() => eco(T0 + 2000).claimPassDaily(d.save, 'energy_pass_daily')).toThrow();
    expect(() => eco().claimPassDaily(fresh(), 'energy_pass_daily')).toThrow();
  });
  it('starter pack grants the hero (or shards when owned)', () => {
    const e = eco();
    const heroId = findItem('starter_bundle')!.grants.heroDefId!;
    const r = e.grantPurchase(fresh(), 'starter_bundle', { sku: 'starter_bundle', receiptId: 'starter_bundle#t1', provider: 'local_mock', verifiedBy: 'local_placeholder', at: T0 });
    expect(r.save.heroes.some((h) => h.defId === heroId)).toBe(true);
    expect(r.save.energy.value).toBe(220);
  });
});
