/**
 * LocalEconomyService: the ONLY code allowed to mutate currencies, scroll/shard counters or apply rewards.
 * Every mutation is a transaction: deterministic seed = txnSeed(economyId ?? accountId, kind, save.rngNonce), result summary,
 * appended to the capped `save.ledger` ring. A server can replay any txn from (save_before, txn.input, txn.seed)
 * with the same pure engine functions and compare `result`/`deltas` (see replayTxn).
 * Failures throw EconomyError / StoreError and leave the save (and nonce) untouched.
 */
import type { GearSlot, PlayerSave, Reward, Stage, Quest } from '../core/types';
import type { BattleClaim, BossProof, EconomyService, EconomyTxn, PromoGrant, TxnKind, TxnResult, VerifiedReceipt } from '../core/economy';
import type { ContentPack } from '../core/content';
import { CONFIG } from '../core/config';
import { FakeClock, type Clock } from '../core/clock';
import { mulberry32, txnSeed, type Rng } from '../core/rng';
import { ITEM, addCounter, addMetric, equip, unequip, dailyReset, getCounter, addEnergy, buyEnergyRefill, claimFreeEnergy, ascendHero, applyReward, claimQuest, completeStage, enhanceGear, levelUpHero, performSummon, salvageGear, startStage, starUpHero } from '../engine/rewards';
import { BOSS_ATTEMPTS_KEY, BOSS_DAMAGE_CAP, BOSS_SETTLED_KEY, BOSS_STAT_REF, BOSS_TIERS, bossOfDay, findAnyStage, runBossTrial, settleBossTrial, startBossTrial } from '../engine/modes';
import { buildSquadMembers } from '../engine/squad';
import { skipFtue } from '../engine/ftue';
import { cinderBuy, featuredSummon, claimCalendar, claimLantern, collectWheelTokens, merchantBuy, spinWheel, weekendBonus, weekendCinders, type EventInstance } from '../engine/events';
import { claimBossRushMilestone } from '../engine/bossRush';
import type { BattleResult } from '../engine/types';
import { addMail, claimAllMail, claimMail, getMail } from '../engine/mail';
import { StoreError, cooldownRemaining, findItem, owns, passActive, type FullGrants, type Receipt, type ShopItem } from './catalog';

export const LEDGER_CAP = 50;
export const MAX_SWEEP = 20;

export class EconomyError extends Error {
  constructor(public readonly code: string, message?: string) { super(message ?? code); this.name = 'EconomyError'; }
}

export interface EconomyDeps {
  clock: Clock;
  content: ContentPack;
  /** Test hook: override how a txn's Rng is made. Default mulberry32(seed). Replay MUST use the default. */
  getRng?: (seed: number, kind: TxnKind) => Rng;
}

type Work = { save: PlayerSave; result: unknown };
const stable = (v: unknown) => JSON.stringify(v ?? null);

export class LocalEconomyService implements EconomyService {
  /** Last shop receipt produced by a shop txn (legacy applyPurchase wrapper reads it). */
  lastReceipt: Receipt | null = null;
  constructor(private readonly deps: EconomyDeps) {}

  // ---- core -------------------------------------------------------------------
  private rngFor(seed: number, kind: TxnKind): Rng { return (this.deps.getRng ?? ((s) => mulberry32(s)))(seed, kind); }
  private heroRarity = (id: string) => this.deps.content.heroes.find((h) => h.id === id)?.rarity;

  private commit(save: PlayerSave, kind: TxnKind, input: unknown, work: (s: PlayerSave, rng: Rng, now: number) => Work): TxnResult {
    const now = this.deps.clock.now();
    const nonce = save.rngNonce, seed = txnSeed(save.economyId ?? save.accountId, kind, nonce);
    const r = work(save, this.rngFor(seed, kind), now);
    const txn: EconomyTxn = {
      id: `${save.accountId}:${nonce}`, kind, at: now, nonce, seed, input,
      deltas: { gold: r.save.currencies.gold - save.currencies.gold, diamonds: r.save.currencies.diamonds - save.currencies.diamonds },
      result: JSON.parse(stable(r.result)),
    };
    const ledger = [...save.ledger, txn].slice(-LEDGER_CAP);
    return { save: { ...r.save, rngNonce: nonce + 1, ledger }, txn };
  }
  private noop(save: PlayerSave, kind: TxnKind, result: unknown): TxnResult {
    return { save, txn: { id: `${save.accountId}:noop`, kind, at: this.deps.clock.now(), nonce: save.rngNonce, seed: 0, input: null, deltas: { gold: 0, diamonds: 0 }, result } };
  }
  private stageOf = (id: string): Stage => {
    const st = findAnyStage(id, this.deps.content.chapters, this.deps.content.enemies);
    if (!st) throw new EconomyError('unknown_stage', id);
    return st;
  };

