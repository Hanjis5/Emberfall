import type { Quest, Reward, RewardItem } from '../core/types';

const R = (gold: number, diamonds: number, extra: RewardItem[] = []): Reward => {
  const items: RewardItem[] = [];
  if (gold) items.push({ kind: 'gold', amount: gold });
  if (diamonds) items.push({ kind: 'diamonds', amount: diamonds });
  return { items: [...items, ...extra] };
};
const energy = (amount: number): RewardItem => ({ kind: 'energy', amount });
const scroll = (amount: number, tier: 'standard' | 'premium' = 'standard'): RewardItem => ({ kind: 'summon_scroll', tier, amount });
const q = (kind: Quest['kind'], id: string, title: string, desc: string, metric: string, target: number, reward: Reward): Quest =>
  ({ id: `${kind}_${id}`, kind, title, desc, goal: { metric, target }, reward });

const daily: Quest[] = [
  q('daily', 'login', 'Light the Hearth', 'Log in today.', 'login_days', 1, R(500, 15, [energy(30)])),
  q('daily', 'win3', 'Three Quiet Victories', 'Win 3 battles.', 'battles_won', 3, R(500, 10, [energy(10)])),
  q('daily', 'win6', 'Six Stubborn Wins', 'Win 6 battles.', 'battles_won', 6, R(700, 10)),
  q('daily', 'energy30', 'Burn the Candle', 'Spend 30 energy.', 'energy_spent', 30, R(500, 10)),
  q('daily', 'energy60', 'Burn It Brighter', 'Spend 60 energy.', 'energy_spent', 60, R(800, 10, [energy(20)])),
  q('daily', 'summon1', 'Reach Into the Rift', 'Summon once.', 'summons_done', 1, R(500, 10)),
  q('daily', 'levelup', 'Grow Stronger', 'Level up a hero.', 'hero_level_up', 1, R(500, 10)),
  q('daily', 'levelup3', 'Training Montage', 'Level up heroes 3 times.', 'hero_level_up', 3, R(700, 5)),
  q('daily', 'stages3', 'Walk the Dusk Map', 'Clear 3 stages.', 'stages_cleared', 3, R(600, 10, [energy(15)])),
  q('daily', 'gear1', 'Dress for Dusk', 'Equip a piece of gear.', 'gear_equipped', 1, R(500, 10)),
  q('daily', 'shop', 'Window Shopping', 'Visit the shop.', 'shop_visits', 1, R(500, 0)),
  q('daily', 'spend', 'Coin Well Spent', 'Spend 2000 gold.', 'gold_spent', 2000, R(500, 5)),
];

const story: Quest[] = [
  q('story', 'ch1', 'The Dusk Road', 'Clear Chapter 1.', 'chapter_cleared', 1, R(3000, 60, [scroll(1), energy(40)])),
  q('story', 'ch2', 'Salt & Lanterns', 'Clear Chapter 2.', 'chapter_cleared', 2, R(4000, 50, [scroll(1), energy(40)])),
  q('story', 'ch3', 'Thornwake', 'Clear Chapter 3.', 'chapter_cleared', 3, R(5000, 40, [scroll(2), energy(50)])),
  q('story', 'ch4', 'The Masquerade of Nobody', 'Clear Chapter 4.', 'chapter_cleared', 4, R(6000, 50, [scroll(2)])),
  q('story', 'ch5', 'False Dawn', 'Clear Chapter 5.', 'chapter_cleared', 5, R(8000, 60, [scroll(1, 'premium')])),
  q('story', 'ch6', 'A Real Morning', 'Clear Chapter 6 and relight the sun.', 'chapter_cleared', 6, R(15000, 80, [scroll(2, 'premium')])),
  q('story', 'stages5', 'First Steps', 'Clear 5 different stages.', 'stages_first_cleared', 5, R(1000, 10, [scroll(1)])),
  q('story', 'stages15', 'Mapmaker\'s Apprentice', 'Clear 15 different stages.', 'stages_first_cleared', 15, R(1500, 25, [scroll(1), energy(30)])),
  q('story', 'stages30', 'Halfway to Sunrise', 'Clear 30 different stages.', 'stages_first_cleared', 30, R(3000, 30, [scroll(1)])),
  q('story', 'stages45', 'Hearth Spreads', 'Clear 45 different stages.', 'stages_first_cleared', 45, R(4500, 40, [scroll(1)])),
  q('story', 'stages60', 'The Whole Map', 'Clear all 60 stages.', 'stages_first_cleared', 60, R(10000, 60, [scroll(2, 'premium')])),
  q('story', 'boss1', 'Settle the Account', 'Defeat your first boss.', 'bosses_defeated', 1, R(2000, 40, [scroll(1, 'premium'), energy(40)])),
  q('story', 'boss3', 'Giant Slayer', 'Defeat 3 bosses.', 'bosses_defeated', 3, R(4000, 30, [scroll(1, 'premium')])),
  q('story', 'boss6', 'Cinder Collector', 'Defeat 6 bosses.', 'bosses_defeated', 6, R(8000, 50, [scroll(2, 'premium')])),
  q('story', 'heroes3', 'A Full Hearth', 'Own 3 heroes.', 'heroes_owned', 3, R(1000, 10)),
  q('story', 'heroes6', 'A Crowded Hearth', 'Own 6 heroes.', 'heroes_owned', 6, R(2000, 25, [scroll(1)])),
  q('story', 'heroes12', 'Wick Needs a Bigger Fire', 'Own 12 heroes.', 'heroes_owned', 12, R(3500, 35, [scroll(1)])),
  q('story', 'heroes25', 'A Small Army of Echoes', 'Own 25 heroes.', 'heroes_owned', 25, R(6000, 40, [scroll(2)])),
  q('story', 'gear6', 'Fully Dressed', 'Equip 6 gear pieces.', 'gear_equipped', 6, R(2000, 15)),
  q('story', 'summon10', 'Ten Pulls Deep', 'Summon 10 times.', 'summons_done', 10, R(2000, 30, [scroll(1, 'premium'), energy(30)])),
];

