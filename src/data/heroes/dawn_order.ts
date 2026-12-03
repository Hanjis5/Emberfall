import type { HeroDef, Skill, Effect, Target, Rarity, Element, Role, HeroArt, Stats } from '../../core/types';

// ---- helpers (local to this file) ----
const D = (mult: number, o: { scale?: 'atk' | 'hp' | 'def'; hits?: number; ignoreDef?: number } = {}): Effect => ({ kind: 'damage', mult, ...o, ...(o.ignoreDef !== undefined ? { ignoreDef: Math.round(o.ignoreDef * 100) } : {}) });
const H = (mult: number, scale: 'atk' | 'hp' = 'atk'): Effect => ({ kind: 'heal', mult, scale });
const S = (status: import('../../core/types').StatusId, turns: number, chance: number, power?: number): Effect =>
  power === undefined ? { kind: 'status', status, turns, chance: Math.round(chance * 100) } : { kind: 'status', status, turns, chance: Math.round(chance * 100), power };
const CL: Effect = { kind: 'cleanse' };
const DI: Effect = { kind: 'dispel' };
const M = (amount: number): Effect => ({ kind: 'meter', amount });
const LS = (pct: number): Effect => ({ kind: 'lifesteal', pct });
const RV = (hpPct: number): Effect => ({ kind: 'revive', hpPct });

const TARGET_TEXT: Record<Target, string> = {
  enemy: 'one enemy', all_enemies: 'all enemies', lowest_hp_enemy: 'the lowest-HP enemy', random_enemies: 'random enemies',
  self: 'self', ally: 'one ally', all_allies: 'all allies', lowest_hp_ally: 'the lowest-HP ally',
};
const pct = (n: number) => `${Math.round(n * 100)}%`;
function phrase(e: Effect): string {
  switch (e.kind) {
    case 'damage': return `deals ${pct(e.mult)} ${(e.scale ?? 'atk').toUpperCase()} damage${e.hits && e.hits > 1 ? ` x${e.hits} hits` : ''}${e.ignoreDef ? ` ignoring ${e.ignoreDef}% DEF` : ''}`;
    case 'heal': return `heals ${pct(e.mult)} of ${(e.scale ?? 'atk').toUpperCase()}`;
    case 'status': return `${e.chance < 100 ? `${e.chance}% chance to apply` : 'applies'} ${e.status.replace('_', ' ')} for ${e.turns} turn${e.turns > 1 ? 's' : ''}${e.power !== undefined ? ` (power ${e.power})` : ''}`;
    case 'cleanse': return 'cleanses debuffs';
    case 'dispel': return 'dispels buffs';
    case 'meter': return e.amount >= 0 ? `pushes turn meter +${e.amount}%` : `pulls turn meter ${e.amount}%`;
    case 'lifesteal': return `heals the user for ${e.pct}% of damage dealt`;
    case 'revive': return `revives fallen allies at ${e.hpPct}% HP`;
  }
}
const TRIG: Record<string, string> = {
  battle_start: 'At battle start', on_hit: 'When hit', on_kill: 'On kill', on_turn_start: 'At turn start',
  on_ally_death: 'When an ally falls', on_low_hp: 'When HP is low',
};
function sk(id: string, name: string, cooldown: number, target: Target, effects: Effect[]): Skill {
  return { id, name, cooldown, target, effects, desc: `Targets ${TARGET_TEXT[target]}: ${effects.map(phrase).join(', ')}.` };
}
function passive(id: string, name: string, trig: NonNullable<Skill['passiveTrigger']>, target: Target, effects: Effect[]): Skill {
  return { id, name, cooldown: 0, target, effects, passive: true, passiveTrigger: trig,
    desc: `${TRIG[trig]} (${TARGET_TEXT[target]}): ${effects.map(phrase).join(', ')}.` };
}

const MULT: Record<Rarity, number> = { common: 1, uncommon: 1.1, rare: 1.22, ultra_rare: 1.4 };
type Raw = [hp: number, atk: number, def: number, spd: number, critRate: number, critDmg: number, res: number, acc: number];
function stats(r: Rarity, [hp, atk, def, spd, critRate, critDmg, res, acc]: Raw): Stats {
  const m = MULT[r];
  return { hp: Math.round(hp * m), atk: Math.round(atk * m), def: Math.round(def * m), spd, critRate, critDmg, res, acc };
}