  // ---- stages -----------------------------------------------------------------
  startStage(save: PlayerSave, stage: Stage): TxnResult {
    return this.commit(save, 'energy', { stageId: stage.id }, (s, _r, now) => {
      const r = startStage(s, stage, now);
      if (!r.ok) throw new EconomyError(r.reason);
      return { save: r.save, result: { energy: r.save.energy, levelUp: r.levelUp ?? null } };
    });
  }

  buyEnergy(save: PlayerSave, pack: 'full' | 'small'): TxnResult {
    return this.commit(save, 'energy_refill', { pack }, (s, _r, now) => {
      const r = buyEnergyRefill(s, pack, now);
      if (!r.ok) throw new EconomyError(r.reason, 'Not enough gems.');
      return { save: r.save, result: { pack, price: r.price, gained: r.gained } };
    });
  }

  claimFreeEnergy(save: PlayerSave, tzOffsetMin: number): TxnResult {
    return this.commit(save, 'energy_free', { tzOffsetMin }, (s, _r, now) => {
      const r = claimFreeEnergy(s, now, tzOffsetMin);
      if (!r.ok) throw new EconomyError(r.reason, 'The next free refill is not ready yet.');
      return { save: r.save, result: { gained: r.gained } };
    });
  }

  completeStage(save: PlayerSave, stage: Stage, claim: BattleClaim, weekend?: EventInstance): TxnResult {
    if (!claim.won) return this.noop(save, 'stage_clear', { won: false });
    const stars = Math.min(3, Math.max(1, Math.floor(claim.stars)));
    const input = { stageId: stage.id, claim: { ...claim, stars }, ...(weekend ? { weekend } : {}) };
    return this.commit(save, 'stage_clear', input, (s, rng, now) => {
      if (stage.chapter > s.progress.chapterUnlocked) throw new EconomyError('chapter_locked');
      const ch = this.deps.content.chapters.find((c) => c.id === stage.chapter);
      const bosses = stage.waves.flat().filter((id) => this.deps.content.enemies.find((e) => e.id === id)?.boss).length;
      const result: BattleResult = { victory: true, turns: claim.turns, wavesCleared: stage.waves.length, totalWaves: stage.waves.length,
        survivors: [], deaths: 3 - stars, bossesDefeated: bosses };
      const r = completeStage(s, stage, result, rng, { now, chapter: ch, heroRarity: this.heroRarity });
      // Weekend double drops: story stages pay their gold and Gear Dust a second time. Nothing else is ever doubled.
      const bonus = weekend ? weekendBonus(stage, r.grants, weekend, now) : [];
      if (weekend && !bonus.length && weekend.type === 'weekend_double' && !weekend.live) throw new EconomyError('event_rewards_off');
      const b = bonus.length ? applyReward(r.save, { items: bonus }, rng, { now, heroRarity: this.heroRarity }) : null;
      const c = weekend ? weekendCinders(b ? b.save : r.save, stage, weekend, now) : { save: b ? b.save : r.save, cinders: 0 };   // event currency, EVENT_SHOP_REWARDS only
      return { save: c.save, result: { grants: r.grants, stars: r.stars, firstClear: r.firstClear, levelUps: r.levelUps, ...(bonus.length ? { bonus } : {}), ...(c.cinders ? { cinders: c.cinders } : {}) } };
    });
  }

  sweepStage(save: PlayerSave, stage: Stage, times: number): TxnResult {
    const n = Math.floor(times);
    if (!(n >= 1 && n <= MAX_SWEEP)) throw new EconomyError('bad_sweep_count');
    return this.commit(save, 'sweep', { stageId: stage.id, times: n }, (s0, rng, now) => {
      if ((s0.progress.clearedStages[stage.id] ?? 0) < 3) throw new EconomyError('sweep_needs_three_stars');
      const paid = startStage(s0, { ...stage, energy: stage.energy * n }, now);
      if (!paid.ok) throw new EconomyError(paid.reason);
      let s = paid.save;
      const grants: unknown[] = [];
      for (let i = 0; i < n; i++) {
        const r = completeStage(s, stage, { victory: true, turns: 0, wavesCleared: stage.waves.length, totalWaves: stage.waves.length, survivors: [], deaths: 0, bossesDefeated: 0 }, rng,
          { now, chapter: this.deps.content.chapters.find((c) => c.id === stage.chapter), heroRarity: this.heroRarity });
        s = r.save; grants.push(...r.grants);
      }
      return { save: s, result: { grants, times: n } };
    });
  }

