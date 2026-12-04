import type { EnemyDef, Element, Role, Skill, Effect, Target, HeroArt, Reward, Stats } from '../core/types';

// Skill archetypes: each enemy picks 2-3 named archetypes so mechanics stay distinct.
type Arch =
  | 'basic' | 'heavy' | 'flurry' | 'sweep' | 'pierce' | 'burn' | 'poison' | 'bleed' | 'stun' | 'freeze'
  | 'silence' | 'weaken' | 'slow' | 'shield' | 'mend' | 'regen' | 'taunt' | 'rally' | 'drain' | 'pull'
  | 'push' | 'dispel' | 'mark' | 'execute' | 'cleanse' | 'volley' | 'hpslam' | 'rage' | 'revive' | 'invuln';

const dmg = (mult: number, extra: Partial<Extract<Effect, { kind: 'damage' }>> = {}): Effect => ({ kind: 'damage', mult, ...extra });
const st = (status: Extract<Effect, { kind: 'status' }>['status'], turns: number, chance: number): Effect => ({ kind: 'status', status, turns, chance: Math.round(chance * 100) });
const stp = (status: Extract<Effect, { kind: 'status' }>['status'], turns: number, chance: number, power: number): Effect => ({ kind: 'status', status, turns, chance: Math.round(chance * 100), power });

const ARCH: Record<Arch, { cd: number; target: Target; fx: Effect[]; desc: string }> = {
  basic: { cd: 0, target: 'enemy', fx: [dmg(1)], desc: 'A plain, honest hit.' },
  heavy: { cd: 3, target: 'enemy', fx: [dmg(1.9)], desc: 'A crushing blow on one target.' },
  flurry: { cd: 2, target: 'enemy', fx: [dmg(0.55, { hits: 3 })], desc: 'Three rapid strikes.' },
  sweep: { cd: 3, target: 'all_enemies', fx: [dmg(0.8)], desc: 'Hits the whole squad.' },
  pierce: { cd: 3, target: 'enemy', fx: [dmg(1.3, { ignoreDef: 40 })], desc: 'Ignores 40% of defense.' },
  burn: { cd: 3, target: 'enemy', fx: [dmg(0.8), st('burn', 3, 0.8)], desc: 'Damage and burning.' },
  poison: { cd: 3, target: 'enemy', fx: [dmg(0.7), st('poison', 3, 0.8)], desc: 'Damage and poison.' },
  bleed: { cd: 3, target: 'enemy', fx: [dmg(0.8), st('bleed', 3, 0.8)], desc: 'Damage and bleeding.' },
  stun: { cd: 4, target: 'enemy', fx: [dmg(0.9), st('stun', 1, 0.6)], desc: 'Chance to stun.' },
  freeze: { cd: 4, target: 'enemy', fx: [dmg(0.9), st('freeze', 1, 0.6)], desc: 'Chance to freeze.' },
  silence: { cd: 3, target: 'enemy', fx: [dmg(0.7), st('silence', 2, 0.75)], desc: 'Chance to silence skills.' },
  weaken: { cd: 3, target: 'enemy', fx: [dmg(0.7), st('weaken', 2, 0.8)], desc: 'Lowers target damage.' },
  slow: { cd: 3, target: 'all_enemies', fx: [dmg(0.5), st('spd_down', 2, 0.7)], desc: 'Slows the squad.' },
  shield: { cd: 4, target: 'all_allies', fx: [stp('shield', 2, 1, 12)], desc: 'Shields all allies.' },
  mend: { cd: 3, target: 'lowest_hp_ally', fx: [{ kind: 'heal', mult: 0.12, scale: 'hp' }], desc: 'Heals the weakest ally.' },
  regen: { cd: 4, target: 'all_allies', fx: [stp('regen', 3, 1, 3)], desc: 'Regeneration for all allies.' },
  taunt: { cd: 4, target: 'self', fx: [st('taunt', 2, 1), st('def_up', 2, 1)], desc: 'Draws fire and hardens.' },
  rally: { cd: 4, target: 'all_allies', fx: [st('atk_up', 2, 1)], desc: 'Boosts ally attack.' },
  drain: { cd: 3, target: 'enemy', fx: [dmg(1.1), { kind: 'lifesteal', pct: 50 }], desc: 'Steals life.' },
  pull: { cd: 3, target: 'enemy', fx: [dmg(0.7), { kind: 'meter', amount: -30 }], desc: 'Drags a hero back in the turn order.' },
  push: { cd: 4, target: 'all_allies', fx: [{ kind: 'meter', amount: 25 }], desc: 'Speeds up the whole pack.' },
  dispel: { cd: 3, target: 'enemy', fx: [{ kind: 'dispel' }, dmg(0.8)], desc: 'Strips buffs, then hits.' },
  mark: { cd: 3, target: 'enemy', fx: [st('mark', 3, 1), dmg(0.5)], desc: 'Marks a target for extra damage.' },
  execute: { cd: 4, target: 'lowest_hp_enemy', fx: [dmg(1.7)], desc: 'Hunts the weakest hero.' },
  cleanse: { cd: 3, target: 'all_allies', fx: [{ kind: 'cleanse' }, { kind: 'heal', mult: 0.05, scale: 'hp' }], desc: 'Cleanses and mends allies.' },
  volley: { cd: 3, target: 'random_enemies', fx: [dmg(0.6, { hits: 4 })], desc: 'Four shots at random targets.' },
  hpslam: { cd: 3, target: 'enemy', fx: [dmg(0.3, { scale: 'hp' })], desc: 'Damage scales with its own max HP.' },
  rage: { cd: 4, target: 'self', fx: [st('atk_up', 3, 1), st('spd_up', 3, 1)], desc: 'Works itself into a frenzy.' },
  revive: { cd: 6, target: 'lowest_hp_ally', fx: [{ kind: 'revive', hpPct: 30 }], desc: 'Calls a fallen ally back.' },
  invuln: { cd: 6, target: 'self', fx: [st('invulnerable', 1, 1), st('def_up', 2, 1)], desc: 'Briefly cannot be harmed.' },
};