// Faction palette #e0b84a / #3a2f14 / #fff3c4, tinted toward a per-hero hue.
const FP = ['#e0b84a', '#3a2f14', '#fff3c4'];
function mix(a: string, b: string, t: number): string {
  const c = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const o = [0, 1, 2].map(i => Math.round(c(a, i) + (c(b, i) - c(a, i)) * t).toString(16).padStart(2, '0'));
  return `#${o.join('')}`;
}
const pal = (tint: string, t: number): [string, string, string] => [mix(FP[0], tint, t), mix(FP[1], tint, t * 0.6), mix(FP[2], tint, t * 0.5)];

interface ArtIn { seed: number; tint: string; t: number; silhouette: HeroArt['silhouette']; eyes: HeroArt['eyes']; weapon: HeroArt['weapon']; motif: string }
function hero(id: string, name: string, title: string, element: Element, role: Role, rarity: Rarity, raw: Raw, a: ArtIn, lore: string, skills: Skill[]): HeroDef {
  return {
    id, name, title, faction: 'dawn_order', element, role, rarity, base: stats(rarity, raw), skills, lore,
    art: { seed: a.seed, palette: pal(a.tint, a.t), silhouette: a.silhouette, eyes: a.eyes, weapon: a.weapon, motif: a.motif },
  };
}