  // ---- gear + trials -------------------------------------------------------------
  enhanceGear(save: PlayerSave, gearUid: string): TxnResult {
    return this.commit(save, 'gear_enhance', { gearUid }, (s) => {
      const r = enhanceGear(s, gearUid);
      if (!r.ok) throw new EconomyError(r.reason);
      return { save: r.save, result: { gearUid, level: r.save.gear.find((g) => g.uid === gearUid)?.level } };
    });
  }
  salvageGear(save: PlayerSave, gearUid: string): TxnResult {
    return this.commit(save, 'gear_salvage', { gearUid }, (s) => {
      const r = salvageGear(s, gearUid);
      if (!r.ok) throw new EconomyError(r.reason);
      return { save: r.save, result: { gearUid, dust: r.dust } };
    });
  }
  bossTrial(save: PlayerSave): TxnResult {
    return this.commit(save, 'boss_trial', {}, (s0, rng, now) => {
      const st = startBossTrial(s0, now);
      if (!st.ok) throw new EconomyError(st.reason);
      const { content } = this.deps;
      const members = buildSquadMembers(st.save, (id) => content.heroes.find((h) => h.id === id), content.bonds);
      if (!members.length) throw new EconomyError('empty_squad');
      const bossId = bossOfDay(now);
      const boss = content.enemies.find((e) => e.id === bossId), ref = content.enemies.find((e) => e.id === BOSS_STAT_REF);
      if (!boss || !ref) throw new EconomyError('unknown_boss', bossId);
      const damage = runBossTrial(members, boss, ref, rng);
      const r = settleBossTrial(st.save, damage, rng, { now, heroRarity: this.heroRarity });
      return { save: r.save, result: { bossId, damage, tier: r.tier, tierName: r.tier ? BOSS_TIERS[r.tier - 1]!.name : null, paidTiers: r.paidTiers, grants: r.grants } };
    });
  }

  bossStart(save: PlayerSave): TxnResult {
    return this.commit(save, 'boss_start', {}, (s0, _rng, now) => {
      const st = startBossTrial(s0, now);
      if (!st.ok) throw new EconomyError(st.reason);
      return { save: st.save, result: { bossId: bossOfDay(now) } };
    });
  }
  bossSettle(save: PlayerSave, damage: number, proof?: BossProof): TxnResult {
    const dmg = Math.max(0, Math.min(BOSS_DAMAGE_CAP, Math.floor(Number.isFinite(damage) ? damage : 0)));
    return this.commit(save, 'boss_settle', { damage: dmg, ...(proof ? { proof } : {}) }, (s0, rng, now) => {
      const s = dailyReset(s0, now);
      if (getCounter(s, BOSS_ATTEMPTS_KEY) <= getCounter(s, BOSS_SETTLED_KEY)) throw new EconomyError('no_open_attempt');
      const r = settleBossTrial(s, dmg, rng, { now, heroRarity: this.heroRarity });
      return { save: r.save, result: { bossId: bossOfDay(now), damage: dmg, tier: r.tier, tierName: r.tier ? BOSS_TIERS[r.tier - 1]!.name : null, paidTiers: r.paidTiers, grants: r.grants } };
    });
  }

  // ---- quests / summon / hero spend ---------------------------------------------
  claimQuest(save: PlayerSave, quest: Quest): TxnResult {
    return this.commit(save, 'quest_claim', { questId: quest.id }, (s, rng, now) => {
      const r = claimQuest(s, quest, rng, { now, heroRarity: this.heroRarity });
      if (!r.ok) throw new EconomyError(r.reason ?? 'claim_failed');
      return { save: r.save, result: { grants: r.grants } };
    });
  }