type SkillSpec = [name: string, arch: Arch];
const PALS: Record<string, [string, string, string]> = {
  road: ['#7a6a55', '#1d1812', '#ffb347'], cinder: ['#b8321f', '#2a1210', '#ffb347'],
  tide: ['#1e7fa8', '#0d2b3a', '#7fe3d4'], wild: ['#3f9a4a', '#1b2e1a', '#d6e86a'],
  court: ['#6b4bb0', '#1a1228', '#e86ad0'], dawn: ['#e0b84a', '#3a2f14', '#fff3c4'],
  void: ['#3b3b4f', '#08080e', '#c9c9ff'],
};
const ROLE_MUL: Record<Role, [number, number, number, number]> = {
  warden: [1.3, 0.8, 1.4, 0.9], striker: [1, 1.2, 0.9, 1.05], mystic: [0.85, 1.2, 0.8, 1],
  ranger: [0.9, 1.15, 0.85, 1.1], support: [1, 0.8, 1, 1.05],
};

let seedCounter = 9000;
const mkSkills = (id: string, specs: SkillSpec[]): Skill[] => [
  { id: `${id}_basic`, name: 'Strike', desc: ARCH.basic.desc, cooldown: 0, target: 'enemy', effects: [dmg(1)] },
  ...specs.map(([name, a], i): Skill => {
    const x = ARCH[a];
    return { id: `${id}_s${i + 1}`, name, desc: x.desc, cooldown: x.cd, target: x.target, effects: x.fx };
  }),
];
// Enemies are always level 1 in battle, so chapter growth is baked into their base stats. G tracks the stat multiplier of a
// player squad at the middle of the chapter (levels ~ 8 per chapter, a star per two chapters) so stage ramps come from wave size.
const growth = (chapter: number): number => {
  const level = 1 + 8 * (chapter - 1) + 3, stars = 1 + Math.floor((chapter - 1) / 2);
  return (1 + 0.06 * (level - 1)) * (1 + 0.2 * (stars - 1)) / 1.18;
};
export const ENEMY_BASE = { hp: 170, atk: 800, def: 40, spd: 25 };
// Per-chapter lethality trim (index = chapter - 1), calibrated against the headless squad sim in tests/balance.test.ts.
export const CH_ATK = [1.00, 1.31, 1.49, 1.29, 1.24, 1.26, 1.00];
const statsFor = (role: Role, chapter: number, mul: { hp: number; atk: number; def: number }): Stats => {
  const g = growth(chapter);
  const [h, a, d, s] = ROLE_MUL[role];
  return {
    hp: Math.round(ENEMY_BASE.hp * g * h * mul.hp), atk: Math.round(ENEMY_BASE.atk * g * a * mul.atk * (CH_ATK[chapter - 1] ?? 1)), def: Math.round(ENEMY_BASE.def * g * d * mul.def),
    spd: Math.round(100 * s + chapter * 2 + ENEMY_BASE.spd), critRate: 10 + chapter * 2, critDmg: 150, res: 10 + chapter * 4, acc: 10 + chapter * 4,
  };
};
const art = (pal: string, silhouette: HeroArt['silhouette'], eyes: HeroArt['eyes'], weapon: HeroArt['weapon'], motif: string): HeroArt =>
  ({ seed: seedCounter++, palette: PALS[pal], silhouette, eyes, weapon, motif });