const achievement: Quest[] = [
  q('achievement', 'wins10', 'Getting Warm', 'Win 10 battles.', 'battles_won', 10, R(1500, 20)),
  q('achievement', 'wins50', 'Hardened Traveller', 'Win 50 battles.', 'battles_won', 50, R(3000, 40, [scroll(1), energy(30)])),
  q('achievement', 'wins200', 'Veteran of the Dusk', 'Win 600 battles.', 'battles_won', 600, R(6000, 50, [scroll(1)])),
  q('achievement', 'wins1000', 'Legend of the Road', 'Win 3000 battles.', 'battles_won', 3000, R(15000, 100, [scroll(2, 'premium')])),
  q('achievement', 'energy200', 'Sparks Fly', 'Spend 200 energy.', 'energy_spent', 200, R(2000, 15)),
  q('achievement', 'energy2000', 'Inexhaustible', 'Spend 8000 energy.', 'energy_spent', 8000, R(10000, 60, [scroll(2, 'premium')])),
  q('achievement', 'summons50', 'Rift Regular', 'Summon 50 times.', 'summons_done', 50, R(5000, 40, [scroll(2, 'premium')])),
  q('achievement', 'summons200', 'Rift Whisperer', 'Summon 200 times.', 'summons_done', 200, R(12000, 80, [scroll(2, 'premium')])),
  q('achievement', 'levels25', 'Student of Fire', 'Level up heroes 25 times.', 'hero_level_up', 25, R(2500, 20)),
  q('achievement', 'levels200', 'Master Trainer', 'Level up heroes 1000 times.', 'hero_level_up', 1000, R(8000, 60, [scroll(2, 'premium')])),
  q('achievement', 'heroes50', 'Half a Hundred Echoes', 'Own 50 heroes.', 'heroes_owned', 50, R(10000, 60, [scroll(2, 'premium')])),
  q('achievement', 'heroes100', 'Echo Archivist', 'Own 100 heroes.', 'heroes_owned', 100, R(25000, 120, [scroll(5, 'premium')])),
  q('achievement', 'gear24', 'Armoured to the Teeth', 'Equip 24 gear pieces.', 'gear_equipped', 24, R(6000, 40)),
  q('achievement', 'login7', 'Hearth Keeper', 'Log in on 7 different days.', 'login_days', 7, R(3000, 40, [scroll(1)])),
  q('achievement', 'login30', 'Eternal Flame', 'Log in on 30 different days.', 'login_days', 30, R(12000, 100, [scroll(2, 'premium')])),
  q('achievement', 'gold10k', 'Mind the Purse', 'Spend 10,000 gold.', 'gold_spent', 10000, R(3000, 20)),
  q('achievement', 'gold200k', 'Lavish Lantern-Bearer', 'Spend 200,000 gold.', 'gold_spent', 200000, R(15000, 80, [scroll(2, 'premium')])),
  q('achievement', 'shop10', 'Regular Customer', 'Visit the shop 10 times.', 'shop_visits', 10, R(2000, 15)),
  q('achievement', 'bosses12', 'Bane of Kings', 'Defeat 12 bosses.', 'bosses_defeated', 12, R(10000, 80, [scroll(2, 'premium')])),
  q('achievement', 'stages120', 'Tireless', 'Win 600 stage battles in total.', 'stages_cleared', 600, R(8000, 50, [scroll(1, 'premium')])),
];

export const quests: Quest[] = [...daily, ...story, ...achievement];