  summon(save: PlayerSave, tier: 'standard' | 'premium', count: 1 | 10, payWith: 'scroll' | 'currency'): TxnResult {
    return this.commit(save, 'summon', { tier, count, payWith }, (s, rng, now) => {
      const key = tier === 'premium' ? ITEM.scrollPremium : ITEM.scrollStandard;
      const owned = s.quests.counters[key] ?? 0;
      if (payWith === 'scroll' && owned < count) throw new EconomyError('not_enough_scrolls');
      // 'currency' pays with gold/diamonds only: hide scrolls from the engine, then restore them.
      let hidden = payWith === 'currency' ? addCounter(s, key, -owned) : s;
      // Tutorial: the very first summon is guaranteed Rare or better.
      const ft = s.flags.ftue;
      const freeRare = !!ft && !ft.rareGiven && tier === 'premium' && (ft.skipped === true || (ft.step !== 'done' && s.summon.totalSummons === 0));
      if (freeRare) hidden = { ...hidden, summon: { ...hidden.summon, pityRare: 999 } };
      const r = performSummon(hidden, tier, count, this.deps.content.heroes, rng, now);
      if (!r.ok) throw new EconomyError(r.reason);
      let out = payWith === 'currency' ? addCounter(r.save, key, owned) : r.save;
      if (freeRare) out = { ...out, flags: { ...out.flags, ftue: { ...out.flags.ftue!, rareGiven: true } } };
      const before = new Set(s.heroes.map((h) => h.uid));
      return { save: out, result: {
        pulls: r.results.map((x) => ({ defId: x.def.id, rarity: x.rarity, isNew: x.isNew, shards: x.shards, pity: x.pity })),
        newHeroUids: out.heroes.filter((h) => !before.has(h.uid)).map((h) => h.uid), pity: out.summon } };
    });
  }

  // ---- inbox / promo --------------------------------------------------------------
  claimMail(save: PlayerSave, mailId: string): TxnResult {
    return this.commit(save, 'mail_claim', { mailId }, (s, rng, now) => {
      const r = claimMail(s, mailId, rng, now, { heroRarity: this.heroRarity });
      if (!r.ok) throw new EconomyError(r.reason);
      return { save: r.save, result: { mailId, grants: r.grants } };
    });
  }
  claimAllMail(save: PlayerSave): TxnResult {
    return this.commit(save, 'mail_claim', { all: true }, (s, rng, now) => {
      const r = claimAllMail(s, rng, now, { heroRarity: this.heroRarity });
      if (!r.claimed.length) throw new EconomyError('nothing_to_claim', 'There is nothing to claim.');
      return { save: r.save, result: { claimed: r.claimed, grants: r.grants } };
    });
  }
  redeemPromo(save: PlayerSave, promo: PromoGrant): TxnResult {
    return this.commit(save, 'promo_redeem', { promo }, (s, _r, now) => {
      const mail = getMail(s);
      if (mail.promoUsed.includes(promo.id)) throw new EconomyError('promo_used', 'You have already used this code.');
      const days = promo.mailExpiresInDays ?? 30;
      const withMsg = addMail(s, { id: `promo_${promo.id}`, title: promo.title, body: promo.body, reward: promo.reward, sentAt: now, expiresAt: now + days * 86_400_000, source: 'promo' });
      const m2 = getMail(withMsg);
      return { save: { ...withMsg, mail: { ...m2, promoUsed: [...m2.promoUsed, promo.id] } }, result: { promoId: promo.id, mailId: `promo_${promo.id}` } };
    });
  }

  spendOnHero(save: PlayerSave, a: { kind: 'level_up' | 'star_up' | 'ascend'; heroUid: string; levels?: number }): TxnResult {
    const input = { kind: a.kind, heroUid: a.heroUid, levels: a.levels };
    return this.commit(save, a.kind, input, (s) => {
      const times = a.kind === 'level_up' ? Math.min(100, Math.max(1, Math.floor(a.levels ?? 1))) : 1;
      let cur = s, done = 0, why = '';
      for (let i = 0; i < times; i++) {
        const r = a.kind === 'level_up' ? levelUpHero(cur, a.heroUid) : a.kind === 'star_up' ? starUpHero(cur, a.heroUid) : ascendHero(cur, a.heroUid);
        if (!r.ok) { why = r.reason; break; }
        cur = r.save; done++;
      }
      if (!done) throw new EconomyError(why || 'failed');
      return { save: cur, result: { applied: done, hero: cur.heroes.find((h) => h.uid === a.heroUid) } };
    });
  }