type Row = [id: string, name: string, el: Element, role: Role, ch: number, pal: string, sil: HeroArt['silhouette'], eyes: HeroArt['eyes'], wp: HeroArt['weapon'], motif: string, skills: SkillSpec[]];
const regular = (r: Row): EnemyDef => ({
  id: r[0], name: r[1], element: r[2], role: r[3],
  base: statsFor(r[3], r[4], { hp: 1, atk: 1, def: 1 }),
  skills: mkSkills(r[0], r[10]), art: art(r[5], r[6], r[7], r[8], r[9]),
});
// Chapter-boss trim [hp x, atk x] (index = chapter - 1), calibrated so bosses win ~50% for an implied-level squad in ~15 turns.
export const BOSS_TUNE: [number, number][] = [[0.8, 1.2], [1, 1], [0.9, 1.4], [1, 1], [0.65, 2.0], [1, 1.7]];
const bossOf = (r: Row, drops: Reward, tier: number, passive?: Skill, hpMul = 1.8): EnemyDef => {
  const e: EnemyDef = {
    id: r[0], name: r[1], element: r[2], role: r[3], boss: true,
    base: statsFor(r[3], r[4] + tier, { hp: hpMul * (tier ? 1 : BOSS_TUNE[r[4] - 1][0]), atk: 2.2 * (tier ? 1 : BOSS_TUNE[r[4] - 1][1]), def: 1.15 }),
    skills: mkSkills(r[0], r[10]), art: art(r[5], r[6], r[7], r[8], r[9]), drops,
  };
  if (passive) e.skills.push(passive);
  return e;
};
const lowHp = (id: string, name: string, desc: string): Skill => ({
  id: `${id}_passive`, name, desc, cooldown: 0, target: 'self', passive: true, passiveTrigger: 'on_low_hp',
  effects: [st('atk_up', 3, 1), { kind: 'heal', mult: 0.3, scale: 'hp' }],
});
const drops = (gold: number, diamonds: number, shards: number, gear: Reward['items'], scrolls = 1): Reward => ({
  items: [{ kind: 'gold', amount: gold }, { kind: 'diamonds', amount: diamonds }, { kind: 'shards', amount: shards }, ...gear,
    ...(scrolls > 0 ? [{ kind: 'summon_scroll' as const, tier: 'premium' as const, amount: scrolls }] : [])],
});

