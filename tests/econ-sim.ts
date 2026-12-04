// Free-player economy simulator: drives the real engine functions (energy, stages, quests, summon, level-up, gear, bonds) with a fixed play pattern.
import { mulberry32 } from '../src/core/rng';
import type { GearItem, HeroDef, PlayerSave, Reward, RewardItem } from '../src/core/types';
import { allHeroes } from '../src/data/heroes';
import { bonds } from '../src/data/bonds';
import { quests } from '../src/data/quests';
import { chapters } from '../src/data/story/chapters';
import { enemies } from '../src/data/enemies';
import { allDungeonStages, bossStageOf, eliteStageFor, BOSS_STAT_REF, bossOfDay, dungeonUnlocked, runBossTrial, settleBossTrial, startBossTrial, trialsUnlocked, variantStage, variantUnlocked } from '../src/engine/modes';
import { accountLevel, applyReward, enhanceCost, enhanceGear, GEAR_LEVEL_CAP, salvageGear, claimFreeEnergy, claimQuest, completeStage, dailyReset, energyCap, equip, getCounter, heroGear, ITEM, levelUpHero, newSave, performSummon,
  regenEnergy, startOfUtcDay, startStage, syncQuests, addMetric, starUpHero, DAY_MS } from '../src/engine/rewards';
import { computeStats, heroPower, statsPower } from '../src/engine/stats';
import type { SquadMember, StatBonus } from '../src/engine/types';
import { SUMMON_COST } from '../src/engine/summon';
import { fight, stages, starterIds } from './engine-balance-sim';
import { lbMail } from '../src/engine/leaderboard';
import { FEATURED_ROTATION, FEATURED_WINDOW_DAYS, featuredSummon, FOREVER, LANTERN_MAX, LANTERN_PERIOD_MS, cinderBalance, cinderBought, cinderBuy, cinderStock, claimCalendar, claimLantern, collectWheelTokens, isStoryStage, spinWheel, weekendCinders, type EventInstance, type EventType } from '../src/engine/events';
import { ARENA_ATTACKS_PER_DAY, ARENA_START_RATING, applyDelta, arenaDayGold, arenaDayMailId, arenaFight, arenaUnlocked, arenaWeek, arenaWeekMailId, attackerDelta, botId, botRatingOf, botSnapshot, ratingAtWeek, takeSnapshot, tierFor } from '../src/engine/arena';
import { addMail, claimMail } from '../src/engine/mail';
import { BOSS_RUSH, BOSS_RUSH_DAYS, BOSS_RUSH_FROM_DAY, BOSS_RUSH_MILESTONES, bossRushMailId, bossRushTierFor, bossRushUnlocked, claimBossRushMilestone, runBossRush } from '../src/engine/bossRush';

// A prudent free player keeps a few hundred gems back for an energy refill and spends the rest on single pulls.
const GEM_RESERVE = 500;
const SESSION_HOURS = [8, 13, 19, 23];
export interface DayRow {
  day: number; energySpent: number; gemsEarned: number; gemsHeld: number; goldHeld: number; summons: number; stagesCleared: number; chapter: number;
  accountLevel: number; squadPower: number; battles: number; wins: number; heroes: number; gearPieces: number; hardBattles: number; dungeonBattles: number; gearLevels: number; dust: number; bossTier: number; eliteBattles: number;
}

// Daily free rewards that live in services (daily hearth chest, daily login mail); mirrored here because tests cannot import services.
const DAILY_CHEST: Reward = { items: [{ kind: 'gold', amount: 5000 }, { kind: 'diamonds', amount: 10 }, { kind: 'energy', amount: 20 }] };
const DAILY_MAIL: Reward = { items: [{ kind: 'gold', amount: 1000 }, { kind: 'energy', amount: 20 }] };

const bondBonus = (defIds: string[]): StatBonus => {
  const out: StatBonus = {};
  for (const b of bonds.filter(x => x.heroIds.every(id => defIds.includes(id)))) for (const [k, v] of Object.entries(b.bonus)) out[k as keyof StatBonus] = (out[k as keyof StatBonus] ?? 0) + (v as number) / 100;
  return out;
};