  // ---- gear equipping + shop visits (transactions so the server's replayed state matches) ----
  equipGear(save: PlayerSave, heroUid: string, gearUid: string): TxnResult {
    return this.commit(save, 'equip', { op: 'equip', heroUid, gearUid }, (s) => {
      const r = equip(s, heroUid, gearUid);
      if (!r.ok) throw new EconomyError(r.reason);
      return { save: r.save, result: { heroUid, gearUid } };
    });
  }
  unequipGear(save: PlayerSave, heroUid: string, slot: GearSlot): TxnResult {
    return this.commit(save, 'equip', { op: 'unequip', heroUid, slot }, (s) => {
      const r = unequip(s, heroUid, slot);
      if (!r.ok) throw new EconomyError(r.reason);
      return { save: r.save, result: { heroUid, slot } };
    });
  }
  // ---- live events --------------------------------------------------------------
  private event<R extends { ok: boolean; save: PlayerSave }>(save: PlayerSave, kind: TxnKind, input: Record<string, unknown>, run: (s: PlayerSave, rng: Rng, now: number) => R, result: (r: Extract<R, { ok: true }>) => unknown): TxnResult {
    return this.commit(save, kind, input, (s, rng, now) => {
      const r = run(s, rng, now);
      if (!r.ok) throw new EconomyError((r as unknown as { reason: string }).reason);
      return { save: r.save, result: result(r as Extract<R, { ok: true }>) };
    });
  }
  claimCalendar(save: PlayerSave, event: EventInstance): TxnResult {
    return this.event(save, 'calendar_claim', { event }, (s, rng, now) => claimCalendar(s, event, now, rng, { heroRarity: this.heroRarity }), (r) => ({ day: r.day, tokens: r.tokens, grants: r.grants, ...(r.cinders ? { cinders: r.cinders } : {}) }));
  }
  collectWheelTokens(save: PlayerSave, event: EventInstance): TxnResult {
    const daily = this.deps.content.quests.filter((q) => q.kind === 'daily').map((q) => q.id);
    return this.event(save, 'wheel_collect', { event }, (s, _r, now) => collectWheelTokens(s, event, now, daily), (r) => ({ gained: r.gained }));
  }
  spinWheel(save: PlayerSave, event: EventInstance): TxnResult {
    return this.event(save, 'wheel_spin', { event }, (s, rng, now) => spinWheel(s, event, now, rng, { heroRarity: this.heroRarity }), (r) => ({ slice: r.slice.id, grants: r.grants, ...(r.cinders ? { cinders: r.cinders } : {}) }));
  }
  merchantBuy(save: PlayerSave, event: EventInstance, slot: number): TxnResult {
    return this.event(save, 'merchant_buy', { event, slot }, (s, rng, now) => merchantBuy(s, event, slot, now, rng, { heroRarity: this.heroRarity }), (r) => ({ item: r.item.id, grants: r.grants }));
  }
  claimLantern(save: PlayerSave, event: EventInstance): TxnResult {
    return this.event(save, 'lantern_claim', { event }, (s, rng, now) => claimLantern(s, event, now, rng, { heroRarity: this.heroRarity }), (r) => ({ charges: r.charges, grants: r.grants, ...(r.cinders ? { cinders: r.cinders } : {}) }));
  }
  /** Cinder Shop: paid with Cinders only. `item` is the id of an item in this rotation's stock. */
  cinderBuy(save: PlayerSave, event: EventInstance, item: string): TxnResult {
    return this.event(save, 'cinder_buy', { event, item }, (s, rng, now) => cinderBuy(s, event, item, now, rng, { heroRarity: this.heroRarity }), (r) => ({ item: r.item.id, price: r.item.price, grants: r.grants }));
  }
  /**
   * Featured Ultra banner: the premium banner's odds and cost, its own pity, and the 50/50 + guarantee rule (engine/events.ts featuredSummon).
   * `hero` must be the window's featured hero. `payWith` works like summon(): 'scroll' needs enough Premium Scrolls, 'currency' pays gems only.
   */
  featuredSummon(save: PlayerSave, event: EventInstance, hero: string, count: 1 | 10, payWith: 'scroll' | 'currency'): TxnResult {
    return this.commit(save, 'featured_summon', { event, count, payWith, hero }, (s, rng, now) => {
      if (payWith !== 'scroll' && payWith !== 'currency') throw new EconomyError('invalid_input');
      const owned = s.quests.counters[ITEM.scrollPremium] ?? 0;
      if (payWith === 'scroll' && owned < count) throw new EconomyError('not_enough_scrolls');
      const hidden = payWith === 'currency' ? addCounter(s, ITEM.scrollPremium, -owned) : s;
      const r = featuredSummon(hidden, event, hero, count, this.deps.content.heroes, now, rng);
      if (!r.ok) throw new EconomyError(r.reason);
      const out = payWith === 'currency' ? addCounter(r.save, ITEM.scrollPremium, owned) : r.save;
      const before = new Set(s.heroes.map((h) => h.uid));
      return { save: out, result: {
        pulls: r.results.map((x) => ({ defId: x.def.id, rarity: x.rarity, isNew: x.isNew, shards: x.shards, pity: x.pity })),
        featured: r.outcomes, newHeroUids: out.heroes.filter((h) => !before.has(h.uid)).map((h) => h.uid), pity: r.pity } };
    });
  }
  /** Boss Rush milestone: once per window. `stages` must be one of BOSS_RUSH_MILESTONES; the server checks its own replayed runs reached it. */
  claimBossRushMilestone(save: PlayerSave, event: EventInstance, stages: number): TxnResult {
    return this.event(save, 'bossrush_claim', { event, stages }, (s, rng, now) => claimBossRushMilestone(s, event, stages, now, rng, { heroRarity: this.heroRarity }), (r) => ({ stages: r.stages, grants: r.grants, ...(r.cinders ? { cinders: r.cinders } : {}) }));
  }
  skipTutorial(save: PlayerSave): TxnResult {
    return this.commit(save, 'ftue_skip', {}, (s) => {
      const out = skipFtue(s);
      if (out === s) throw new EconomyError('nothing_to_skip');
      return { save: out, result: {} };
    });
  }
  visitShop(save: PlayerSave): TxnResult {
    return this.commit(save, 'shop_visit', {}, (s) => ({ save: addMetric(s, 'shop_visits', 1), result: {} }));
  }