const REG: Row[] = [
  // Chapter 1 - The Dusk Road
  ['dimmer_wisp', 'Dimmer Wisp', 'umbra', 'mystic', 1, 'void', 'hood', 'glow', 'orb', 'snuffed-candle', [['Gutter Out', 'silence'], ['Cold Spot', 'slow']]],
  ['lampless_brigand', 'Lampless Brigand', 'ember', 'striker', 1, 'road', 'hood', 'slit', 'dagger', 'torn-cloak', [['Pocket Pick', 'bleed'], ['Rude Gesture', 'flurry']]],
  ['soot_hound', 'Soot Hound', 'ember', 'striker', 1, 'cinder', 'wild', 'glow', 'dagger', 'ember-collar', [['Singed Snap', 'burn'], ['Howl for Supper', 'rage']]],
  ['tollgate_bogle', 'Tollgate Bogle', 'verdant', 'warden', 1, 'wild', 'horns', 'round', 'axe', 'mossy-gate', [['Pay Up', 'taunt'], ['Turnstile Bash', 'stun'], ['Exact Change', 'heavy']]],
  ['ash_crow', 'Ash Crow', 'gale', 'ranger', 1, 'road', 'crest', 'slit', 'bow', 'ashen-feather', [['Peck Peck', 'volley'], ['Shiny Thing', 'mark']]],
  ['hedge_mender', 'Hedge Mender', 'verdant', 'support', 1, 'wild', 'hood', 'closed', 'staff', 'poultice', [['Bramble Tea', 'mend'], ['Folk Remedy', 'cleanse'], ['Cheer Up', 'rally']]],
  // Chapter 2 - Salt & Lanterns
  ['brinebound_sailor', 'Brinebound Sailor', 'tide', 'striker', 2, 'tide', 'crest', 'round', 'sword', 'rope-knot', [['Cutlass Jig', 'flurry'], ['Keelhaul', 'pull']]],
  ['lantern_eel', 'Lantern Eel', 'tide', 'support', 2, 'tide', 'wild', 'glow', 'orb', 'glowing-lure', [['Lure Light', 'shield'], ['Tidal Hum', 'regen']]],
  ['salt_witch', 'Salt Witch', 'tide', 'mystic', 2, 'tide', 'hood', 'closed', 'staff', 'salt-circle', [['Brine Curse', 'weaken'], ['Rime Kiss', 'freeze'], ['Salt the Wound', 'dispel']]],
  ['drowned_deckhand', 'Drowned Deckhand', 'tide', 'warden', 2, 'void', 'helm', 'glow', 'axe', 'barnacles', [['Waterlogged Wallop', 'heavy'], ['Hold the Line', 'taunt']]],
  ['coral_knight', 'Coral Knight', 'tide', 'warden', 2, 'tide', 'helm', 'visor', 'spear', 'reef-plate', [['Reef Charge', 'hpslam'], ['Spined Guard', 'shield']]],
  ['gull_harrier', 'Gull Harrier', 'gale', 'ranger', 2, 'road', 'crest', 'slit', 'bow', 'white-wing', [['Dive Bomb', 'execute'], ['Snack Raid', 'volley']]],
  ['tidepool_mimic', 'Tidepool Mimic', 'tide', 'mystic', 2, 'tide', 'mask', 'round', 'orb', 'false-chest', [['Surprise Lid', 'stun'], ['Gulp', 'drain']]],
  // Chapter 3 - Thornwake
  ['thorn_sprout', 'Thorn Sprout', 'verdant', 'striker', 3, 'wild', 'wild', 'round', 'dagger', 'seedling', [['Prickle Rush', 'flurry'], ['Sap Sting', 'poison']]],
  ['moss_brute', 'Moss Brute', 'verdant', 'warden', 3, 'wild', 'horns', 'closed', 'axe', 'moss-coat', [['Mossy Slam', 'hpslam'], ['Dig In', 'taunt'], ['Lichen Skin', 'regen']]],
  ['spore_sage', 'Spore Sage', 'verdant', 'support', 3, 'wild', 'hood', 'glow', 'staff', 'toadstool-cap', [['Soothing Spores', 'cleanse'], ['Fungal Gossip', 'rally']]],
  ['bramble_stalker', 'Bramble Stalker', 'verdant', 'striker', 3, 'wild', 'wild', 'slit', 'spear', 'thorn-mane', [['Hamstring', 'bleed'], ['Pounce', 'execute']]],
  ['thistle_archer', 'Thistle Archer', 'gale', 'ranger', 3, 'wild', 'crest', 'visor', 'bow', 'thistle-fletch', [['Barbed Arrow', 'mark'], ['Seed Storm', 'volley']]],
  ['fungal_witch', 'Fungal Witch', 'verdant', 'mystic', 3, 'wild', 'hood', 'glow', 'tome', 'mycelium', [['Rot Whisper', 'poison'], ['Cap Burst', 'sweep'], ['Mold Blessing', 'weaken']]],
  ['antler_wraith', 'Antler Wraith', 'umbra', 'striker', 3, 'void', 'horns', 'glow', 'spear', 'bone-antlers', [['Rack Gore', 'pierce'], ['Midnight Charge', 'rage']]],
  // Chapter 4 - The Masquerade of Nobody
  ['porcelain_footman', 'Porcelain Footman', 'umbra', 'warden', 4, 'court', 'mask', 'closed', 'spear', 'hairline-crack', [['Polite Shove', 'stun'], ['Stiff Upper Lip', 'shield']]],
  ['cutpurse_shade', 'Cutpurse Shade', 'umbra', 'striker', 4, 'court', 'hood', 'slit', 'dagger', 'stolen-ring', [['Light Fingers', 'dispel'], ['Pickpocket Dance', 'flurry'], ['Hot Pursuit', 'execute']]],
  ['clockwork_cherub', 'Clockwork Cherub', 'gale', 'ranger', 4, 'court', 'halo', 'round', 'bow', 'brass-gears', [['Tick Tick Arrow', 'volley'], ['Wind Up', 'push']]],
  ['masked_duelist', 'Masked Duelist', 'umbra', 'striker', 4, 'court', 'mask', 'slit', 'sword', 'half-mask', [['Riposte', 'pierce'], ['En Garde', 'mark']]],
  ['ghost_chambermaid', 'Ghost Chambermaid', 'tide', 'support', 4, 'court', 'hood', 'closed', 'staff', 'feather-duster', [['Tidy Up', 'cleanse'], ['Turndown Service', 'mend'], ['Gossip', 'push']]],
  ['whisper_courtier', 'Whisper Courtier', 'umbra', 'mystic', 4, 'court', 'crown', 'glow', 'tome', 'fan', [['Poisoned Compliment', 'poison'], ['Rumour Mill', 'silence'], ['Cold Shoulder', 'freeze']]],
  ['hourglass_butler', 'Hourglass Butler', 'tide', 'warden', 4, 'court', 'helm', 'visor', 'staff', 'sand-glass', [['Time, Gentlemen', 'pull'], ['Steady Pour', 'regen']]],
  // Chapter 5 - False Dawn
  ['dawn_acolyte', 'Dawn Acolyte', 'radiant', 'support', 5, 'dawn', 'halo', 'closed', 'staff', 'paper-sun', [['Hopeful Hymn', 'regen'], ['Brighten Up', 'mend'], ['Sunny Disposition', 'rally']]],
  ['gilt_sentinel', 'Gilt Sentinel', 'radiant', 'warden', 5, 'dawn', 'helm', 'visor', 'spear', 'gold-leaf', [['Gleaming Guard', 'taunt'], ['Glare', 'weaken']]],
  ['sunwarden_lancer', 'Sunwarden Lancer', 'radiant', 'striker', 5, 'dawn', 'crest', 'visor', 'spear', 'sun-pennant', [['Daybreak Charge', 'pierce'], ['Noon Strike', 'heavy']]],
  ['candle_choir', 'Candle Choir', 'ember', 'mystic', 5, 'dawn', 'halo', 'closed', 'orb', 'tallow-wax', [['Wax Dirge', 'burn'], ['Vigil', 'sweep'], ['Snuff Out', 'dispel']]],
  ['mirror_penitent', 'Mirror Penitent', 'radiant', 'ranger', 5, 'dawn', 'mask', 'round', 'bow', 'cracked-mirror', [['Reflected Glare', 'mark'], ['Dazzle', 'silence']]],
  ['halo_zealot', 'Halo Zealot', 'radiant', 'striker', 5, 'dawn', 'halo', 'glow', 'sword', 'thorn-halo', [['Smiting Light', 'drain'], ['Fervour', 'rage']]],
  ['ember_scribe', 'Ember Scribe', 'ember', 'mystic', 5, 'dawn', 'hood', 'round', 'tome', 'ink-flame', [['Edited Truth', 'dispel'], ['Footnote of Fire', 'burn']]],
  // Chapter 6 - The Hollow Regent
  ['hollow_knight', 'Hollow Knight', 'umbra', 'warden', 6, 'void', 'helm', 'glow', 'sword', 'empty-armor', [['Echoing Swing', 'heavy'], ['Vacant Guard', 'shield'], ['Hold the Gate', 'taunt']]],
  ['grief_wraith', 'Grief Wraith', 'umbra', 'support', 6, 'void', 'hood', 'closed', 'staff', 'weeping-veil', [['Lament', 'weaken'], ['Mourning Dew', 'mend']]],
  ['ashen_titan', 'Ashen Titan', 'ember', 'warden', 6, 'cinder', 'horns', 'glow', 'axe', 'cooled-slag', [['Slag Fist', 'hpslam'], ['Cinder Roar', 'sweep']]],
  ['cinder_husk', 'Cinder Husk', 'ember', 'mystic', 6, 'cinder', 'wild', 'slit', 'orb', 'dying-coal', [['Last Spark', 'burn'], ['Smoulder', 'poison'], ['Flare Up', 'rage']]],
  ['fallen_echo', 'Fallen Echo', 'radiant', 'ranger', 6, 'void', 'crest', 'visor', 'bow', 'ghost-banner', [['Remembered Volley', 'volley'], ['Final Stand', 'execute']]],
  ['hollow_herald', 'Hollow Herald', 'umbra', 'mystic', 6, 'court', 'crown', 'closed', 'tome', 'unsigned-decree', [['Royal Silence', 'silence'], ['Decree of Dusk', 'sweep'], ['Strike the Name', 'dispel']]],
];

