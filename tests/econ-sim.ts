// Free-player economy simulator: drives the real engine functions (energy, stages, quests, summon, level-up) with a fixed play pattern.
import { mulberry32 } from '../src/core/rng';
import type { HeroDef, PlayerSave } from '../src/core/types';
import { allHeroes } from '../src/data/heroes';
import { quests } from '../src/data/quests';
import { chapters } from '../src/data/story/chapters';
import { accountLevel, claimFreeEnergy, claimQuest, completeStage, dailyReset, energyCap, getCounter, ITEM, levelUpHero, newSave, performSummon, regenEnergy,
  startOfUtcDay, startStage, syncQuests, addMetric, starUpHero, DAY_MS } from '../src/engine/rewards';
import { heroPower } from '../src/engine/stats';
import { fight, stages, starterIds } from './engine-balance-sim';

const SESSION_HOURS = [8, 13, 19, 23];
export interface DayRow { day: number; energySpent: number; gemsEarned: number; gemsHeld: number; goldHeld: number; summons: number; stagesCleared: number; chapter: number; accountLevel: number; squadPower: number; battles: number; wins: number }

export function simulate(seed: number, days = 7, opts: { sessions?: number[] } = {}): { rows: DayRow[]; save: PlayerSave; ch1Day: number | null } {
  const rng = mulberry32(seed);
  const byId = new Map(allHeroes.map(h => [h.id, h]));
  const ids = starterIds(allHeroes, mulberry32(seed + 1));
  const rareStriker = allHeroes.filter((h: HeroDef) => h.rarity === 'rare' && h.role === 'striker');
  ids[1] = rareStriker[Math.floor(rng() * rareStriker.length) % rareStriker.length]!.id; // FTUE guarantees a Rare striker
  const t0 = Date.UTC(2026, 0, 5, 8, 0, 0);
  let s = newSave('sim', 'Sim', t0, ids);
  s = { ...s, summon: { ...s.summon, pityRare: 999 } }; // first summon is guaranteed Rare+ (as in the game)
  const rows: DayRow[] = []; let ch1Day: number | null = null;
  const squadOf = () => s.squad.map(u => s.heroes.find(h => h.uid === u)!).map(inst => ({ def: byId.get(inst.defId)!, inst }));
  const power = () => squadOf().reduce((t, m) => t + heroPower(m.def, m.inst), 0);
  const autoSquad = () => { const r = [...s.heroes].sort((a, b) => heroPower(byId.get(b.defId)!, b) - heroPower(byId.get(a.defId)!, a)).slice(0, 4); s = { ...s, squad: r.map(h => h.uid) }; };
  const heroRarity = (id: string) => byId.get(id)?.rarity;
  let summons = 0, battles = 0, wins = 0;
  const hours = opts.sessions ?? SESSION_HOURS;

  for (let d = 0; d < days; d++) {
    const dayStart = startOfUtcDay(t0) + d * DAY_MS;
    const before = { spent: getCounter(s, 'energy_spent'), gems: s.currencies.diamonds, sum: summons, b: battles, w: wins };
    let gemsIn = 0;
    for (const hr of hours) {
      const now = dayStart + hr * 3600000;
      s = dailyReset(s, now); 
      if (getCounter(s, 'stat:last_login_day') < startOfUtcDay(now)) { s = addMetric(s, 'login_days', 1); s = { ...s, quests: { ...s.quests, counters: { ...s.quests.counters, 'stat:last_login_day': startOfUtcDay(now) } } }; }
      s = { ...s, energy: regenEnergy(s.energy, now, energyCap(s)) };
      const fr = claimFreeEnergy(s, now); if (fr.ok) s = fr.save;
      const claimAll = () => { s = syncQuests(s, quests); for (const q of quests) { const c = claimQuest(s, q, rng, { now, heroRarity }); if (c.ok) { gemsIn += c.grants.reduce((t, g) => t + (g.item.kind === 'diamonds' ? g.item.amount : 0), 0); s = c.save; } } };
      claimAll();
      // summon: scrolls first, then a 10-pull once gems allow it
      const doSummon1 = (tier: 'standard' | 'premium', n: number) => { const r = performSummon(s, tier, n, allHeroes, rng, now); if (r.ok) { s = r.save; summons += n; } return r.ok; };
      const doSummon = (n: number) => { const r = performSummon(s, 'premium', n, allHeroes, rng, now); if (r.ok) { s = r.save; summons += n; } return r.ok; };
      while (getCounter(s, ITEM.scrollPremium) > 0) doSummon(1);
      while (s.currencies.diamonds >= 3000) doSummon(10);
      while (getCounter(s, ITEM.scrollStandard) > 0) doSummon1('standard', 1);
      while (s.currencies.gold >= 330000) doSummon1('standard', 10);
      while (s.currencies.gold >= 60000) doSummon1('standard', 1);
      for (const h of [...s.heroes]) { for (let i = 0; i < 5; i++) { const r = starUpHero(s, h.uid); if (!r.ok) break; s = r.save; } }
      autoSquad();
      // spend energy: push the frontier, else farm the highest cleared stage
      let losses = 0, guard = 0;
      while (guard++ < 200) {
        const cleared = s.progress.clearedStages;
        const front = stages.find(x => !(x.id in cleared) && x.chapter <= s.progress.chapterUnlocked);
        const pw = power();
        const farm = [...stages].reverse().find(x => x.id in cleared && x.recommendedPower <= pw * 1.05) ?? [...stages].reverse().find(x => x.id in cleared);
        let target = front && losses < 3 ? front : farm ?? front;
        if (!target) break;
        const st = startStage(s, target, now); if (!st.ok) { s = st.save; break; }
        s = st.save; battles++;
        const res = fight(squadOf(), target, Math.floor(rng() * 1e9));
        if (res.victory) {
          wins++; const ch = chapters.find(c => c.id === target.chapter)!;
          const was = target.id in cleared;
          s = completeStage(s, target, res, rng, { now, chapter: ch, heroRarity }).save;
          if (!was && target === front) losses = 0;
          if (ch1Day === null && stages.filter(x => x.chapter === 1).every(x => x.id in s.progress.clearedStages)) ch1Day = d + 1;
        } else if (target === front) losses++;
        s = syncQuests(s, quests);
        // level up weakest squad hero while gold/xp last
        for (let i = 0; i < 12; i++) { const w = squadOf().sort((a, b) => a.inst.level - b.inst.level)[0]!; const r = levelUpHero(s, w.inst.uid); if (!r.ok) break; s = r.save; }
        for (const h of [...s.heroes]) { const r = starUpHero(s, h.uid); if (r.ok) s = r.save; }
        autoSquad();
        claimAll();
      }
      s = { ...s, lastSeen: now };
    }
    rows.push({ day: d + 1, energySpent: getCounter(s, 'energy_spent') - before.spent, gemsEarned: gemsIn, gemsHeld: s.currencies.diamonds, goldHeld: s.currencies.gold, summons: summons - before.sum,
      stagesCleared: Object.keys(s.progress.clearedStages).length, chapter: s.progress.chapterUnlocked, accountLevel: accountLevel(s).level, squadPower: power(), battles: battles - before.b, wins: wins - before.w });
  }
  return { rows, save: s, ch1Day };
}