  // ---- shop ---------------------------------------------------------------------
  /** Shared eligibility + grant logic for every catalog item. Throws StoreError. */
  private shop(save: PlayerSave, item: ShopItem, receiptId: string, kind: TxnKind, input: unknown): TxnResult {
    if (save.purchases.some((p) => p.id === receiptId)) {
      this.lastReceipt = { id: receiptId, sku: item.sku, at: this.deps.clock.now(), grants: { gold: 0, diamonds: 0, scrollStandard: 0, scrollPremium: 0, energy: 0 }, duplicate: true, costDiamonds: 0 };
      return this.noop(save, kind, { duplicate: true, receiptId });
    }
    return this.commit(save, kind, input, (s, rng, now) => {
      const sku = item.sku;
      if (item.oneTime && owns(s, sku)) throw new StoreError('already_owned', `${item.name} can only be bought once.`);
      const wait = cooldownRemaining(s, sku, now);
      if (wait > 0) throw new StoreError('cooldown', `${item.name} is on cooldown.`, wait);
      if (item.kind === 'pass_daily' && !passActive(s, item.passSku ?? 'ember_pass', now)) throw new StoreError('pass_inactive', 'That pass is not active.');
      const cost = item.costDiamonds ?? 0;
      if (s.currencies.diamonds < cost) throw new StoreError('insufficient', 'Not enough gems.');
      const g: FullGrants = { gold: 0, diamonds: 0, scrollStandard: 0, scrollPremium: 0, energy: 0, ...item.grants };
      g.diamonds += item.bonusDiamonds ?? 0;
      if (item.firstPurchaseDouble && !owns(s, sku)) g.diamonds += item.grants.diamonds ?? 0;
      let out: PlayerSave = { ...s,
        currencies: { gold: s.currencies.gold + g.gold, diamonds: s.currencies.diamonds - cost + g.diamonds },
        purchases: [...s.purchases, { id: receiptId, at: now }] };
      if (g.scrollStandard) out = addCounter(out, ITEM.scrollStandard, g.scrollStandard);
      if (g.scrollPremium) out = addCounter(out, ITEM.scrollPremium, g.scrollPremium);
      if (g.energy) out = addEnergy(out, g.energy, now);
      if (g.heroDefId) out = applyReward(out, { items: [{ kind: 'hero', defId: g.heroDefId }] }, rng, { now, heroRarity: this.heroRarity }).save;
      this.lastReceipt = { id: receiptId, sku, at: now, grants: g, duplicate: false, costDiamonds: cost };
      return { save: out, result: { sku, receiptId, grants: g, costDiamonds: cost } };
    });
  }
  private item(sku: string, kinds: ShopItem['kind'][]): ShopItem {
    const it = findItem(sku);
    if (!it) throw new StoreError('unknown_sku', `Unknown SKU ${sku}`);
    if (!kinds.includes(it.kind)) throw new StoreError('unknown_sku', `${sku} is not a ${kinds.join('/')} item`);
    return it;
  }

