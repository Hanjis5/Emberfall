// Free-player economy simulator: drives the real engine functions (energy, stages, quests, summon, level-up, gear, bonds) with a fixed play pattern.
import { mulberry32 } from '../src/core/rng';
import type { GearItem, HeroDef, PlayerSave, Reward } from '../src/core/types';
import { allHeroes } from '../src/data/heroes';
import { bonds } from '../src/data/bonds';
import { quests } from '../src/data/quests';
import { chapters } from '../src/data/story/chapters';
import { accountLevel, applyReward, claimFreeEnergy, claimQuest, completeStage, dailyReset, energyCap, equip, getCounter, heroGear, ITEM, levelUpHero, newSave, performSummon,
  regenEnergy, startOfUtcDay, startStage, syncQuests, addMetric, starUpHero, DAY_MS } from '../src/engine/rewards';
import { computeStats, heroPower, statsPower } from '../src/engine/stats';
import type { SquadMember, StatBonus } from '../src/engine/types';
import { SUMMON_COST } from '../src/engine/summon';
import { fight, stages, starterIds } from './engine-balance-sim';

// A prudent free player keeps a few hundred gems back for an energy refill and spends the rest on single pulls.
const GEM_RESERVE = 500;
const SESSION_HOURS = [8, 13, 19, 23];
export interface DayRow {
  day: number; energySpent: number; gemsEarned: number; gemsHeld: number; goldHeld: number; summons: number; stagesCleared: number; chapter: number;
  accountLevel: number; squadPower: number; battles: number; wins: number; heroes: number; gearPieces: number;
}

// Daily free rewards that live in services (daily hearth chest, daily login mail); mirrored here because tests cannot import services.
const DAILY_CHEST: Reward = { items: [{ kind: 'gold', amount: 5000 }, { kind: 'diamonds', amount: 10 }, { kind: 'energy', amount: 20 }] };
const DAILY_MAIL: Reward = { items: [{ kind: 'gold', amount: 1000 }, { kind: 'energy', amount: 20 }] };

const bondBonus = (defIds: string[]): StatBonus => {
  const out: StatBonus = {};
  for (const b of bonds.filter(x => x.heroIds.every(id => defIds.includes(id)))) for (const [k, v] of Object.entries(b.bonus)) out[k as keyof StatBonus] = (out[k as keyof StatBonus] ?? 0) + (v as number) / 100;
  return out;
};

export interface SimOpts { sessions?: number[]; noGear?: boolean; noBonds?: boolean }

