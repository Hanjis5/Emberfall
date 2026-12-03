import type { Effect, HeroArt, HeroDef, Rarity, Role, Element, Skill, Stats, Target } from '../../core/types';

const PREFIX = 'hc_';
const FACTION = 'hollow_court' as const;
const PAL = ['#6b4bb0', '#1a1228', '#e86ad0'] as const;
const SEED0 = 3001;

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

export const hollowCourtHeroes: HeroDef[] = [
  // ---- common (10) ----
  hero('Pennywick Pocketless', 'Relieved of Everything, Including Pockets', 'umbra', 'striker', 'common', [930, 96, 62, 110, 18, 64, 16, 20], ['mask', 'slit', 'dagger', 'stitched empty pockets'],
    'Pennywick steals so fast he often returns items before the victim notices. The Court calls it "customer service".',
    [['Pickpocket Jab', 0, 'enemy', [D(1.0)]], ['Borrowed Blade', 3, 'enemy', [D(1.5), M(-15)]]]),
  hero('Madame Quillon', 'Fan Dancer of Small Cuts', 'tide', 'striker', 'common', [950, 98, 64, 104, 16, 66, 18, 14], ['mask', 'round', 'dagger', 'folded blade-fan'],
    'Madame Quillon curtsies before every duel and apologizes after, but only for the mess. Her fan is sharper than her wit, and that is saying something.',
    [['Fan Slash', 0, 'enemy', [D(1.0)]], ['Curtsy of Cuts', 3, 'enemy', [D(1.3), T('bleed', 2, 70), T('weaken', 2, 50)]]]),
  hero('Tickwarden Bolt', 'Wound Up and Unwilling to Unwind', 'umbra', 'warden', 'common', [1170, 72, 87, 91, 10, 52, 33, 2], ['helm', 'visor', 'axe', 'exposed brass gears'],
    'Bolt is a suit of armor powered by a very stubborn spring. He must be wound by someone who can tolerate the lecture.',
    [['Gear Grind', 0, 'enemy', [D(1.0)]], ['Wind-Up Stance', 3, 'self', [T('def_up', 2), T('taunt', 2), M(25)]]]),
  hero('Porter Grimsby', 'Doorman of the Last Ballroom', 'tide', 'warden', 'common', [1150, 75, 85, 93, 11, 51, 36, 7], ['crest', 'closed', 'spear', 'ring of rusted keys'],
    'Grimsby has refused entry to monsters, rumours and one very persistent duke. He is tired but his hinges are fine.',
    [['Parlor Door Slam', 0, 'enemy', [D(0.95)]], ['Locked Out', 4, 'enemy', [D(1.2), T('silence', 2, 80)]]]),
  hero('Odalie Whispermask', 'Speaks Only in Footnotes', 'umbra', 'mystic', 'common', [1000, 92, 64, 99, 13, 58, 31, 26], ['mask', 'glow', 'tome', 'porcelain mask with stitched lips'],
    'Odalie hasn\'t spoken aloud since the coronation, which was a long time ago. Her spells are very, very quiet.',
    [['Murmur Barb', 0, 'enemy', [D(0.95)]], ['Mute Spell', 3, 'enemy', [D(1.3), T('silence', 2, 90)]]]),
  hero('Hettie Hourglass', 'Time Flows Slightly Around Her', 'tide', 'mystic', 'common', [1030, 90, 66, 102, 12, 56, 27, 24], ['hood', 'round', 'orb', 'hourglass with falling pearls'],
    'Hettie is perpetually five minutes late and ten years early. She insists the clocks are lying.',
    [['Sand Flick', 0, 'enemy', [D(0.9)]], ['Time Slip', 4, 'all_enemies', [D(0.7), M(-20)]]]),
  hero('Sable Quill', 'The Silent Nib', 'umbra', 'ranger', 'common', [940, 96, 64, 109, 18, 61, 19, 22], ['hood', 'slit', 'bow', 'ink-black quill arrows'],
    'Sable writes tax notices with the same hand that shoots arrows. The paperwork hurts more.',
    [['Quiet Bolt', 0, 'enemy', [D(1.0)]], ['Marked for Taxes', 3, 'enemy', [D(1.2), T('mark', 3)]]]),
  hero('Tolliver Clockbow', 'Wound Tight, Fires Tighter', 'umbra', 'ranger', 'common', [920, 100, 62, 112, 19, 62, 15, 27], ['crest', 'visor', 'bow', 'ratcheting brass crossbow'],
    'Tolliver can fire twelve bolts before breakfast and has never once been on time for it. The crossbow has its own opinions.',
    [['Spring Shot', 0, 'enemy', [D(1.0)]], ['Ratchet Barrage', 3, 'random_enemies', [D(0.55, 4), M(-8)]]]),
  hero('Wisp the Candlemaid', 'Tends Flames That Tend Her Back', 'radiant', 'support', 'common', [1070, 76, 72, 110, 10, 50, 35, 10], ['hood', 'round', 'staff', 'beeswax candle halo'],
    'Wisp has dusted the same candles for three centuries and refuses to let any die. She is rather fond of the ghosts who haunt them.',
    [['Snuff Pat', 0, 'enemy', [D(0.8)]], ['Warm Wax', 3, 'lowest_hp_ally', [H(1.5), CL]]]),
  hero('Sir Mourne the Footman', 'Always Fashionably Dead', 'umbra', 'support', 'common', [1050, 78, 70, 113, 11, 52, 32, 14], ['mask', 'closed', 'staff', 'silver serving tray'],
    'Mourne serves tea to ghosts and ghosts to tea. His timing is impeccable, though his heartbeat is not.',
    [['Silver Tray Tap', 0, 'enemy', [D(0.8)]], ['Fashionably Late', 4, 'all_allies', [M(30), T('spd_up', 2)]]]),
  // ---- uncommon (7) ----
  hero('Chamberlain Brass', 'Keeper of Protocol and Grudges', 'umbra', 'warden', 'uncommon', [1160, 76, 89, 91, 11, 53, 37, 5], ['crown', 'visor', 'sword', 'brass chain of office'],
    'Chamberlain Brass has read every rule in the Court and invented several more. He enforces them with a very heavy ledger.',
    [['Ledger Slam', 0, 'enemy', [D(1.0)]], ['Protocol Seven', 3, 'self', [T('taunt', 2), T('shield', 2)]], ['Overdue Fine', 4, 'enemy', [D(1.4), T('mark', 2), M(-15)]]]),
  hero('Sieur Vesper', 'Duelist Who Died Politely', 'tide', 'striker', 'uncommon', [940, 100, 64, 108, 18, 67, 19, 20], ['helm', 'glow', 'sword', 'translucent rapier and ruff'],
    'Sieur Vesper lost a duel centuries ago and has been demanding a rematch ever since. His opponent\'s great-grandchildren are very tired.',
    [['Phantom Riposte', 0, 'enemy', [D(1.05)]], ['Hollow Lunge', 3, 'enemy', [D(1.6), LS(20)]], ['Encore of Steel', 4, 'enemy', [D(1.0, 3), T('silence', 1, 60)]]]),
  hero('Lilt the Maskbreaker', 'Grin Cleaver, Rumour Collector', 'gale', 'striker', 'uncommon', [960, 98, 66, 106, 17, 65, 21, 18], ['mask', 'slit', 'axe', 'cracked laughing mask'],
    'Lilt rips masks off nobles for fun and sells the faces back to the highest bidder. The faces rarely thank him.',
    [['Grin Cleaver', 0, 'enemy', [D(1.0)]], ['Unmasking', 3, 'enemy', [D(1.4), DP, T('weaken', 2, 80)]], ['Curtain Call', 4, 'lowest_hp_enemy', [D(2.0), T('mark', 2)]]]),
  hero('Madame Vexmirror', 'Seer of Cracked Glass', 'umbra', 'mystic', 'uncommon', [1030, 96, 66, 100, 13, 59, 32, 28], ['hood', 'glow', 'orb', 'shattered hand mirror'],
    'Madame Vexmirror reads fortunes in broken mirrors and charges seven times the price. She says the extra six are for the bad luck.',
    [['Reflected Glare', 0, 'enemy', [D(0.95)]], ['Doubled Doubt', 3, 'all_enemies', [D(0.7), T('weaken', 2, 70)]], ['Seven Years\' Bad Luck', 4, 'enemy', [D(1.6), T('silence', 2, 70), M(-20)]]]),
  hero('Moll Tidewraith', 'Drowned at the Ball, Still Dancing', 'tide', 'mystic', 'uncommon', [1050, 97, 68, 103, 14, 60, 30, 29], ['wild', 'glow', 'staff', 'dripping ballgown of seaweed'],
    'Moll drowned during a very enthusiastic waltz. She leaves puddles in every room and has never apologized.',
    [['Drip of Dread', 0, 'enemy', [D(1.0)]], ['Drowning Waltz', 3, 'all_enemies', [D(0.8), T('spd_down', 2, 80)]], ['Undertow Hex', 4, 'enemy', [D(1.5), T('freeze', 1, 45), M(-15)]]]),
  hero('Pell Gearshot', 'Court Artillerist, Barely Licensed', 'umbra', 'ranger', 'uncommon', [970, 100, 66, 111, 19, 64, 20, 25], ['helm', 'visor', 'bow', 'cog-studded slingbow'],
    'Pell designed a ballista in the shape of a violin and none of the audience survived the concert. Critical acclaim, technically.',
    [['Cog Pellet', 0, 'enemy', [D(1.0)]], ['Overwound Shot', 3, 'enemy', [D(1.7), T('bleed', 2, 60)]], ['Tick Tock Tombstone', 4, 'enemy', [D(1.3), T('mark', 3), T('spd_down', 2, 60)]]]),
  hero('Prompter Dill', 'Whispers From the Wings', 'tide', 'support', 'uncommon', [1090, 80, 76, 112, 11, 53, 37, 12], ['hood', 'round', 'tome', 'dog-eared script and spectral spotlight'],
    'Dill whispers the correct lines to anyone on the verge of a mistake. He has never been thanked, and has an excellent memory.',
    [['Cue Card Tap', 0, 'enemy', [D(0.85)]], ['Stage Whisper', 3, 'all_allies', [T('atk_up', 2), CL]], ['Curtain Cover', 4, 'lowest_hp_ally', [H(1.8), T('invulnerable', 1)]]]),
  // ---- rare (5) ----
  hero('Ser Hollis Gatecrest', 'The Door That Remembers Its Hinges', 'umbra', 'warden', 'rare', [1200, 76, 90, 92, 12, 55, 40, 8], ['helm', 'visor', 'axe', 'iron gate-crest and padlocks'],
    'Ser Hollis guards a door nobody has opened in eight centuries and refuses to say what is behind it. Possibly nothing; possibly the king\'s name.',
    [['Keyhole Bash', 0, 'enemy', [D(1.0)]], ['Lockdown Edict', 4, 'self', [T('taunt', 3), T('def_up', 3), T('shield', 3)]], ['Rusted Hinge Sweep', 3, 'all_enemies', [D(0.9, 1, 'def'), T('silence', 1, 60)]],
      ['Unforgotten Oath', 0, 'self', [T('shield', 2), H(0.3, 'hp')], 'on_low_hp']]),
  hero('Sabine Nightfall', 'The Nightingale Who Sings at Locks', 'umbra', 'striker', 'rare', [960, 100, 66, 114, 20, 70, 21, 26], ['mask', 'slit', 'dagger', 'nightingale feather domino mask'],
    'Sabine stole a crown, a throne, and a duchy before breakfast, and gave them all back out of boredom. Nobody has been able to prove it.',
    [['Silent Slice', 0, 'enemy', [D(1.1)]], ['Cat Burglary', 3, 'enemy', [D(1.9), M(-25), T('mark', 2)]], ['Heist of Heartbeats', 4, 'enemy', [D(1.6), LS(40), DP]],
      ['Light Fingers', 0, 'self', [M(40)], 'on_kill']]),
  hero('Horatia Tickwell', 'Archmage of Pocket Watches', 'tide', 'mystic', 'rare', [1050, 99, 68, 101, 15, 62, 36, 30], ['hood', 'glow', 'orb', 'orbiting pocket watches'],
    'Horatia has ticked off every clock in the Court by being right too often. She runs a tight schedule and a looser relationship with causality.',
    [['Second Hand Sting', 0, 'enemy', [D(1.0)]], ['Stopped Clock', 4, 'all_enemies', [D(0.9), T('freeze', 1, 50), M(-30)]], ['Borrowed Minute', 3, 'enemy', [D(1.4), T('silence', 2)]],
      ['Overtime', 0, 'self', [M(10)], 'on_turn_start']]),
  hero('The Nameless Understudy', 'Plays Every Part, Cast in None', 'umbra', 'ranger', 'rare', [990, 101, 68, 115, 20, 67, 22, 28], ['mask', 'closed', 'bow', 'blank white mask with sewn smile'],
    'Nobody remembers hiring the Understudy, but they know every line and every weak spot. Their name is a blank space in the program.',
    [['Anonymous Shot', 0, 'enemy', [D(1.1)]], ['Third Act Volley', 3, 'random_enemies', [D(0.6, 5)]], ['Dead Drop', 4, 'enemy', [D(2.0), T('mark', 3)]],
      ['Face in the Crowd', 0, 'self', [T('atk_up', 2)], 'on_kill']]),
  hero('Countess Ormolu Dusk', 'Hostess of Gossip and Mending', 'tide', 'support', 'rare', [1100, 82, 78, 112, 12, 54, 40, 14], ['crown', 'round', 'staff', 'gilded fan and teacups'],
    'The Countess serves tea, scandal and remedies in that order. Her salon is the only place in the Court where nobody dies, mostly.',
    [['Fan Flutter', 0, 'enemy', [D(0.85)]], ['Salon of Mending', 3, 'all_allies', [H(0.9), CL]], ['Poisoned Gossip', 4, 'all_allies', [M(35), T('def_up', 2)]],
      ['Receiving Line', 0, 'all_allies', [T('shield', 1)], 'battle_start']]),
  // ---- ultra rare (2) ----
  hero('Seneschal Ormund Nil', 'Keeper of the Forgotten Name', 'umbra', 'mystic', 'ultra_rare', [1080, 100, 70, 104, 16, 66, 38, 30], ['crown', 'glow', 'tome', 'unreadable ledger with blank pages'],
    'Ormund keeps the one book that contains the Regent\'s true name and has lost the page. He is very sorry; the Regent less so.',
    [['Footnote of Ruin', 0, 'enemy', [D(1.1)]], ['Redacted', 3, 'enemy', [D(1.8), T('silence', 3), DP]], ['Erase From the Ledger', 5, 'all_enemies', [D(2.2), T('silence', 2), T('mark', 3), M(-50)]],
      ['Perfect Recall', 0, 'all_allies', [T('atk_up', 2)], 'battle_start']]),
  hero('Duchess Mirelle Vesperine', 'Last Lullaby of the Ballroom', 'tide', 'support', 'ultra_rare', [1130, 82, 78, 114, 12, 55, 40, 15], ['halo', 'closed', 'orb', 'pearl-lit ghostly gown'],
    'Mirelle still hums the waltz that ended the last ball, and the dead tend to sway along. She promises not to be late for the encore.',
    [['Lullaby Hum', 0, 'enemy', [D(0.9)]], ['Waltz Between Worlds', 3, 'all_allies', [H(1.0), CL, M(25)]], ['Encore Beyond the Grave', 5, 'all_allies', [RV(50), H(1.2), T('invulnerable', 1)]],
      ['Ghostly Grace', 0, 'all_allies', [M(30)], 'on_ally_death']]),
];