export const dawnOrderHeroes: HeroDef[] = [
  // ---------------- COMMON (10) ----------------
  hero('do_sister_pell', 'Sister Pell', 'Keeper of the Heavy Door', 'radiant', 'warden', 'common',
    [1180, 72, 88, 91, 10, 50, 35, 0],
    { seed: 4011, tint: '#c98a3a', t: 0.2, silhouette: 'helm', eyes: 'visor', weapon: 'axe', motif: 'oak door with brass studs' },
    'Pell has opened the monastery door exactly once in thirty years, and only because the knocker was very polite. She says the door is not stuck, merely opinionated.',
    [sk('do_sister_pell_s1', 'Door Slam', 0, 'enemy', [D(0.9, { scale: 'def' })]),
     sk('do_sister_pell_s2', 'Barred for Evensong', 3, 'self', [S('shield', 2, 1, 20), S('taunt', 2, 1)])]),
  hero('do_brother_crumb', 'Brother Crumb', 'Guardian of the Pantry', 'verdant', 'warden', 'common',
    [1150, 75, 85, 92, 11, 50, 32, 0],
    { seed: 4022, tint: '#7a9a3a', t: 0.25, silhouette: 'hood', eyes: 'round', weapon: 'axe', motif: 'crossed ladles over a loaf' },
    'Crumb defends the pantry with a zeal normally reserved for holy relics. The relics are, to be fair, mostly cheese.',
    [sk('do_brother_crumb_s1', 'Ladle Bonk', 0, 'enemy', [D(1.0)]),
     sk('do_brother_crumb_s2', 'Stale Loaf Bulwark', 3, 'all_allies', [S('def_up', 2, 1), H(0.08, 'hp')])]),
  hero('do_tobias_flint', 'Tobias Flint', 'Novice of the Lesser Blade', 'ember', 'striker', 'common',
    [950, 98, 62, 106, 16, 65, 18, 10],
    { seed: 4033, tint: '#d9622b', t: 0.3, silhouette: 'crest', eyes: 'glow', weapon: 'sword', motif: 'tiny spark on a notched blade' },
    'Tobias was promoted to knight after a clerical error nobody has the heart to fix. He has been trying to deserve it ever since, loudly.',
    [sk('do_tobias_flint_s1', 'Eager Slash', 0, 'enemy', [D(1.0)]),
     sk('do_tobias_flint_s2', 'Spark Lunge', 3, 'enemy', [D(1.5), S('burn', 2, 0.6)])]),
  hero('do_ottoline_quickhem', 'Ottoline Quickhem', 'Sprinting Sister', 'radiant', 'striker', 'common',
    [1000, 92, 66, 114, 18, 60, 20, 5],
    { seed: 4044, tint: '#f2d36a', t: 0.25, silhouette: 'hood', eyes: 'round', weapon: 'dagger', motif: 'hem stitched with tiny suns' },
    'Ottoline hitched her robes up for speed years ago and never bothered to let them down. She rings the dawn bell and is back in bed before it stops.',
    [sk('do_ottoline_quickhem_s1', 'Hem Jab', 0, 'enemy', [D(1.0)]),
     sk('do_ottoline_quickhem_s2', 'Trip the Hem', 3, 'enemy', [D(1.2), M(-20)])]),
  hero('do_brother_wick', 'Brother Wick', 'Wax Seer', 'ember', 'mystic', 'common',
    [920, 96, 60, 98, 12, 55, 30, 25],
    { seed: 4055, tint: '#e08a4a', t: 0.3, silhouette: 'hood', eyes: 'closed', weapon: 'staff', motif: 'melting candle crown' },
    'Wick reads the future in dripping candle wax, and the future is usually "more candles needed". His forecasts are vague, but the monastery has never run out of candles.',
    [sk('do_brother_wick_s1', 'Wax Drip', 0, 'enemy', [D(1.0)]),
     sk('do_brother_wick_s2', 'Waxen Whisper', 4, 'enemy', [D(0.8), S('silence', 2, 0.7), S('burn', 3, 0.7)])]),
  hero('do_sister_marrow_gloam', 'Sister Marrow Gloam', 'Vigil-Keeper of Bad Dreams', 'umbra', 'mystic', 'common',
    [930, 94, 64, 97, 13, 55, 34, 28],
    { seed: 4066, tint: '#6b5a8a', t: 0.35, silhouette: 'hood', eyes: 'slit', weapon: 'tome', motif: 'half-closed eye over a pillow' },
    'Marrow sits up all night so the other monks can sleep, trading nightmares for tea. She has the only dark circles in the order that are structurally load-bearing.',
    [sk('do_sister_marrow_gloam_s1', 'Nightlight Flicker', 0, 'enemy', [D(1.0)]),
     sk('do_sister_marrow_gloam_s2', 'Dream Siphon', 3, 'enemy', [D(1.1), LS(30), S('weaken', 2, 0.6)])]),
  hero('do_verity_slingbright', 'Verity Slingbright', 'Stone-Thrower of Noon', 'radiant', 'ranger', 'common',
    [960, 99, 64, 108, 19, 68, 20, 15],
    { seed: 4077, tint: '#f5e08a', t: 0.2, silhouette: 'crest', eyes: 'round', weapon: 'bow', motif: 'sling wrapped in sunbeam cord' },
    'Verity claims she can hit a sunrise at forty paces, which is generous given the order has only a false one. She practises on pigeons, who have filed complaints.',
    [sk('do_verity_slingbright_s1', 'Sling Stone', 0, 'enemy', [D(1.0)]),
     sk('do_verity_slingbright_s2', 'Noon Shot', 3, 'lowest_hp_enemy', [D(1.6, { ignoreDef: 0.3 })])]),
  hero('do_oswin_sparkwright', 'Oswin Sparkwright', 'Tinderbox Marksman', 'ember', 'ranger', 'common',
    [940, 95, 66, 105, 17, 62, 22, 18],
    { seed: 4088, tint: '#e0702f', t: 0.3, silhouette: 'helm', eyes: 'visor', weapon: 'bow', motif: 'flint and steel crossed' },
    'Oswin lights the monastery torches from the far side of the courtyard, one flaming arrow at a time. The bursar has asked him to stop doing it to the curtains.',
    [sk('do_oswin_sparkwright_s1', 'Tinder Bolt', 0, 'enemy', [D(1.0)]),
     sk('do_oswin_sparkwright_s2', 'Flare Volley', 3, 'random_enemies', [D(0.6, { hits: 4 }), S('burn', 2, 0.3)])]),
  hero('do_tamsin_bellringer', 'Tamsin Bellringer', 'Pealer of the Small Bell', 'radiant', 'support', 'common',
    [1050, 78, 72, 103, 10, 50, 38, 5],
    { seed: 4099, tint: '#ffd978', t: 0.25, silhouette: 'halo', eyes: 'closed', weapon: 'staff', motif: 'handbell with a gold clapper' },
    'Tamsin is in charge of the small bell because the big bell, in her words, has "too many opinions". Her gentle ringing wakes sleepy knights faster than any shout.',
    [sk('do_tamsin_bellringer_s1', 'Soft Chime', 0, 'enemy', [D(0.9)]),
     sk('do_tamsin_bellringer_s2', 'Matins Peal', 3, 'all_allies', [M(15), S('spd_up', 2, 1)])]),
  hero('do_dorrit_oilcan', 'Dorrit Oilcan', 'Lamp-Filler of the Lower Cloister', 'ember', 'support', 'common',
    [1080, 74, 74, 100, 10, 50, 36, 8],
    { seed: 4110, tint: '#d99a3a', t: 0.3, silhouette: 'hood', eyes: 'round', weapon: 'orb', motif: 'brass oil can with a flame' },
    'Dorrit tops up every lamp in the order and every sore knee besides. Her motto is that nothing runs dry that she has not already refilled twice.',
    [sk('do_dorrit_oilcan_s1', 'Oil Splash', 0, 'enemy', [D(0.9)]),
     sk('do_dorrit_oilcan_s2', 'Top-Up the Lamp', 3, 'lowest_hp_ally', [H(1.3), CL])]),

  // ---------------- UNCOMMON (7) ----------------
  hero('do_sir_bartholomew_gaunt', 'Sir Bartholomew Gaunt', 'Rust-Plated Stalwart', 'radiant', 'warden', 'uncommon',
    [1190, 80, 88, 93, 11, 52, 36, 0],
    { seed: 4121, tint: '#a8743a', t: 0.3, silhouette: 'helm', eyes: 'visor', weapon: 'sword', motif: 'rust flowering on a sunburst breastplate' },
    'Sir Bartholomew has not removed his armour since the Dusk began, partly from duty and partly because nobody remembers the buckles. He creaks heroically.',
    [sk('do_sir_bartholomew_gaunt_s1', 'Rusty Cleave', 0, 'enemy', [D(1.0)]),
     sk('do_sir_bartholomew_gaunt_s2', 'Creaking Vigil', 4, 'self', [S('invulnerable', 1, 1), H(0.1, 'hp')]),
     sk('do_sir_bartholomew_gaunt_s3', 'Gauntlet Toll', 4, 'all_enemies', [D(0.6, { scale: 'def' }), S('spd_down', 2, 0.6)])]),
  hero('do_dame_ysolde_kettle', 'Dame Ysolde Kettle', 'Boiling Point', 'ember', 'striker', 'uncommon',
    [980, 96, 66, 107, 17, 64, 22, 10],
    { seed: 4132, tint: '#d4502a', t: 0.3, silhouette: 'crest', eyes: 'glow', weapon: 'sword', motif: 'steaming kettle on a shield' },
    'Dame Ysolde is calm until the tea goes cold, and then she is a force of nature. The Regent\'s scouts now deliver hot tea under a white flag.',
    [sk('do_dame_ysolde_kettle_s1', 'Kettle Swing', 0, 'enemy', [D(1.0)]),
     sk('do_dame_ysolde_kettle_s2', 'Steam Burst', 3, 'all_enemies', [D(0.8), S('burn', 2, 0.5)]),
     sk('do_dame_ysolde_kettle_s3', 'Whistle Pitch', 4, 'enemy', [D(2.0), LS(25)])]),
  hero('do_brother_nimbus', 'Brother Nimbus', 'Cantor Who Sings Flat', 'radiant', 'mystic', 'uncommon',
    [940, 97, 62, 99, 13, 56, 32, 26],
    { seed: 4143, tint: '#f0e0a0', t: 0.3, silhouette: 'halo', eyes: 'closed', weapon: 'tome', motif: 'open hymnal with a crooked note' },
    'Nimbus believes he sings beautifully; the choir believes in kindness. His flat notes are somehow the only thing that unravels certain enchantments.',
    [sk('do_brother_nimbus_s1', 'Flat Note', 0, 'enemy', [D(1.0)]),
     sk('do_brother_nimbus_s2', 'Dissonant Hymn', 3, 'enemy', [D(1.3), DI]),
     sk('do_brother_nimbus_s3', 'Descant of Doubt', 4, 'all_enemies', [S('silence', 1, 0.6), S('weaken', 2, 0.7), M(-10)])]),
  hero('do_pip_arrowmonk', 'Pip', 'Arrow-Monk of the Upper Steps', 'radiant', 'ranger', 'uncommon',
    [970, 98, 65, 109, 18, 66, 22, 16],
    { seed: 4154, tint: '#ffe08a', t: 0.25, silhouette: 'hood', eyes: 'round', weapon: 'bow', motif: 'arrow wreathed in prayer beads' },
    'Pip climbs the nine hundred steps to the bell tower daily, mostly to shoot at things from higher up. He has never missed a sermon or a pigeon.',
    [sk('do_pip_arrowmonk_s1', 'Prayer Arrow', 0, 'enemy', [D(1.0)]),
     sk('do_pip_arrowmonk_s2', 'Pilgrim\'s Volley', 3, 'random_enemies', [D(0.7, { hits: 3 })]),
     sk('do_pip_arrowmonk_s3', 'Mark of Mercy', 4, 'enemy', [D(1.2), S('mark', 3, 1)])]),
  hero('do_sister_larkspur_vane', 'Sister Larkspur Vane', 'Choir Mother-in-Waiting', 'radiant', 'support', 'uncommon',
    [1070, 76, 73, 102, 10, 50, 38, 6],
    { seed: 4165, tint: '#e8c0d8', t: 0.2, silhouette: 'halo', eyes: 'closed', weapon: 'staff', motif: 'songbird on a golden perch' },
    'Larkspur has been "Mother-in-Waiting" for twenty years, since the actual Choir Mother vanished into a hymn. She keeps the seat warm with lullabies.',
    [sk('do_sister_larkspur_vane_s1', 'Hum', 0, 'enemy', [D(0.9)]),
     sk('do_sister_larkspur_vane_s2', 'Lullaby Ward', 3, 'all_allies', [S('shield', 2, 1, 15)]),
     sk('do_sister_larkspur_vane_s3', 'Second Verse', 4, 'ally', [CL, S('regen', 3, 1), M(25)])]),
  hero('do_brother_cobb_thresher', 'Brother Cobb Thresher', 'Wind-Fed Flail', 'gale', 'striker', 'uncommon',
    [990, 95, 67, 110, 16, 62, 20, 8],
    { seed: 4176, tint: '#9ac0b0', t: 0.3, silhouette: 'wild', eyes: 'slit', weapon: 'axe', motif: 'wheat sheaf caught in a gust' },
    'Cobb was the order\'s farmer until the fields went grey, so he took up the flail for the only crop left to harvest. He still apologises to the grain.',
    [sk('do_brother_cobb_thresher_s1', 'Chaff Flail', 0, 'enemy', [D(1.0)]),
     sk('do_brother_cobb_thresher_s2', 'Gust Harvest', 3, 'all_enemies', [D(0.75), M(-10)]),
     sk('do_brother_cobb_thresher_s3', 'Thresh the Wicked', 4, 'lowest_hp_enemy', [D(1.9, { ignoreDef: 0.25 })])]),
  hero('do_sister_quill_ashby', 'Sister Quill Ashby', 'Scribe of Scorched Margins', 'ember', 'mystic', 'uncommon',
    [930, 98, 61, 98, 13, 57, 30, 27],
    { seed: 4187, tint: '#c8602a', t: 0.3, silhouette: 'hood', eyes: 'glow', weapon: 'tome', motif: 'singed quill and ink pot' },
    'Quill copies the order\'s ledgers, and her mistakes catch fire. She calls it "marginal commentary" and the abbot calls it "again".',
    [sk('do_sister_quill_ashby_s1', 'Ink Spatter', 0, 'enemy', [D(1.0)]),
     sk('do_sister_quill_ashby_s2', 'Footnote of Flame', 3, 'enemy', [D(1.2), S('burn', 3, 0.8)]),
     sk('do_sister_quill_ashby_s3', 'Erratum', 4, 'all_enemies', [DI, S('silence', 2, 0.5)])]),

  // ---------------- RARE (5) ----------------
  hero('do_captain_ignatia_vellum', 'Captain Ignatia Vellum', 'Captain of the Last Watch', 'radiant', 'warden', 'rare',
    [1190, 82, 89, 94, 12, 54, 38, 0],
    { seed: 4231, tint: '#ffd36a', t: 0.2, silhouette: 'helm', eyes: 'visor', weapon: 'spear', motif: 'sunburst tower shield' },
    'Ignatia has stood the last watch every night since the Dusk fell, because someone has to and everyone else is asleep. She has never once been relieved, which she insists is fine.',
    [sk('do_captain_ignatia_vellum_s1', 'Watchlight Bash', 0, 'enemy', [D(1.0)]),
     sk('do_captain_ignatia_vellum_s2', 'Hold the Line', 3, 'all_allies', [S('def_up', 3, 1), S('shield', 2, 1, 10)]),
     sk('do_captain_ignatia_vellum_s3', 'Sunder the Dusk', 4, 'enemy', [D(1.5, { scale: 'def' }), S('weaken', 2, 0.8), M(-15)]),
     passive('do_captain_ignatia_vellum_s4', 'Unbowed', 'on_low_hp', 'self', [S('invulnerable', 1, 1), H(0.2, 'hp')])]),
  hero('do_sir_corvin_ashgrave', 'Sir Corvin Ashgrave', 'Knight of Embers', 'ember', 'striker', 'rare',
    [990, 99, 68, 111, 19, 68, 24, 12],
    { seed: 4242, tint: '#e0542a', t: 0.35, silhouette: 'crest', eyes: 'glow', weapon: 'sword', motif: 'ember-lit blade trailing ash' },
    'Corvin carries a sword that glows only when he is embarrassed, which makes him dangerous in public. He is nonetheless the order\'s finest duelist.',
    [sk('do_sir_corvin_ashgrave_s1', 'Ashen Edge', 0, 'enemy', [D(1.0)]),
     sk('do_sir_corvin_ashgrave_s2', 'Pyre Charge', 3, 'enemy', [D(1.8), S('burn', 3, 0.8)]),
     sk('do_sir_corvin_ashgrave_s3', 'Cinderstorm', 4, 'all_enemies', [D(1.0, { hits: 2 }), LS(15)]),
     passive('do_sir_corvin_ashgrave_s4', 'Kindling Kills', 'on_kill', 'self', [S('atk_up', 2, 1), M(30)])]),
  hero('do_prioress_solenne', 'Prioress Solenne', 'Mistress of the Silent Hour', 'radiant', 'mystic', 'rare',
    [940, 100, 62, 100, 14, 60, 36, 30],
    { seed: 4253, tint: '#f6efc0', t: 0.3, silhouette: 'halo', eyes: 'closed', weapon: 'orb', motif: 'finger raised to a glowing lip' },
    'Solenne took a vow of silence during the first Dusk and enforces it with great enthusiasm on others. She communicates by raised eyebrow, which is devastating.',
    [sk('do_prioress_solenne_s1', 'Hush', 0, 'enemy', [D(1.0)]),
     sk('do_prioress_solenne_s2', 'Vow of Silence', 3, 'all_enemies', [D(0.7), S('silence', 2, 0.8)]),
     sk('do_prioress_solenne_s3', 'Judgment of Candles', 4, 'enemy', [D(2.2), DI]),
     passive('do_prioress_solenne_s4', 'Taper Focus', 'battle_start', 'self', [S('atk_up', 3, 1), M(20)])]),
  hero('do_iseult_farwatch', 'Iseult Farwatch', 'Beacon-Archer', 'ember', 'ranger', 'rare',
    [975, 100, 66, 110, 20, 70, 24, 20],
    { seed: 4264, tint: '#e8782a', t: 0.3, silhouette: 'hood', eyes: 'slit', weapon: 'bow', motif: 'beacon flame on a far hill' },
    'Iseult lights the hilltop beacons and then shoots whatever comes to look at them. Her record is eleven curious wolves and one very surprised bishop.',
    [sk('do_iseult_farwatch_s1', 'Beacon Arrow', 0, 'enemy', [D(1.0)]),
     sk('do_iseult_farwatch_s2', 'Signal Fire', 3, 'enemy', [D(1.7), S('burn', 3, 1), S('mark', 2, 0.7)]),
     sk('do_iseult_farwatch_s3', 'Rain of Sparks', 4, 'random_enemies', [D(0.5, { hits: 6, ignoreDef: 0.2 })]),
     passive('do_iseult_farwatch_s4', 'Far Sight', 'on_hit', 'self', [M(10)])]),
  hero('do_matron_hesper_loam', 'Matron Hesper Loam', 'Keeper of the Infirmary Garden', 'verdant', 'support', 'rare',
    [1100, 80, 75, 101, 10, 50, 40, 8],
    { seed: 4275, tint: '#8fb85a', t: 0.3, silhouette: 'hood', eyes: 'round', weapon: 'staff', motif: 'herb sprig tied with gold thread' },
    'Hesper grows the only green thing left in the monastery: a stubborn bed of herbs behind the infirmary. She feeds it, and the wounded, strict portions of tea and scolding.',
    [sk('do_matron_hesper_loam_s1', 'Poultice Pat', 0, 'enemy', [D(0.9)]),
     sk('do_matron_hesper_loam_s2', 'Tea of Second Chances', 4, 'lowest_hp_ally', [H(1.8), CL, S('regen', 3, 1)]),
     sk('do_matron_hesper_loam_s3', 'The Garden Rises', 6, 'ally', [RV(35)]),
     passive('do_matron_hesper_loam_s4', 'Green Thumb', 'on_ally_death', 'all_allies', [H(0.1, 'hp')])]),

  // ---------------- ULTRA RARE (2) ----------------
  hero('do_abbot_percival_whiskerby', 'Abbot Percival Whiskerby', 'Keeper of Forty Cats', 'radiant', 'support', 'ultra_rare',
    [1120, 84, 78, 104, 12, 55, 40, 10],
    { seed: 4301, tint: '#fff0b0', t: 0.2, silhouette: 'crown', eyes: 'closed', weapon: 'staff', motif: 'cat curled inside a sunburst halo' },
    'The abbot keeps the false dawn alive by sheer cheerfulness and a staff of devoted cats. He insists the cats are doing the actual miracles and he is merely holding the door.',
    [sk('do_abbot_percival_whiskerby_s1', 'Gentle Paw Blessing', 0, 'enemy', [D(0.9)]),
     sk('do_abbot_percival_whiskerby_s2', 'Cat-Napped Calm', 3, 'all_allies', [H(0.5), CL, S('def_up', 2, 1)]),
     sk('do_abbot_percival_whiskerby_s3', 'Nine Lives Benediction', 5, 'all_allies', [RV(40), H(0.8), S('shield', 3, 1, 20), M(20)]),
     passive('do_abbot_percival_whiskerby_s4', 'Purr of Protection', 'on_turn_start', 'lowest_hp_ally', [H(0.15, 'hp')])]),
  hero('do_aurelian_the_unsetting', 'Aurelian', 'the Unsetting Sun-Knight', 'radiant', 'striker', 'ultra_rare',
    [1000, 100, 70, 112, 20, 70, 30, 20],
    { seed: 4312, tint: '#fff2a0', t: 0.15, silhouette: 'crown', eyes: 'glow', weapon: 'spear', motif: 'sun disc that never sets' },
    'Aurelian was sealed in the dawn-vault when the sun fell, standing guard over a sunrise that never came. Woken, he is polite, punctual, and very, very bright.',
    [sk('do_aurelian_the_unsetting_s1', 'Gilded Thrust', 0, 'enemy', [D(1.0)]),
     sk('do_aurelian_the_unsetting_s2', 'Daybreak Lance', 3, 'enemy', [D(2.0, { ignoreDef: 0.4 }), S('burn', 3, 0.9)]),
     sk('do_aurelian_the_unsetting_s3', 'False Dawn Falls', 5, 'all_enemies', [D(2.2), DI, S('stun', 1, 0.5), LS(20)]),
     passive('do_aurelian_the_unsetting_s4', 'Unsetting', 'on_low_hp', 'self', [S('invulnerable', 1, 1), H(0.25, 'hp')])]),
];
