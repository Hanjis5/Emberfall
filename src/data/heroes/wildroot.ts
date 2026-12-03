import type { Effect, HeroArt, HeroDef, Rarity, Role, Element, Skill, Stats, Target } from '../../core/types';

const PREFIX = 'wr_';
const FACTION = 'wildroot' as const;
const PAL = ['#3f9a4a', '#1b2e1a', '#d6e86a'] as const;
const SEED0 = 2001;

// ---- local builders (stats scale by rarity; descriptions are generated from effects so they never drift) ----
const RM: Record<Rarity, number> = { common: 1, uncommon: 1.1, rare: 1.22, ultra_rare: 1.4 };
const D = (mult: number, hits?: number, scale?: 'atk' | 'hp' | 'def'): Effect => ({ kind: 'damage', mult, ...(hits ? { hits } : {}), ...(scale ? { scale } : {}) });
const T = (status: Extract<Effect, { kind: 'status' }>['status'], turns: number, pct = 100): Effect => ({ kind: 'status', status, turns, chance: pct });
const H = (mult: number, scale?: 'atk' | 'hp'): Effect => ({ kind: 'heal', mult, ...(scale ? { scale } : {}) });
const M = (amount: number): Effect => ({ kind: 'meter', amount });
const LS = (pct: number): Effect => ({ kind: 'lifesteal', pct });
const RV = (hpPct: number): Effect => ({ kind: 'revive', hpPct });
const CL: Effect = { kind: 'cleanse' };
const DP: Effect = { kind: 'dispel' };

const WHO: Record<Target, string> = { enemy: 'an enemy', all_enemies: 'all enemies', lowest_hp_enemy: 'the lowest-HP enemy', random_enemies: 'random enemies', self: 'self', ally: 'an ally', all_allies: 'all allies', lowest_hp_ally: 'the lowest-HP ally' };
const SC = { atk: 'ATK', hp: 'max HP', def: 'DEF' };
const BUFF = new Set(['atk_up', 'def_up', 'spd_up', 'shield', 'regen', 'taunt', 'invulnerable']);
const TRIG: Record<string, string> = { battle_start: 'at battle start', on_hit: 'when hit', on_kill: 'on kill', on_turn_start: 'at turn start', on_ally_death: 'when an ally falls', on_low_hp: 'when HP is low' };
const pc = (n: number) => `${Math.round(n * 100)}%`;
function say(e: Effect): string {
  switch (e.kind) {
    case 'damage': return `deals ${pc(e.mult)} ${SC[e.scale ?? 'atk']} damage${e.hits && e.hits > 1 ? ` in ${e.hits} hits` : ''}`;
    case 'heal': return `heals ${pc(e.mult)} of ${SC[e.scale ?? 'atk']}`;
    case 'status': return `${e.chance < 100 ? `${e.chance}% chance to ` : ''}${BUFF.has(e.status) ? 'grant' : 'inflict'} ${e.status.replace('_', ' ')} for ${e.turns} turn${e.turns > 1 ? 's' : ''}`;
    case 'cleanse': return 'cleanses debuffs';
    case 'dispel': return 'dispels buffs';
    case 'meter': return e.amount > 0 ? `pushes turn meter by ${e.amount}%` : `pulls turn meter by ${-e.amount}%`;
    case 'lifesteal': return `heals the caster for ${e.pct}% of damage dealt`;
    case 'revive': return `revives fallen allies at ${e.hpPct}% HP`;
  }
}

// [name, cooldown, target, effects, passiveTrigger?]
type SK = [string, number, Target, Effect[], Skill['passiveTrigger']?];
type ArtSpec = [HeroArt['silhouette'], HeroArt['eyes'], HeroArt['weapon'], string];
type StatSpec = [hp: number, atk: number, def: number, spd: number, critRate: number, critDmg: number, res: number, acc: number];

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => clamp(v + amt));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