/** `leaderboard`: the player's finishing percentile (0 = best) among a notional field of 1,000 daily boss players; default 0.5; false = leaderboard off. */
export interface SimOpts { sessions?: number[]; noGear?: boolean; noBonds?: boolean; noWeek2?: boolean; noElite?: boolean; leaderboard?: number | false; arena?: boolean; events?: boolean | EventType[];
  /** Cinders + Cinder Shop (needs `events`). true / 'gems': week one's rotation features the gems item (the gem worst case); 'premium': it features the Premium Scroll. */
  shop?: boolean | 'gems' | 'premium';
  /** Featured Ultra banner: every premium pull after the first (the tutorial pull) goes to the featured banner instead (same odds and cost, its own pity, 50/50 + guarantee).
   *  14-day windows from t0 (a Monday); window k features FEATURED_ROTATION[k]. Not a gem source: nothing here pays gems. */
  featured?: boolean;
  /** Boss Rush: Friday 00:00 to Monday 00:00 UTC every other week, starting in week one (the worst case for week-one gems). Up to 3 runs a UTC day, one per session;
   *  every reached milestone is claimed; placement mail at the player's percentile (number, 0 = best; true = median) when the window closes. */
  bossRush?: boolean | number }


export function simulate(seed: number, days = 7, opts: SimOpts = {}): { rows: DayRow[]; save: PlayerSave; ch1Day: number | null; firstDayWith: (stageId: string) => number | null; bySource: Record<string, number>; bySummon: Record<string, number>; ultraByDay: number[]; firstClearPower: Map<string, number>; bossDmg: number[]; arena: { log: { day: number; rating: number; winRate: number }[]; wins: number; played: number; rating: number }; cinders: { earned: number; spent: number }; bossRush: { best: number[] }; pulls: { ultras: number; featuredUltras: number; gemsOnSummons: number; featuredPulls: number; ultraByDayAll: number[]; featuredByDay: number[]; gemsOnSummonsByDay: number[] } } {
  const hardStages = stages.map(s => variantStage(s, 'hard')), nmStages = stages.map(s => variantStage(s, 'nightmare')), dungeons = allDungeonStages();
  const eliteStages = opts.noElite ? [] : chapters.map(c => eliteStageFor(c.id, chapters, enemies)).filter((x): x is NonNullable<typeof x> => !!x);
  const rng = mulberry32(seed);
  const byId = new Map(allHeroes.map(h => [h.id, h]));
  const ids = starterIds(allHeroes, mulberry32(seed + 1));
  const rareStriker = allHeroes.filter((h: HeroDef) => h.rarity === 'rare' && h.role === 'striker');
  ids[1] = rareStriker[Math.floor(rng() * rareStriker.length) % rareStriker.length]!.id; // FTUE guarantees a Rare striker
  const t0 = Date.UTC(2026, 0, 5, 8, 0, 0);
  let s = newSave('sim', 'Sim', t0, ids);
  s = { ...s, summon: { ...s.summon, pityRare: 999 } }; // first summon is guaranteed Rare+ (as in the game)
  const rows: DayRow[] = []; let ch1Day: number | null = null;
  const firstClearDay = new Map<string, number>(), firstClearPower = new Map<string, number>();
  let day = 0, gemsIn = 0;
  let ultras = 0; const ultraByDay: number[] = [];
  // every premium-rarity Ultra (premium or featured banner), featured-hero Ultras from the featured banner, and gems paid for summons
  const pullStats = { ultras: 0, featuredUltras: 0, gemsOnSummons: 0, featuredPulls: 0 }; const ultraByDayAll: number[] = [], featuredByDay: number[] = [], gemsOnSummonsByDay: number[] = [];
  const featuredOf = (now: number): EventInstance => { const k = Math.floor((now - startOfUtcDay(t0)) / (FEATURED_WINDOW_DAYS * DAY_MS)), st = startOfUtcDay(t0) + k * FEATURED_WINDOW_DAYS * DAY_MS;
    return { id: `fban:${k}`, type: 'featured_banner', start: st, end: st + FEATURED_WINDOW_DAYS * DAY_MS, config: { window: k, hero: k % FEATURED_ROTATION.length }, live: true, cinders: shopOn }; }; const bySource: Record<string, number> = {}, bySummon: Record<string, number> = {}, bossDmg: number[] = [];
  const set = (n: PlayerSave, src = 'other') => { const g = Math.max(0, n.currencies.diamonds - s.currencies.diamonds); gemsIn += g; bySource[src] = (bySource[src] ?? 0) + g; s = n; };
  const member = (uid: string, defIds: string[]): SquadMember => {
    const inst = s.heroes.find(h => h.uid === uid)!;
    return { def: byId.get(inst.defId)!, inst, gear: heroGear(s, inst), bonds: opts.noBonds ? undefined : bondBonus(defIds) };
  };
  const squadOf = (): SquadMember[] => { const defIds = s.squad.map(u => s.heroes.find(h => h.uid === u)!.defId); return s.squad.map(u => member(u, defIds)); };
  const power = () => squadOf().reduce((t, m) => t + statsPower(computeStats(m.def, m.inst, m.gear ?? [], m.bonds)), 0);
  const heroRarity = (id: string) => byId.get(id)?.rarity;
  const lossCount = new Map<string, number>();
  // Arena (opt-in): after 3-5, 5 attacks a day on the weakest bot offered; weekly tier + daily win gold arrive as mail the next day / week.
  let arenaRating = ARENA_START_RATING, arenaWeekNo = -1, arenaDayDone = -1, arenaWins = 0, arenaPlayed = 0, arenaDayWins = { player: 0, bot: 0 }, arenaOwedDay: number | null = null, arenaOwedWeek: { week: number; rating: number } | null = null, arenaUsedWeek = false;
  const eventRng = mulberry32(seed * 104729 + 7);               // events also get their own stream
  const shopOn = !!opts.shop && !!opts.events;
  const evOf = (type: EventType): EventInstance => ({ id: type, type, start: 0, end: FOREVER, config: type === 'lantern_chest' ? { periodMs: LANTERN_PERIOD_MS, maxCharges: LANTERN_MAX } : {}, live: true, cinders: shopOn });
  // Cinder Shop: weekly rotations from t0's Monday (t0 is a Monday); the featured slot alternates gems / Premium Scroll by rotation number.
  const week0 = startOfUtcDay(t0), rotOffset = opts.shop === 'premium' ? 1 : 0;
  const shopOf = (now: number): EventInstance => { const w = Math.floor((now - week0) / (7 * DAY_MS)); return { id: `cshop:${w}`, type: 'cinder_shop', start: week0 + w * 7 * DAY_MS, end: week0 + (w + 1) * 7 * DAY_MS, config: { rotation: w + rotOffset }, live: true, cinders: true }; };
  const weekendOf = (now: number): EventInstance => { const w = Math.floor((now - week0) / (7 * DAY_MS)), mon = week0 + w * 7 * DAY_MS; return { id: `weekend:${w}`, type: 'weekend_double', start: mon + 5 * DAY_MS, end: mon + 7 * DAY_MS, config: { mult: 2 }, live: true, cinders: true }; };
  const SHOP_ORDER = ['scroll', 'shards', 'gold_l', 'gold_s', 'dust', 'energy'];
  // A player who saves for the featured item first (worst case for gems), then buys the rest in a fixed order.
  const shopVisit = (now: number) => {
    const e = shopOf(now), stock = cinderStock(e), feat = stock[stock.length - 1]!;
    for (let guard = 0; guard < 40; guard++) {
      if (cinderBought(s, e.id, feat.id) < feat.limit && cinderBalance(s) >= feat.price) { const r = cinderBuy(s, e, feat.id, now, eventRng, { heroRarity }); if (r.ok) { set(r.save, 'event:shop'); cinders.spent += feat.price; continue; } }
      const reserve = cinderBought(s, e.id, feat.id) < feat.limit ? feat.price : 0;
      const it = SHOP_ORDER.map((id) => stock.find((x) => x.id === id)).find((x) => x && cinderBought(s, e.id, x.id) < x.limit && cinderBalance(s) - x.price >= reserve);
      if (!it) break;
      const r = cinderBuy(s, e, it.id, now, eventRng, { heroRarity }); if (!r.ok) break; set(r.save, 'event:shop'); cinders.spent += it.price;
    }
  };
  const cinders = { earned: 0, spent: 0 };
  // Boss Rush windows: weeks 0, 2, 4... from t0's Monday, Fri 00:00 to Mon 00:00 (the sim's own clock; the server's are even Arena weeks)
  const rushRng = mulberry32(seed * 6151 + 29), rushPct = opts.bossRush === true ? 0.5 : typeof opts.bossRush === 'number' ? opts.bossRush : 0.5;
  const rushOf = (now: number): EventInstance | null => { const w = Math.floor((now - week0) / (7 * DAY_MS)); if (w % 2) return null; const st = week0 + w * 7 * DAY_MS + BOSS_RUSH_FROM_DAY * DAY_MS;
    return now >= st && now < st + BOSS_RUSH_DAYS * DAY_MS ? { id: `bossrush:${w}`, type: 'boss_rush', start: st, end: st + BOSS_RUSH_DAYS * DAY_MS, config: { week: w, attempts: BOSS_RUSH.attemptsPerDay }, live: true, cinders: shopOn } : null; };
  const rush = { best: new Map<string, number>(), runs: new Map<string, number>(), owed: null as { id: string; week: number; end: number } | null, stages: [] as number[] };
  const enemyById = new Map(enemies.map((e) => [e.id, e]));
  const dailyIds = quests.filter(q => q.kind === 'daily').map(q => q.id);
  const arenaRng = mulberry32(seed * 7919 + 13);               // its own stream, so switching the Arena on does not reshuffle the rest of the run
  const arenaLog: { day: number; rating: number; winRate: number }[] = [];
  let lbOwed: number | null = null;
  const lbField = 1000, lbPct = opts.leaderboard === undefined ? 0.5 : opts.leaderboard;
  let summons = 0, battles = 0, wins = 0, hardB = 0, dgB = 0, eliteB = 0, bossTierToday = 0, farmTurn = 0;
  const hours = opts.sessions ?? SESSION_HOURS;

  // Gear: rank every piece by rarity then level, hand the best to the strongest heroes (squad first), one piece per slot.
  const gearScore = (g: GearItem) => ({ common: 1, uncommon: 2, rare: 3, ultra_rare: 4 }[g.rarity] * 100 + g.level);
  const autoGear = () => {
    if (opts.noGear || !s.gear.length) return;
    const order = [...s.heroes].sort((a, b) => Number(s.squad.includes(b.uid)) - Number(s.squad.includes(a.uid)) || heroPower(byId.get(b.defId)!, b) - heroPower(byId.get(a.defId)!, a)).slice(0, 8);
    for (const slot of ['weapon', 'helm', 'chest', 'boots', 'ring', 'amulet'] as const) {
      const pieces = s.gear.filter(g => g.slot === slot).sort((a, b) => gearScore(b) - gearScore(a));
      order.forEach((h, i) => {
        const g = pieces[i]; const cur = s.heroes.find(x => x.uid === h.uid)!.equipment[slot];
        if (g && cur !== g.uid) { const r = equip(s, h.uid, g.uid); if (r.ok) s = r.save; }
      });
    }
  };
  // Gold/dust sink: enhance worn gear (lowest level first); unworn pieces are salvaged into dust.
  const enhanceAll = () => {
    if (opts.noGear) return;
    autoGear();
    for (const g of [...s.gear]) { const r = salvageGear(s, g.uid); if (r.ok && !s.squad.some(u => Object.values(s.heroes.find(h => h.uid === u)!.equipment).includes(g.uid))) s = r.save; }
    for (let i = 0; i < 40; i++) {
      const worn = s.squad.flatMap(u => heroGear(s, s.heroes.find(h => h.uid === u)!)).filter(g => g.level < GEAR_LEVEL_CAP[g.rarity]).sort((a, b) => a.level - b.level);
      const g = worn[0]; if (!g) break;
      const r = enhanceGear(s, g.uid); if (!r.ok) break; s = r.save;
    }
  };
  // Squad: best of all 4-hero combinations among the 7 strongest, scored with gear and bonds (a player who reads the bond screen).
  const autoSquad = () => {
    autoGear();
    const top = [...s.heroes].sort((a, b) => heroPower(byId.get(b.defId)!, b, heroGear(s, b)) - heroPower(byId.get(a.defId)!, a, heroGear(s, a))).slice(0, 7);
    let best: string[] = top.slice(0, 4).map(h => h.uid), bestP = -1;
    const n = top.length;
    const pick = (start: number, cur: number[]) => {
      if (cur.length === Math.min(4, n)) {
        const defIds = cur.map(i => top[i]!.defId);
        const bb = opts.noBonds ? undefined : bondBonus(defIds);
        const p = cur.reduce((t, i) => t + statsPower(computeStats(byId.get(top[i]!.defId)!, top[i]!, heroGear(s, top[i]!), bb)), 0);
        if (p > bestP) { bestP = p; best = cur.map(i => top[i]!.uid); }
        return;
      }
      for (let i = start; i < n; i++) pick(i + 1, [...cur, i]);
    };
    pick(0, []);
    s = { ...s, squad: best };
  };

  for (let d = 0; d < days; d++) {
    day = d + 1;
    const dayStart = startOfUtcDay(t0) + d * DAY_MS;
    const before = { spent: getCounter(s, 'energy_spent'), sum: summons, b: battles, w: wins };
    gemsIn = 0; lossCount.clear();
    let dailyClaimed = false;
    for (const hr of hours) {
      const now = dayStart + hr * 3600000;
      s = dailyReset(s, now);
      if (getCounter(s, 'stat:last_login_day') < startOfUtcDay(now)) { s = addMetric(s, 'login_days', 1); s = { ...s, quests: { ...s.quests, counters: { ...s.quests.counters, 'stat:last_login_day': startOfUtcDay(now) } } }; }
      s = { ...s, energy: regenEnergy(s.energy, now, energyCap(s)) };
      // yesterday's boss ranking arrives as mail and is claimed through the engine mail path (EconomyService.claimMail wraps it)
      if (lbOwed !== null && lbPct !== false && !dailyClaimed) {
        const rank = Math.max(1, Math.round(lbPct * lbField)), msg = lbMail(lbOwed, s.accountId, rank, lbField, now);
        const c = claimMail(addMail(s, msg), msg.id, rng, now, { heroRarity }); if (c.ok) set(c.save, 'leaderboard'); lbOwed = null;
      }
      if (!dailyClaimed) { dailyClaimed = true; for (const r of [DAILY_CHEST, DAILY_MAIL]) set(applyReward(s, r, rng, { now }).save, 'daily chest'); s = addMetric(s, 'shop_visits', 1); }
      const fr = claimFreeEnergy(s, now); if (fr.ok) s = fr.save;
      const claimAll = () => { s = syncQuests(s, quests); for (const q of quests) { const c = claimQuest(s, q, rng, { now, heroRarity }); if (c.ok) set(c.save, `quest:${q.kind}`); } };
      claimAll();
      const doSummon = (tier: 'standard' | 'premium', n: number) => {
        const sc = getCounter(s, tier === 'premium' ? ITEM.scrollPremium : ITEM.scrollStandard), viaScroll = Math.min(sc, n);
        const gemsBefore = s.currencies.diamonds;
        const feat = opts.featured && tier === 'premium' && s.summon.totalSummons > 0 && (n === 1 || n === 10) ? featuredOf(now) : null;
        const r = feat ? featuredSummon(s, feat, String(feat.config.hero !== undefined ? FEATURED_ROTATION[feat.config.hero] : ''), n, allHeroes, now, rng) : performSummon(s, tier, n, allHeroes, rng, now);
        if (r.ok) {
          const u = r.results.filter(x => x.rarity === 'ultra_rare');
          if (tier === 'premium') { pullStats.ultras += u.length; pullStats.gemsOnSummons += gemsBefore - r.save.currencies.diamonds; }
          if (feat) { pullStats.featuredPulls += n; pullStats.featuredUltras += u.filter(x => x.def.id === FEATURED_ROTATION[feat.config.hero!]).length; }
        }
        if (r.ok) { s = r.save; summons += n; if (tier === 'premium') ultras += r.results.filter(x => x.rarity === 'ultra_rare').length; bySummon[viaScroll === n ? `${tier} scroll` : tier === 'premium' ? 'gems' : 'gold'] = (bySummon[viaScroll === n ? `${tier} scroll` : tier === 'premium' ? 'gems' : 'gold'] ?? 0) + n; }
        return r.ok;
      };
      // spend order: scrolls first, a 10-pull once 3,000 gems allow it, gold only above a 60k reserve for levelling
      while (getCounter(s, ITEM.scrollPremium) > 0) doSummon('premium', 1);
      while (s.currencies.diamonds >= 3000 + GEM_RESERVE) doSummon('premium', 10);
      while (s.currencies.diamonds >= SUMMON_COST.premium.diamonds + GEM_RESERVE) doSummon('premium', 1);
      while (getCounter(s, ITEM.scrollStandard) > 0) doSummon('standard', 1);
      while (s.currencies.gold >= SUMMON_COST.standard.gold * 11) doSummon('standard', 10);
      while (s.currencies.gold >= SUMMON_COST.standard.gold * 2) doSummon('standard', 1);
      for (const h of [...s.heroes]) { for (let i = 0; i < 5; i++) { const r = starUpHero(s, h.uid); if (!r.ok) break; s = r.save; } }
      autoSquad();
      // spend energy: push the frontier, else farm the highest cleared stage
      // daily boss trial: one free attempt a day once the trials are open
      if (!opts.noWeek2 && trialsUnlocked(s) && bossTierToday < 0) bossTierToday = 0;
      if (!opts.noWeek2 && trialsUnlocked(s) && getCounter(s, 'daily:boss_attempts') < 1) {
        const st = startBossTrial(s, now);
        if (st.ok) {
          s = st.save; const boss = enemies.find(e => e.id === bossOfDay(now))!;
          const dmg = runBossTrial(squadOf(), boss, enemies.find(e => e.id === BOSS_STAT_REF)!, mulberry32(Math.floor(rng() * 1e9)));
          const r = settleBossTrial(s, dmg, rng, { now, heroRarity }); set(r.save, 'daily boss'); bossTierToday = r.tier; bossDmg.push(dmg); lbOwed = Math.floor(now / DAY_MS);
        }
      }
      const evOn = (t: EventType) => opts.events === true || (Array.isArray(opts.events) && opts.events.includes(t));
      if (opts.events) {
        // a player who opens the game claims the calendar, the lantern chest and the wheel (tokens from the dailies they claimed), all as ledgered txns in the real app
        const cal = evOn('login_calendar') ? claimCalendar(s, evOf('login_calendar'), now, eventRng, { heroRarity }) : null; if (cal?.ok) set(cal.save, 'event:calendar');
        for (let i = 0; evOn('lantern_chest') && i < 4; i++) { const l = claimLantern(s, evOf('lantern_chest'), now, eventRng, { heroRarity }); if (!l.ok) break; set(l.save, 'event:lantern'); }
        const col = evOn('ember_wheel') ? collectWheelTokens(s, evOf('ember_wheel'), now, dailyIds) : null; if (col?.ok) s = col.save;
        for (let i = 0; evOn('ember_wheel') && i < 20; i++) { const w = spinWheel(s, evOf('ember_wheel'), now, eventRng, { heroRarity }); if (!w.ok) break; set(w.save, 'event:wheel'); }
        if (shopOn) shopVisit(now);
      }
      if (opts.bossRush) {
        // last window's placement mail (median by default), claimed through the engine mail path, once the window has closed
        if (rush.owed && now >= rush.owed.end) {
          const rank = Math.max(1, Math.round(rushPct * 1000)), tier = bossRushTierFor(rank, 1000), id = bossRushMailId(rush.owed.week, s.accountId);
          const c = claimMail(addMail(s, { id, title: 'Boss Rush', body: '', sentAt: now, reward: { items: tier.reward }, source: 'server' }), id, rushRng, now, { heroRarity }); if (c.ok) set(c.save, 'event:bossrush'); rush.owed = null;
        }
        const e = rushOf(now);
        if (e && now < e.end - BOSS_RUSH.seedTtlMs && bossRushUnlocked(s)) {
          const dayKey = `${e.id}:${Math.floor(now / DAY_MS)}`;
          if ((rush.runs.get(dayKey) ?? 0) < BOSS_RUSH.attemptsPerDay) {
            rush.runs.set(dayKey, (rush.runs.get(dayKey) ?? 0) + 1);
            const r = runBossRush(squadOf(), (id) => enemyById.get(id), Math.floor(rushRng() * 4e9));
            if (r.stagesCleared > (rush.best.get(e.id) ?? 0)) rush.best.set(e.id, r.stagesCleared);
            if (r.stagesCleared > 0) rush.owed = { id: e.id, week: e.config.week!, end: e.end };
            for (const m of BOSS_RUSH_MILESTONES) if (m.stages <= (rush.best.get(e.id) ?? 0)) { const c = claimBossRushMilestone(s, e, m.stages, now, rushRng, { heroRarity }); if (c.ok) set(c.save, 'event:bossrush'); }
          }
        }
      }
      if (opts.arena) {
        const week = arenaWeek(now), dayNo = Math.floor(now / DAY_MS);
        // yesterday's gold and last week's tier: claimed through the engine mail path (EconomyService.claimMail wraps it)
        const pay = (id: string, items: { kind: 'gold'; amount: number }[] | RewardItem[]) => { const msg = { id, title: 'Arena', body: '', sentAt: now, reward: { items }, source: 'server' as const }; const c = claimMail(addMail(s, msg), id, arenaRng, now, { heroRarity }); if (c.ok) set(c.save, 'arena'); };
        if (arenaOwedDay !== null && (arenaDayWins.player || arenaDayWins.bot) && arenaOwedDay < dayNo) { pay(arenaDayMailId(arenaOwedDay, s.accountId), [{ kind: 'gold', amount: arenaDayGold(arenaDayWins.player, arenaDayWins.bot) }]); arenaDayWins = { player: 0, bot: 0 }; arenaOwedDay = null; }
        if (arenaWeekNo >= 0 && week > arenaWeekNo) {
          if (arenaUsedWeek) arenaOwedWeek = { week: arenaWeekNo, rating: arenaRating };
          arenaRating = ratingAtWeek(arenaRating, arenaWeekNo, week); arenaWeekNo = week; arenaUsedWeek = false;
        }
        if (arenaOwedWeek) { pay(arenaWeekMailId(arenaOwedWeek.week, s.accountId), tierFor(arenaOwedWeek.rating).reward); arenaOwedWeek = null; }
        if (arenaWeekNo < 0) arenaWeekNo = week;
        if (arenaUnlocked(s) && arenaDayDone < dayNo) {
          arenaDayDone = dayNo; arenaOwedDay = dayNo;
          const mine = takeSnapshot(s, s.squad.slice(0, 4)); let w = 0;
          for (let i = 0; i < ARENA_ATTACKS_PER_DAY; i++) {
            const opp = botId(Math.max(0, arenaRating - 75));                                    // the weakest bot offered
            const out = arenaFight(mine, botSnapshot(opp, allHeroes), Math.floor(arenaRng() * 4e9), { heroes: allHeroes, enemies, bonds });
            arenaRating = applyDelta(arenaRating, attackerDelta(arenaRating, botRatingOf(opp), out.victory, true));
            if (out.victory) { w++; arenaWins++; arenaDayWins.bot++; }
            arenaPlayed++; arenaUsedWeek = true;
          }
          arenaLog.push({ day: dayNo - Math.floor(t0 / DAY_MS) + 1, rating: arenaRating, winRate: w / ARENA_ATTACKS_PER_DAY });
        }
      }
      let losses = 0, guard = 0;
      while (guard++ < 200) {
        const cleared = s.progress.clearedStages;
        const front = stages.find(x => !(x.id in cleared) && x.chapter <= s.progress.chapterUnlocked);
        const pw = power();
        const okTo = (x: { id: string; recommendedPower: number }) => x.recommendedPower <= pw * 1.05 && (lossCount.get(x.id) ?? 0) < 2;
        const farm = [...stages].reverse().find(x => x.id in cleared && okTo(x)) ?? [...stages].reverse().find(x => x.id in cleared);
        const eliteOpen = (x: typeof stages[number]) => x.chapter <= s.progress.chapterUnlocked && (cleared[bossStageOf(chapters.find(c => c.id === x.chapter)!).id] ?? 0) > 0;
        const eliteNew = eliteStages.find(x => eliteOpen(x) && !(x.id in cleared) && okTo(x));
        // week-2 content: when the frontier is blocked, alternate gear dungeons and Hard/Nightmare stages, else repeat the best normal stage
        let alt: typeof stages[number] | undefined;
        if (!opts.noWeek2 && (!front || losses >= 3)) {
          farmTurn++;
          const dg = [...dungeons].reverse().find(x => { const p = /^dg:([a-z_]+):(\d)$/.exec(x.id)!; return dungeonUnlocked(s, p[1]!, Number(p[2])) && okTo(x); });
          const hd = [...hardStages].reverse().find(x => { const b = x.id.replace(/:h$/, ''); return x.chapter <= s.progress.chapterUnlocked && variantUnlocked(s, b, 'hard') && okTo(x); })
            ?? hardStages.find(x => x.chapter <= s.progress.chapterUnlocked && variantUnlocked(s, x.id.replace(/:h$/, ''), 'hard') === false && (cleared[x.id.replace(/:h$/, '')] ?? 0) > 0 && !(x.id in cleared));
          const nm = [...nmStages].reverse().find(x => variantUnlocked(s, x.id.replace(/:n$/, ''), 'nightmare') && okTo(x));
          const el = [...eliteStages].reverse().find(x => eliteOpen(x) && okTo(x));
          const picks = [dg, hd, el ?? dg, nm ?? hd].filter(Boolean) as typeof stages[number][];
          alt = picks.length ? picks[farmTurn % picks.length] : undefined;
        }
        const target = front && losses < 3 ? (eliteNew ?? front) : alt ?? farm ?? front;
        if (!target) break;
        const st = startStage(s, target, now); if (!st.ok) { s = st.save; break; }
        s = st.save; battles++;
        const isElite = target.id.startsWith('elite_');
        const isVariant = target.id.includes(':') || isElite;
        if (target.id.startsWith('dg:')) dgB++; else if (isElite) eliteB++; else if (isVariant) hardB++;
        const res = fight(squadOf(), target, Math.floor(rng() * 1e9));
        if (res.victory) {
          wins++; const ch = isVariant ? undefined : chapters.find(c => c.id === target.chapter)!;
          const was = target.id in cleared;
          set(completeStage(s, target, res, rng, { now, chapter: ch, heroRarity }).save, was ? 'stage repeat' : isElite ? 'elite first clear' : isVariant ? 'variant first clear' : 'stage first clear');
          if (shopOn && isStoryStage(target)) s = weekendCinders(s, target, weekendOf(now), now).save;   // weekend story clears (Cinders only; the sim does not model the gold/dust double)
          if (!was) { firstClearDay.set(target.id, day); firstClearPower.set(target.id, pw); }
          if (!was && target === front) losses = 0;
          if (ch1Day === null && stages.filter(x => x.chapter === 1).every(x => x.id in s.progress.clearedStages)) ch1Day = day;
        } else { if (target === front) losses++; else lossCount.set(target.id, (lossCount.get(target.id) ?? 0) + 1); }
        if (res.victory) lossCount.delete(target.id);
        s = syncQuests(s, quests);
        for (let i = 0; i < 12; i++) { const w = [...s.squad].map(u => s.heroes.find(h => h.uid === u)!).sort((a, b) => a.level - b.level)[0]!; const r = levelUpHero(s, w.uid); if (!r.ok) break; s = r.save; }
        for (const h of [...s.heroes]) { const r = starUpHero(s, h.uid); if (r.ok) s = r.save; }
        enhanceAll();
        autoSquad();
        claimAll();
      }
      s = { ...s, lastSeen: now };
    }
    ultraByDay.push(ultras); ultraByDayAll.push(pullStats.ultras); featuredByDay.push(pullStats.featuredUltras); gemsOnSummonsByDay.push(pullStats.gemsOnSummons); rows.push({ day, energySpent: getCounter(s, 'energy_spent') - before.spent, gemsEarned: gemsIn, gemsHeld: s.currencies.diamonds, goldHeld: s.currencies.gold, summons: summons - before.sum,
      stagesCleared: Object.keys(s.progress.clearedStages).filter(k => !k.includes(':') && !k.startsWith('elite_')).length, chapter: s.progress.chapterUnlocked, accountLevel: accountLevel(s).level, squadPower: power(), battles: battles - before.b, wins: wins - before.w,
      heroes: s.heroes.length, gearPieces: s.gear.length, hardBattles: hardB, dungeonBattles: dgB, gearLevels: s.gear.reduce((a, g) => a + g.level - 1, 0), dust: getCounter(s, ITEM.dust), bossTier: bossTierToday, eliteBattles: eliteB });
  }
  return { rows, save: s, ultraByDay, ch1Day, firstDayWith: id => firstClearDay.get(id) ?? null, bySource, bySummon, firstClearPower, bossDmg, arena: { log: arenaLog, wins: arenaWins, played: arenaPlayed, rating: arenaRating }, cinders: { earned: cinderBalance(s) + cinders.spent, spent: cinders.spent }, bossRush: { best: [...rush.best.values()] }, pulls: { ...pullStats, ultraByDayAll, featuredByDay, gemsOnSummonsByDay } };
}