export function simulate(seed: number, days = 7, opts: SimOpts = {}): { rows: DayRow[]; save: PlayerSave; ch1Day: number | null; firstDayWith: (stageId: string) => number | null; bySource: Record<string, number>; bySummon: Record<string, number>; firstClearPower: Map<string, number> } {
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
  const bySource: Record<string, number> = {}, bySummon: Record<string, number> = {};
  const set = (n: PlayerSave, src = 'other') => { const g = Math.max(0, n.currencies.diamonds - s.currencies.diamonds); gemsIn += g; bySource[src] = (bySource[src] ?? 0) + g; s = n; };
  const member = (uid: string, defIds: string[]): SquadMember => {
    const inst = s.heroes.find(h => h.uid === uid)!;
    return { def: byId.get(inst.defId)!, inst, gear: heroGear(s, inst), bonds: opts.noBonds ? undefined : bondBonus(defIds) };
  };
  const squadOf = (): SquadMember[] => { const defIds = s.squad.map(u => s.heroes.find(h => h.uid === u)!.defId); return s.squad.map(u => member(u, defIds)); };
  const power = () => squadOf().reduce((t, m) => t + statsPower(computeStats(m.def, m.inst, m.gear ?? [], m.bonds)), 0);
  const heroRarity = (id: string) => byId.get(id)?.rarity;
  let summons = 0, battles = 0, wins = 0;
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
    gemsIn = 0;
    let dailyClaimed = false;
    for (const hr of hours) {
      const now = dayStart + hr * 3600000;
      s = dailyReset(s, now);
      if (getCounter(s, 'stat:last_login_day') < startOfUtcDay(now)) { s = addMetric(s, 'login_days', 1); s = { ...s, quests: { ...s.quests, counters: { ...s.quests.counters, 'stat:last_login_day': startOfUtcDay(now) } } }; }
      s = { ...s, energy: regenEnergy(s.energy, now, energyCap(s)) };
      if (!dailyClaimed) { dailyClaimed = true; for (const r of [DAILY_CHEST, DAILY_MAIL]) set(applyReward(s, r, rng, { now }).save, 'daily chest'); s = addMetric(s, 'shop_visits', 1); }
      const fr = claimFreeEnergy(s, now); if (fr.ok) s = fr.save;
      const claimAll = () => { s = syncQuests(s, quests); for (const q of quests) { const c = claimQuest(s, q, rng, { now, heroRarity }); if (c.ok) set(c.save, `quest:${q.kind}`); } };
      claimAll();
      const doSummon = (tier: 'standard' | 'premium', n: number) => {
        const sc = getCounter(s, tier === 'premium' ? ITEM.scrollPremium : ITEM.scrollStandard), viaScroll = Math.min(sc, n);
        const r = performSummon(s, tier, n, allHeroes, rng, now);
        if (r.ok) { s = r.save; summons += n; bySummon[viaScroll === n ? `${tier} scroll` : tier === 'premium' ? 'gems' : 'gold'] = (bySummon[viaScroll === n ? `${tier} scroll` : tier === 'premium' ? 'gems' : 'gold'] ?? 0) + n; }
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
      let losses = 0, guard = 0;
      while (guard++ < 200) {
        const cleared = s.progress.clearedStages;
        const front = stages.find(x => !(x.id in cleared) && x.chapter <= s.progress.chapterUnlocked);
        const pw = power();
        const farm = [...stages].reverse().find(x => x.id in cleared && x.recommendedPower <= pw * 1.05) ?? [...stages].reverse().find(x => x.id in cleared);
        const target = front && losses < 3 ? front : farm ?? front;
        if (!target) break;
        const st = startStage(s, target, now); if (!st.ok) { s = st.save; break; }
        s = st.save; battles++;
        const res = fight(squadOf(), target, Math.floor(rng() * 1e9));
        if (res.victory) {
          wins++; const ch = chapters.find(c => c.id === target.chapter)!;
          const was = target.id in cleared;
          set(completeStage(s, target, res, rng, { now, chapter: ch, heroRarity }).save, was ? 'stage repeat' : 'stage first clear');
          if (!was) { firstClearDay.set(target.id, day); firstClearPower.set(target.id, pw); }
          if (!was && target === front) losses = 0;
          if (ch1Day === null && stages.filter(x => x.chapter === 1).every(x => x.id in s.progress.clearedStages)) ch1Day = day;
        } else if (target === front) losses++;
        s = syncQuests(s, quests);
        for (let i = 0; i < 12; i++) { const w = [...s.squad].map(u => s.heroes.find(h => h.uid === u)!).sort((a, b) => a.level - b.level)[0]!; const r = levelUpHero(s, w.uid); if (!r.ok) break; s = r.save; }
        for (const h of [...s.heroes]) { const r = starUpHero(s, h.uid); if (r.ok) s = r.save; }
        autoSquad();
        claimAll();
      }
      s = { ...s, lastSeen: now };
    }
    rows.push({ day, energySpent: getCounter(s, 'energy_spent') - before.spent, gemsEarned: gemsIn, gemsHeld: s.currencies.diamonds, goldHeld: s.currencies.gold, summons: summons - before.sum,
      stagesCleared: Object.keys(s.progress.clearedStages).length, chapter: s.progress.chapterUnlocked, accountLevel: accountLevel(s).level, squadPower: power(), battles: battles - before.b, wins: wins - before.w,
      heroes: s.heroes.length, gearPieces: s.gear.length });
  }
  return { rows, save: s, ch1Day, firstDayWith: id => firstClearDay.get(id) ?? null, bySource, bySummon, firstClearPower };
}