let nextSeed = SEED0;
function hero(name: string, title: string, element: Element, role: Role, rarity: Rarity, s: StatSpec, a: ArtSpec, lore: string, skills: SK[]): HeroDef {
  const id = PREFIX + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const seed = nextSeed++;
  const m = RM[rarity];
  const base: Stats = { hp: Math.round(s[0] * m), atk: Math.round(s[1] * m), def: Math.round(s[2] * m), spd: s[3], critRate: s[4], critDmg: s[5], res: s[6], acc: s[7] };
  const k = ((seed * 7) % 9) - 4; // per-hero shade offset around the faction palette
  const palette: [string, string, string] = [shade(PAL[0], k * 7), shade(PAL[1], k * 3), shade(PAL[2], -k * 6)];
  const built: Skill[] = skills.map(([n, cooldown, target, effects, trig], i) => {
    const desc = trig ? `Passive (${TRIG[trig]}): ${effects.map(say).join('; ')}.` : `Targets ${WHO[target]}: ${effects.map(say).join('; ')}.`;
    const sk: Skill = { id: `${id}_s${i + 1}`, name: n, desc, cooldown, target, effects };
    if (trig) { sk.passive = true; sk.passiveTrigger = trig; }
    return sk;
  });
  return { id, name, title, faction: FACTION, element, role, rarity, base, skills: built, art: { seed, palette, silhouette: a[0], eyes: a[1], motif: a[3], weapon: a[2] }, lore };
}