  convertDiamondsToGold(save: PlayerSave, packId: string): TxnResult {
    const it = this.item(packId, ['convert']);
    return this.shop(save, it, `${packId}#${this.deps.clock.now()}-${save.rngNonce}`, 'shop_convert', { packId });
  }
  claimDailyChest(save: PlayerSave): TxnResult {
    return this.shop(save, this.item('daily_chest', ['daily_chest']), `daily_chest#${this.deps.clock.now()}`, 'daily_chest', { sku: 'daily_chest' });
  }
  claimPassDaily(save: PlayerSave, sku = 'ember_pass_daily'): TxnResult {
    return this.shop(save, this.item(sku, ['pass_daily']), `${sku}#${this.deps.clock.now()}`, 'daily_chest', { sku });
  }
  grantPurchase(save: PlayerSave, sku: string, receipt: VerifiedReceipt): TxnResult {
    const it = this.item(sku, ['diamond_pack', 'gold_pack', 'pass', 'bundle']);
    if (receipt.sku !== sku) throw new EconomyError('receipt_sku_mismatch');
    const trusted = receipt.verifiedBy === 'server' || (receipt.verifiedBy === 'local_placeholder' && !CONFIG.onlineEnabled);
    if (!trusted) throw new EconomyError('unverified_receipt', 'Placeholder receipts are not accepted when online.');
    const id = receipt.receiptId.startsWith(sku + '#') ? receipt.receiptId : `${sku}#${receipt.receiptId}`;
    return this.shop(save, it, id, 'purchase', { sku, receipt });
  }

  // ---- admin (callers must requireAdmin; the server enforces the role when online) ----
  adminGrant(save: PlayerSave, reward: Reward, reason: string): TxnResult {
    return this.commit(save, 'admin', { op: 'grant', reason, reward }, (s, rng, now) => {
      const r = applyReward(s, reward, rng, { now, heroRarity: this.heroRarity });
      return { save: r.save, result: { grants: r.grants } };
    });
  }
  /** ADMIN ONLY. Absolute currency set (clamped >= 0). */
  adminSetCurrencies(save: PlayerSave, v: { gold?: number; diamonds?: number }, reason: string): TxnResult {
    return this.commit(save, 'admin', { op: 'setCurrencies', reason, v }, (s) => {
      const c = (x: number | undefined, cur: number) => (x === undefined ? cur : Math.max(0, Math.trunc(x)));
      return { save: { ...s, currencies: { gold: c(v.gold, s.currencies.gold), diamonds: c(v.diamonds, s.currencies.diamonds) } }, result: { set: v } };
    });
  }
  /** ADMIN ONLY. Arbitrary logged edit; txn is flagged non-replayable so a server rejects it unless issued by an admin. */
  adminPatch(save: PlayerSave, reason: string, fn: (s: PlayerSave) => PlayerSave): TxnResult {
    return this.commit(save, 'admin', { op: 'patch', reason, replayable: false }, (s) => ({ save: { ...fn(s), rngNonce: s.rngNonce, ledger: s.ledger }, result: { reason } }));
  }
}

export interface LocalEconomyDeps extends EconomyDeps {}
export function createLocalEconomy(deps: LocalEconomyDeps): LocalEconomyService { return new LocalEconomyService(deps); }

// ---- replay ---------------------------------------------------------------------
export interface ReplayReport { match: boolean; reason?: string; actual?: EconomyTxn; save?: PlayerSave }