const BOSS: [Row, Reward, Skill | undefined][] = [
  [['old_marrow', 'Old Marrow, the Toll-Wraith', 'umbra', 'warden', 1, 'void', 'crown', 'glow', 'axe', 'rusted-tollgate',
    [['Toll Due', 'heavy'], ['Cold Ledger', 'weaken'], ['Collection Day', 'sweep']]],
    drops(2500, 150, 12, [{ kind: 'gear', slot: 'weapon', rarity: 'rare' }]), lowHp('old_marrow', 'Debt Collector', 'When near ruin it demands payment: heals and hits harder.')],
  [['brackish_veil', 'Admiral Brackish Veil', 'tide', 'mystic', 2, 'tide', 'crown', 'visor', 'staff', 'drowned-lamp',
    [['Maelstrom Toast', 'sweep'], ['Anchor Drop', 'stun'], ['Lamp Out', 'dispel']]],
    drops(3500, 180, 15, [{ kind: 'gear', slot: 'chest', rarity: 'rare' }]), lowHp('brackish_veil', 'Going Down With the Ship', 'Rallies for a final broadside when low.')],
  [['grandmother_bramblethorn', 'Grandmother Bramblethorn', 'verdant', 'support', 3, 'wild', 'wild', 'glow', 'staff', 'thorn-crown',
    [['Strangling Hug', 'drain'], ['Garden Party', 'regen'], ['Thorn Wall', 'taunt']]],
    drops(5000, 210, 18, [{ kind: 'gear', slot: 'helm', rarity: 'rare' }, { kind: 'gear', slot: 'amulet', rarity: 'rare' }]), lowHp('grandmother_bramblethorn', 'Deep Roots', 'Digs in for a burst of regrowth.')],
  [['duchess_absent_faces', 'The Duchess of Absent Faces', 'umbra', 'mystic', 4, 'court', 'mask', 'closed', 'orb', 'faceless-mask',
    [['Mask Change', 'dispel'], ['Dance of None', 'sweep'], ['Whose Face Is This', 'mark']]],
    drops(7000, 240, 20, [{ kind: 'gear', slot: 'ring', rarity: 'rare' }, { kind: 'gear', slot: 'boots', rarity: 'rare' }], 2), lowHp('duchess_absent_faces', 'Unmasking', 'A tender truth slips out: she heals and fights harder.')],
  [['high_luminant_aurelian', 'High Luminant Aurelian Vael', 'radiant', 'warden', 5, 'dawn', 'halo', 'visor', 'spear', 'painted-sun',
    [['Blinding Verdict', 'stun'], ['Gilded Aegis', 'shield'], ['Radiant Decree', 'sweep']]],
    drops(9000, 270, 24, [{ kind: 'gear', slot: 'weapon', rarity: 'ultra_rare' }], 2), lowHp('high_luminant_aurelian', 'Cracked Dawn', 'When the paint chips, he burns brighter and heals.')],
  [['hollow_regent_unmasked', 'The Hollow Regent, Unmasked', 'umbra', 'striker', 6, 'void', 'crown', 'glow', 'sword', 'no-name',
    [['Name Unspoken', 'execute'], ['Grief Made Edge', 'pierce'], ['Dusk Eternal', 'sweep']]],
    drops(12000, 300, 30, [{ kind: 'gear', slot: 'amulet', rarity: 'ultra_rare' }, { kind: 'gear', slot: 'weapon', rarity: 'ultra_rare' }], 3), lowHp('hollow_regent_unmasked', 'What He Lost', 'Memory floods in: he heals and surges.')],
];
const REGENT_P1: [Row, Reward, Skill | undefined] = [
  ['hollow_regent', 'The Hollow Regent', 'umbra', 'warden', 6, 'void', 'crown', 'visor', 'axe', 'iron-crown',
    [['Crown of Nothing', 'heavy'], ['Vacant Throne', 'taunt'], ['Edict of Silence', 'silence']]],
  drops(6000, 200, 20, [{ kind: 'gear', slot: 'helm', rarity: 'ultra_rare' }]), undefined,
];