export const wildrootHeroes: HeroDef[] = [
  // ---- common (10) ----
  hero('Mossback Gus', 'The Walking Hillock', 'verdant', 'warden', 'common', [1180, 70, 88, 90, 10, 50, 34, 0], ['wild', 'closed', 'axe', 'moss-covered tortoise shell'],
    'Gus has not moved in three seasons and has been mistaken for a hill twice. He is very good at standing between you and a problem.',
    [['Shell Bump', 0, 'enemy', [D(1.0)]], ['Moss Cuddle', 3, 'self', [T('taunt', 2), T('regen', 3)]]]),
  hero('Pia Bramblehide', 'Quills for Hire', 'gale', 'warden', 'common', [1120, 74, 84, 94, 11, 52, 30, 6], ['crest', 'slit', 'spear', 'fanned hedgehog quills'],
    'Pia offers free hugs, terms and conditions apply. The conditions are mostly about quills.',
    [['Quill Slap', 0, 'enemy', [D(0.9), T('bleed', 2, 30)]], ['Prickly Retort', 3, 'enemy', [D(1.3), T('weaken', 2, 70)]]]),
  hero('Fenn Quickpaw', 'Late for Everything Else', 'gale', 'striker', 'common', [920, 96, 62, 108, 18, 64, 16, 18], ['wild', 'slit', 'dagger', 'blurred fox tail'],
    'Fenn once outran his own shadow and spent a week apologizing to it. He still steals the last berry, but he steals it politely.',
    [['Scamper Nip', 0, 'enemy', [D(1.0)]], ['Burrow Ambush', 3, 'enemy', [D(1.6), T('bleed', 2, 60)]]]),
  hero('Olla Rootbreaker', 'Stump Enthusiast', 'verdant', 'striker', 'common', [980, 99, 66, 100, 15, 68, 20, 12], ['horns', 'round', 'axe', 'splintered stump hammer'],
    'Olla believes every problem is a stump in disguise. So far the theory holds up better than anyone expected.',
    [['Stump Swing', 0, 'enemy', [D(1.05)]], ['Timber!', 4, 'lowest_hp_enemy', [D(1.9), LS(25)]]]),
  hero('Mim the Spore Sage', 'Please Do Not Inhale', 'verdant', 'mystic', 'common', [1010, 90, 64, 98, 12, 56, 32, 24], ['hood', 'glow', 'staff', 'drifting mushroom spores'],
    'Mim speaks softly, mostly because loud words disturb the spores. Her tea is legendary and has a warning label.',
    [['Puff Poke', 0, 'enemy', [D(0.9), T('poison', 2, 30)]], ['Sneezing Cloud', 3, 'all_enemies', [D(0.7), T('poison', 3, 50)]]]),
  hero('Tuk Gale-Whisperer', 'Talks to Drafts', 'gale', 'mystic', 'common', [1040, 94, 68, 102, 14, 60, 28, 28], ['hood', 'closed', 'orb', 'ribbons of captured wind'],
    'Tuk claims the wind gossips. Nobody believes her until the wind reveals who ate the festival cake.',
    [['Breeze Nudge', 0, 'enemy', [D(0.95)]], ['Hush Gust', 4, 'all_enemies', [D(0.6), T('silence', 1, 50), M(-10)]]]),
  hero('Tess Thistle', 'Prickly by Trade', 'verdant', 'ranger', 'common', [950, 94, 64, 108, 17, 60, 18, 20], ['crest', 'round', 'bow', 'purple thistle fletching'],
    'Tess fires burrs from a hollow reed and has never been scolded for littering, because burrs are biodegradable.',
    [['Thistle Flick', 0, 'enemy', [D(1.0)]], ['Burr Volley', 3, 'random_enemies', [D(0.6, 4), T('spd_down', 2, 40)]]]),
  hero('Lark Windpiper', 'Whistles Before Warning', 'gale', 'ranger', 'common', [930, 98, 62, 114, 19, 62, 15, 26], ['wild', 'slit', 'bow', 'feathered pipe quiver'],
    'Lark plays one very specific whistle that means incoming. The enemy has learned it too, and it has not helped them.',
    [['Pin Feather', 0, 'enemy', [D(1.0)]], ['Dive Whistle', 3, 'enemy', [D(1.5), M(-20)]]]),
  hero('Nan Dewdrop', 'Kettle-Keeper of the Glade', 'verdant', 'support', 'common', [1090, 74, 74, 108, 10, 50, 36, 8], ['hood', 'round', 'staff', 'glinting dewdrops'],
    'Nan collects morning dew in teacups and swears it cures everything except bad manners.',
    [['Dew Dab', 0, 'enemy', [D(0.8)]], ['Morning Dew', 3, 'lowest_hp_ally', [H(1.6), T('regen', 2)]]]),
  hero('Pip Pollen', 'Achoo of Destiny', 'gale', 'support', 'common', [1030, 78, 70, 114, 12, 52, 30, 12], ['wild', 'round', 'orb', 'golden pollen cloud'],
    'Pip sneezes pollen that makes allies feel invincible. Allergies are a battlefield hazard on both sides.',
    [['Pollen Bop', 0, 'enemy', [D(0.8)]], ['Sneeze of Vigor', 4, 'all_allies', [T('atk_up', 2), M(15)]]]),
  // ---- uncommon (7) ----
  hero('Brann Oakenshield', 'Door of the Old Wood', 'verdant', 'warden', 'uncommon', [1170, 76, 89, 92, 11, 54, 38, 6], ['helm', 'visor', 'axe', 'acorn-cap helm'],
    'Brann is an oak that decided it wanted to be a knight. The woods insist he is still a very short tree.',
    [['Acorn Cap Bash', 0, 'enemy', [D(1.0)]], ['Hollow Log Bulwark', 3, 'self', [T('shield', 2), T('def_up', 2), T('taunt', 2)]], ['Rooted Wallop', 4, 'enemy', [D(1.4), T('stun', 1, 40)]]]),
  hero('Sedge Marrowvine', 'The Hug That Never Ends', 'verdant', 'striker', 'uncommon', [960, 97, 66, 104, 16, 66, 22, 16], ['wild', 'glow', 'spear', 'coiling strangler vines'],
    'Sedge grew up in a thicket that mistook her for fertilizer and took it personally. She returns the favour in vines.',
    [['Lash', 0, 'enemy', [D(1.0)]], ['Strangle Tangle', 3, 'enemy', [D(1.3), T('spd_down', 2), M(-15)]], ['Sap Siphon', 4, 'enemy', [D(1.6), LS(40)]]]),
  hero('Rhea Skyfang', 'Dinner Arrives From Above', 'gale', 'striker', 'uncommon', [930, 100, 64, 110, 19, 66, 17, 22], ['horns', 'slit', 'dagger', 'hawk talons and wind scars'],
    'Rhea hunts from the thermals and files every kill under "aerial logistics". The deer remain unconvinced.',
    [['Talon Rake', 0, 'enemy', [D(1.05)]], ['Updraft Rend', 3, 'enemy', [D(1.5), T('bleed', 3, 70)]], ['Gale Frenzy', 4, 'random_enemies', [D(0.8, 3), LS(15)]]]),
  hero('Wend the Lichen Oracle', 'Slow Prophecies, Reliable Results', 'verdant', 'mystic', 'uncommon', [1030, 95, 66, 97, 13, 58, 33, 27], ['hood', 'closed', 'tome', 'grey-green lichen beard'],
    'Wend predicts the future at the speed lichen grows. His forecasts are accurate by the time anyone needs them.',
    [['Lichen Lance', 0, 'enemy', [D(0.95)]], ['Creeping Blight', 3, 'all_enemies', [D(0.8), T('poison', 3, 80)]], ['Wither Whisper', 4, 'enemy', [D(1.4), DP, T('silence', 2, 60)]]]),
  hero('Ilex Stormbark', 'Struck Twice, Learned Nothing', 'tide', 'mystic', 'uncommon', [1050, 99, 68, 101, 14, 61, 29, 30], ['crest', 'glow', 'staff', 'lightning-split bark'],
    'Ilex was hit by lightning twice and decided the sky was simply flirting. He now returns the favour with enthusiasm.',
    [['Static Twig', 0, 'enemy', [D(1.0)]], ['Squall Shackle', 3, 'all_enemies', [D(0.7), T('spd_down', 2, 70)]], ['Lightning Rod Lullaby', 4, 'enemy', [D(1.7), T('stun', 1, 35)]]]),
  hero('Marten Hollowlog', 'Shoots From the Inside of a Tree', 'verdant', 'ranger', 'uncommon', [980, 99, 66, 112, 18, 63, 20, 24], ['wild', 'round', 'bow', 'mushroom-capped hollow log'],
    'Marten lives in a log, fires from a log and, on bad days, is rolled around in a log. He insists it is a fortress.',
    [['Mushroom Mortar', 0, 'enemy', [D(1.0)]], ['Spore Dart', 3, 'enemy', [D(1.3), T('poison', 3, 80)]], ['Rapid Fletch', 4, 'random_enemies', [D(0.7, 4), M(-10)]]]),
  hero('Briar the Kettle Mother', 'Soup Is a Life Choice', 'verdant', 'support', 'uncommon', [1100, 78, 77, 110, 11, 52, 38, 12], ['hood', 'round', 'staff', 'steaming iron cauldron'],
    'Briar has fed three generations of Wildroot and diagnoses every wound as "needs more broth". She is correct more often than the healers admit.',
    [['Ladle Tap', 0, 'enemy', [D(0.85)]], ['Stewpot Remedy', 3, 'all_allies', [H(0.8), CL]], ['Second Helping', 4, 'lowest_hp_ally', [H(2.2), T('shield', 2)]]]),
  // ---- rare (5) ----
  hero('Elder Oru Barkskin', 'Oldest Opinion in the Forest', 'verdant', 'warden', 'rare', [1200, 76, 90, 91, 12, 55, 40, 8], ['crown', 'closed', 'axe', 'ringed ancient trunk'],
    'Oru remembers when the forest was a seedling and has never let it forget. Even the thorns stand up when he enters.',
    [['Ancient Knock', 0, 'enemy', [D(1.0)]], ['Rooted Decree', 4, 'self', [T('taunt', 3), T('shield', 3), T('regen', 3)]], ['Splinter Backlash', 3, 'all_enemies', [D(0.9, 1, 'def'), T('bleed', 2, 50)]],
      ['Bark Armor', 0, 'self', [T('def_up', 1, 35)], 'on_hit']]),
  hero('Ravenna Windtalon', 'Queen of the Cold Updraft', 'gale', 'striker', 'rare', [970, 100, 66, 112, 20, 70, 20, 25], ['horns', 'slit', 'spear', 'storm-grey wing mantle'],
    'Ravenna rules a cliff-top roost and charges rent in shiny objects. Trespassers pay in feathers.',
    [['Cutting Gust', 0, 'enemy', [D(1.1)]], ['Hurricane Pounce', 3, 'enemy', [D(2.0), M(-25)]], ['Nest Raider', 4, 'lowest_hp_enemy', [D(1.8), LS(30), T('bleed', 2)]],
      ['Predator\'s Patience', 0, 'self', [M(50)], 'on_kill']]),
  hero('Mycelia the Net-Weaver', 'Everyone Is Connected, Sadly', 'verdant', 'mystic', 'rare', [1050, 98, 68, 100, 15, 62, 36, 30], ['hood', 'glow', 'orb', 'glowing fungal threads'],
    'Mycelia hears every conversation in the forest through the roots and has opinions on all of them. Gossip travels faster than gale.',
    [['Thread Prick', 0, 'enemy', [D(1.0), T('poison', 2, 30)]], ['Underground Network', 3, 'all_enemies', [D(0.9), T('poison', 3, 70), T('weaken', 2, 40)]], ['Fruiting Body', 4, 'enemy', [D(1.5), T('silence', 2)]],
      ['Mycelial Link', 0, 'all_allies', [T('regen', 2)], 'battle_start']]),
  hero('Fernwick Dapple', 'Archer Without Eyes, Not Without Opinions', 'gale', 'ranger', 'rare', [990, 100, 68, 114, 20, 66, 22, 28], ['wild', 'closed', 'bow', 'dappled fawn-fur cloak'],
    'Fernwick shoots by sound alone and gets slightly offended when told to aim. He has never missed anyone who coughed.',
    [['Blind Shot', 0, 'enemy', [D(1.1)]], ['Rain of Needles', 3, 'random_enemies', [D(0.65, 5)]], ['Hush Arrow', 4, 'enemy', [D(1.7), T('mark', 3), T('silence', 1, 50)]],
      ['Eagle Instinct', 0, 'self', [T('spd_up', 2)], 'battle_start']]),
  hero('Lady Petalune', 'Seed-Mother of the Quiet Bloom', 'radiant', 'support', 'rare', [1100, 80, 78, 113, 12, 54, 40, 14], ['halo', 'round', 'staff', 'moon-white petals'],
    'Petalune plants a seed for every fallen friend and has quite the garden. She whispers that the moon is a seed, too.',
    [['Petal Pat', 0, 'enemy', [D(0.85)]], ['Bloom Burst', 3, 'all_allies', [H(1.0), T('regen', 3)]], ['Thorn Blessing', 4, 'all_allies', [CL, T('def_up', 2), T('atk_up', 2), M(20)]],
      ['Last Seed', 0, 'self', [H(1.5)], 'on_low_hp']]),
  // ---- ultra rare (2) ----
  hero('Grandmother Yggra', 'The Root That Remembers', 'verdant', 'support', 'ultra_rare', [1120, 80, 76, 112, 12, 55, 40, 15], ['crown', 'glow', 'staff', 'colossal glowing roots'],
    'Yggra is older than the Dusk and still complains the Ember was too bright. When a friend falls, the roots simply pull them back up.',
    [['Gnarled Blessing', 0, 'enemy', [D(0.9), T('poison', 2, 30)]], ['Sap of Ages', 3, 'all_allies', [H(1.2), CL, T('regen', 3)]], ['Rebirth Canopy', 5, 'all_allies', [RV(40), H(1.5), T('shield', 2)]],
      ['Evergreen Vow', 0, 'all_allies', [T('regen', 3)], 'on_ally_death']]),
  hero('Veyra Moonhowl', 'Gale-Mother of the Hundred Wolves', 'gale', 'striker', 'ultra_rare', [960, 100, 66, 115, 20, 70, 25, 30], ['wild', 'glow', 'spear', 'silver wolf pelt streaming in wind'],
    'Veyra leads a pack that includes three actual wolves and many confused sheep. She howls at the dark just to remind it who is boss.',
    [['Pack Rend', 0, 'enemy', [D(1.1)]], ['Pounce of Seven Winds', 3, 'enemy', [D(2.2), LS(30), T('bleed', 3)]], ['Moonless Stampede', 5, 'all_enemies', [D(2.0), T('spd_down', 2), M(-30)]],
      ['Alpha\'s Call', 0, 'all_allies', [T('spd_up', 2)], 'battle_start']]),
];