function dispatch(e: LocalEconomyService, content: ContentPack, before: PlayerSave, txn: EconomyTxn): TxnResult {
  const inp = txn.input as Record<string, any>;
  const stage = (id: string) => { const s = findAnyStage(id, content.chapters, content.enemies); if (!s) throw new EconomyError('unknown_stage'); return s; };
  switch (txn.kind) {
    case 'stage_clear': return e.completeStage(before, stage(inp.stageId), inp.claim, inp.weekend);
    case 'calendar_claim': return e.claimCalendar(before, inp.event);
    case 'wheel_collect': return e.collectWheelTokens(before, inp.event);
    case 'wheel_spin': return e.spinWheel(before, inp.event);
    case 'merchant_buy': return e.merchantBuy(before, inp.event, inp.slot);
    case 'lantern_claim': return e.claimLantern(before, inp.event);
    case 'cinder_buy': return e.cinderBuy(before, inp.event, inp.item);
    case 'featured_summon': return e.featuredSummon(before, inp.event, inp.hero, inp.count, inp.payWith);
    case 'bossrush_claim': return e.claimBossRushMilestone(before, inp.event, inp.stages);
    case 'sweep': return e.sweepStage(before, stage(inp.stageId), inp.times);
    case 'energy': return e.startStage(before, stage(inp.stageId));
    case 'quest_claim': { const q = content.quests.find((x) => x.id === inp.questId); if (!q) throw new EconomyError('unknown_quest'); return e.claimQuest(before, q); }
    case 'summon': return e.summon(before, inp.tier, inp.count, inp.payWith);
    case 'level_up': case 'star_up': case 'ascend': return e.spendOnHero(before, { kind: txn.kind, heroUid: inp.heroUid, levels: inp.levels });
    case 'equip': return inp.op === 'unequip' ? e.unequipGear(before, inp.heroUid, inp.slot) : e.equipGear(before, inp.heroUid, inp.gearUid);
    case 'shop_visit': return e.visitShop(before);
    case 'ftue_skip': return e.skipTutorial(before);
    case 'gear_enhance': return e.enhanceGear(before, inp.gearUid);
    case 'gear_salvage': return e.salvageGear(before, inp.gearUid);
    case 'boss_trial': return e.bossTrial(before);
    case 'boss_start': return e.bossStart(before);
    case 'boss_settle': return e.bossSettle(before, inp.damage, inp.proof);
    case 'shop_convert': return e.convertDiamondsToGold(before, inp.packId);
    case 'daily_chest': return inp.sku === 'daily_chest' ? e.claimDailyChest(before) : e.claimPassDaily(before, inp.sku);
    case 'energy_refill': return e.buyEnergy(before, inp.pack);
    case 'energy_free': return e.claimFreeEnergy(before, inp.tzOffsetMin);
    case 'mail_claim': return inp.all ? e.claimAllMail(before) : e.claimMail(before, inp.mailId);
    case 'promo_redeem': return e.redeemPromo(before, inp.promo);
    case 'purchase': return e.grantPurchase(before, inp.sku, inp.receipt);
    case 'admin': if (inp.op === 'grant') return e.adminGrant(before, inp.reward, inp.reason); if (inp.op === 'setCurrencies') return e.adminSetCurrencies(before, inp.v, inp.reason);
      throw new EconomyError('not_replayable');
    default: throw new EconomyError('not_replayable', txn.kind);
  }
}

/** Re-executes `txn` against the pre-transaction save and reports whether seed, deltas and result all match. */
export function replayTxnDetailed(saveBefore: PlayerSave, txn: EconomyTxn, content: ContentPack): ReplayReport {
  if (saveBefore.rngNonce !== txn.nonce) return { match: false, reason: 'nonce_mismatch' };
  if (txn.seed !== txnSeed(saveBefore.economyId ?? saveBefore.accountId, txn.kind, txn.nonce)) return { match: false, reason: 'seed_mismatch' };
  try {
    const e = new LocalEconomyService({ clock: new FakeClock(txn.at), content });
    const r = dispatch(e, content, saveBefore, txn);
    const same = stable(r.txn.result) === stable(txn.result) && r.txn.deltas.gold === txn.deltas.gold && r.txn.deltas.diamonds === txn.deltas.diamonds;
    return { match: same, reason: same ? undefined : 'result_mismatch', actual: r.txn, save: r.save };
  } catch (err) { return { match: false, reason: err instanceof Error ? err.message : String(err) }; }
}
export const replayTxn = (saveBefore: PlayerSave, txn: EconomyTxn, content: ContentPack): boolean => replayTxnDetailed(saveBefore, txn, content).match;