const ELITE: [Row, Reward][] = [
  [['cinderbeak_the_greedy', 'Cinderbeak the Greedy', 'ember', 'ranger', 1, 'cinder', 'crest', 'slit', 'bow', 'hoard-crow',
    [['Smash and Grab', 'volley'], ['Gold Fever', 'rage'], ['Talon Tax', 'bleed']]],
    drops(3000, 10, 12, [{ kind: 'gear', slot: 'ring', rarity: 'uncommon' }], 0)],
  [['old_kelpjaw', 'Old Kelpjaw', 'tide', 'striker', 2, 'tide', 'wild', 'slit', 'axe', 'kelp-beard',
    [['Jaw Snap', 'heavy'], ['Undertow', 'pull'], ['Brine Frenzy', 'rage']]],
    drops(4000, 10, 15, [{ kind: 'gear', slot: 'boots', rarity: 'uncommon' }], 0)],
  [['mycelion_underfoot', 'Mycelion, the Underfoot', 'verdant', 'mystic', 3, 'wild', 'hood', 'glow', 'orb', 'root-network',
    [['Spore Cloud', 'poison'], ['Network Rot', 'sweep'], ['Underfoot Mend', 'cleanse']]],
    drops(5500, 10, 18, [{ kind: 'gear', slot: 'chest', rarity: 'rare' }], 0)],
  [['gilded_understudy', 'The Gilded Understudy', 'umbra', 'striker', 4, 'court', 'mask', 'round', 'dagger', 'borrowed-face',
    [['Stolen Spotlight', 'dispel'], ['Encore', 'flurry'], ['Curtain Call', 'execute']]],
    drops(7500, 15, 20, [{ kind: 'gear', slot: 'amulet', rarity: 'rare' }], 0)],
  [['the_dawnbell', 'The Dawnbell', 'radiant', 'support', 5, 'dawn', 'halo', 'closed', 'orb', 'cracked-bell',
    [['Toll of Hope', 'rally'], ['Resounding Mend', 'mend'], ['Shatterpeal', 'stun']]],
    drops(9500, 15, 24, [{ kind: 'gear', slot: 'helm', rarity: 'ultra_rare' }], 0)],
  [['pip_hollowbell', 'Pip Hollowbell, the Last Jest', 'umbra', 'ranger', 6, 'court', 'mask', 'round', 'dagger', 'bell-cap',
    [['Soft-Spoken Pun', 'silence'], ['Juggler of Fates', 'volley'], ['Punchline', 'execute']]],
    drops(13000, 20, 30, [{ kind: 'gear', slot: 'ring', rarity: 'ultra_rare' }], 1)],
];

export const enemies: EnemyDef[] = [
  ...REG.map(regular),
  ...BOSS.slice(0, 5).map(([r, d, p]) => bossOf(r, d, 0, p)),
  bossOf(REGENT_P1[0], REGENT_P1[1], 0, REGENT_P1[2], 1.2),
  bossOf(BOSS[5][0], BOSS[5][1], 0, BOSS[5][2]),
  ...ELITE.map(([r, d]) => bossOf(r, d, 1)),
];
