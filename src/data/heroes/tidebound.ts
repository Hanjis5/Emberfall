import type { FactionId, StatusId, HeroDef, Skill, Effect, Target, Rarity, Element, Role, Stats } from '../../core/types';

// ---- local builders (desc text is generated from the effects array so it always matches) ----
const dmg = (mult: number, o: { scale?: 'atk' | 'hp' | 'def'; hits?: number; ignoreDef?: number } = {}): Effect => ({ kind: 'damage', mult, ...o });
const sts = (status: StatusId, turns: number, chance = 100, power?: number): Effect =>
  power === undefined ? { kind: 'status', status, turns, chance } : { kind: 'status', status, turns, chance, power };
const heal = (mult: number, scale?: 'atk' | 'hp'): Effect => (scale ? { kind: 'heal', mult, scale } : { kind: 'heal', mult });
const mtr = (amount: number): Effect => ({ kind: 'meter', amount });
const ls = (pct: number): Effect => ({ kind: 'lifesteal', pct });
const rev = (hpPct: number): Effect => ({ kind: 'revive', hpPct });
const CLEANSE: Effect = { kind: 'cleanse' };
const DISPEL: Effect = { kind: 'dispel' };

const TGT: Record<Target, string> = {
  enemy: 'one enemy', all_enemies: 'all enemies', lowest_hp_enemy: 'the weakest enemy', random_enemies: 'random enemies',
  self: 'self', ally: 'an ally', all_allies: 'all allies', lowest_hp_ally: 'the weakest ally',
};
const fx = (e: Effect): string => {
  switch (e.kind) {
    case 'damage': return `deals ${Math.round(e.mult * 100)}% ${(e.scale ?? 'atk').toUpperCase()} damage${e.hits && e.hits > 1 ? ` x${e.hits}` : ''}${e.ignoreDef ? ` ignoring ${e.ignoreDef}% DEF` : ''}`;
    case 'heal': return `heals ${Math.round(e.mult * 100)}% of ${(e.scale ?? 'atk').toUpperCase()}`;
    case 'status': return `${e.chance < 100 ? `${e.chance}% chance to apply` : 'applies'} ${e.status.replace('_', ' ')} for ${e.turns} turn${e.turns > 1 ? 's' : ''}${e.power ? ` (power ${e.power})` : ''}`;
    case 'cleanse': return 'cleanses debuffs';
    case 'dispel': return 'dispels buffs';
    case 'meter': return `${e.amount >= 0 ? 'pushes' : 'pulls'} turn meter ${e.amount >= 0 ? '+' : ''}${e.amount}%`;
    case 'lifesteal': return `heals for ${e.pct}% of damage dealt`;
    case 'revive': return `revives fallen allies at ${e.hpPct}% HP`;
  }
};
interface Draft { name: string; cd: number; target: Target; effects: Effect[]; flavor: string; trigger?: Skill['passiveTrigger'] }
const S = (name: string, cd: number, target: Target, effects: Effect[], flavor: string): Draft => ({ name, cd, target, effects, flavor });
const P = (name: string, trigger: NonNullable<Skill['passiveTrigger']>, effects: Effect[], flavor: string, target: Target = 'self'): Draft => ({ name, cd: 0, target, effects, flavor, trigger });
const finish = (hid: string, d: Draft, i: number): Skill => {
  const mech = d.effects.map(fx).join('; ');
  const when = d.trigger ? `Passive (${d.trigger.replace(/_/g, ' ')}): ` : '';
  const who = TGT[d.target][0].toUpperCase() + TGT[d.target].slice(1);
  const sk: Skill = { id: `${hid}_s${i + 1}`, name: d.name, cooldown: d.cd, target: d.target, effects: d.effects,
    desc: `${d.flavor} ${when}${who}: ${mech}.` };
  if (d.trigger) { sk.passive = true; sk.passiveTrigger = d.trigger; }
  return sk;
};

const MUL: Record<Rarity, number> = { common: 1, uncommon: 1.1, rare: 1.22, ultra_rare: 1.4 };
type T8 = [number, number, number, number, number, number, number, number];
const stats = (r: Rarity, [hp, atk, def, spd, critRate, critDmg, res, acc]: T8): Stats => {
  const m = MUL[r]; const q = (v: number) => Math.round(v * m);
  return { hp: q(hp), atk: q(atk), def: q(def), spd, critRate, critDmg, res, acc };
};
const shade = (hex: string, f: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [16, 8, 0].map((s) => { const v = (n >> s) & 255; return Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f)))); });
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
};
type Art = [HeroDef['art']['silhouette'], HeroDef['art']['eyes'], HeroDef['art']['weapon'], string];
let seedN = 0;
const hero = (id: string, name: string, title: string, element: Element, role: Role, rarity: Rarity, s: T8, drafts: Draft[], a: Art, lore: string): HeroDef => {
  const seed = SEED0 + ++seedN;
  const palette: [string, string, string] = [shade(BASE[0], ((seed * 7) % 9 - 4) * 0.05), shade(BASE[1], ((seed * 5) % 7 - 3) * 0.05), shade(BASE[2], ((seed * 3) % 5 - 2) * 0.05)];
  return { id, name, title, faction: FACTION, element, role, rarity, base: stats(rarity, s), skills: drafts.map((d, i) => finish(id, d, i)),
    art: { seed, palette, silhouette: a[0], eyes: a[1], weapon: a[2], motif: a[3] }, lore };
};

const FACTION: FactionId = 'tidebound';
const BASE = ['#1e7fa8', '#0d2b3a', '#7fe3d4'];
const SEED0 = 1500;

export const tideboundHeroes: HeroDef[] = [
  // ---------------- COMMON (10) ----------------
  hero('tb_barnacle_bart', 'Barnacle Bart', 'Hull of the Fleet', 'tide', 'warden', 'common', [1190, 70, 90, 90, 10, 50, 34, 4], [
    S('Hull Bump', 0, 'enemy', [dmg(0.95)], 'Bart leans, and an enemy is suddenly elsewhere.'),
    S('Barnacle Bulwark', 3, 'self', [sts('def_up', 3, 100, 35), sts('taunt', 2), sts('regen', 2, 100, 6)], 'Clams up, grows crusty, and invites every blow to try.'),
  ], ['helm', 'round', 'axe', 'crusted barnacles'], 'Bart has been scraped off three ships and one very surprised whale. He says the barnacles are "load-bearing".'),
  hero('tb_sir_mussel', 'Sir Mussel', 'Knight of the Shell', 'tide', 'warden', 'common', [1120, 74, 86, 94, 11, 52, 30, 8], [
    S('Shell Rap', 0, 'enemy', [dmg(0.9), sts('spd_down', 1, 25)], 'A pearly knock on the helm.'),
    S('Pearl Guard', 4, 'all_allies', [sts('shield', 2, 100, 15), sts('def_up', 2, 100, 10)], 'Opens the shell so everyone can hide behind it.'),
  ], ['helm', 'visor', 'spear', 'pearl-sheen shell plates'], 'Sir Mussel took a vow to protect the weak, and then discovered that everyone is weak compared to a sea-storm. He\'s very busy.'),
  hero('tb_nell_cutlass', 'Nell Cutlass', 'Terror of Shallow Puddles', 'gale', 'striker', 'common', [980, 96, 64, 108, 15, 60, 18, 10], [
    S('Quick Slash', 0, 'enemy', [dmg(1), mtr(4)], 'A nick that keeps her ahead.'),
    S('Gale Cross', 3, 'enemy', [dmg(0.85, { hits: 2 }), sts('bleed', 2, 60)], 'Two cuts in a crosswind, with a bonus of drippy regret.'),
  ], ['crest', 'glow', 'sword', 'cutlass wind-streaks'], 'Nell was banned from three harbors for "unlicensed swashbuckling". She appealed. The appeal was also a duel.'),
  hero('tb_tobin_eelhook', 'Tobin Eelhook', 'Slippery Customer', 'tide', 'striker', 'common', [1000, 94, 66, 102, 14, 58, 22, 12], [
    S('Hook Jab', 0, 'enemy', [dmg(1), ls(5)], 'The hook bites and lightly nourishes.'),
    S('Eel Whip', 3, 'enemy', [dmg(1.45), sts('spd_down', 2, 70), ls(15)], 'A wriggling strike that slows the target and refreshes Tobin.'),
  ], ['horns', 'slit', 'dagger', 'writhing eels'], 'Tobin is not a fisherman. He is an eel-adjacent diplomat. The eels disagree.'),
  hero('tb_mabs_brinewhisper', 'Mabs Brinewhisper', 'Salt Witch, Probationary', 'tide', 'mystic', 'common', [960, 92, 64, 98, 12, 54, 32, 24], [
    S('Salt Pinch', 0, 'enemy', [dmg(1)], 'A pinch of salt, hurled with intent.'),
    S('Brine Hex', 3, 'enemy', [dmg(1.1), sts('poison', 3, 75), sts('weaken', 2, 40)], 'Briny curse: sting now, wilt later.'),
  ], ['hood', 'round', 'staff', 'salt crystals'], 'Mabs is two exams away from full witch status and one exam away from accidentally drowning a lighthouse.'),
  hero('tb_orrin_foghorn', 'Orrin Foghorn', 'Reader of Mists', 'gale', 'mystic', 'common', [980, 90, 70, 100, 13, 54, 36, 22], [
    S('Mist Puff', 0, 'enemy', [dmg(0.95), sts('spd_down', 1, 30)], 'A damp wisp of annoyance.'),
    S('Foghorn Blast', 4, 'all_enemies', [dmg(0.7), sts('silence', 1, 65), mtr(-12)], 'The noise is dreadful; the silence after is worse.'),
  ], ['hood', 'closed', 'orb', 'rolling fog banks'], 'Orrin\'s voice carries three leagues and cannot be adjusted. He has never won a quiet bet.'),
  hero('tb_pia_harpoonhand', 'Pia Harpoonhand', 'Line Cutter', 'tide', 'ranger', 'common', [920, 98, 62, 106, 16, 58, 16, 18], [
    S('Harpoon Toss', 0, 'enemy', [dmg(1)], 'A throw with a rope attached. Rope is expensive.'),
    S('Reel In', 3, 'enemy', [dmg(1.25), mtr(-20), sts('mark', 2, 60)], 'She hooks the target, drags its tempo down, and paints a bull\'s-eye.'),
  ], ['crest', 'visor', 'spear', 'tangled fishing lines'], 'Pia can harpoon a gull at forty paces and would like you to stop asking her to.'),
  hero('tb_skerry_gullcaller', 'Skerry', 'The Gull-Caller', 'gale', 'ranger', 'common', [900, 92, 62, 114, 17, 52, 18, 20], [
    S('Pebble Sling', 0, 'enemy', [dmg(0.95), mtr(5)], 'A sling shot and a small gull cheer.'),
    S('Gull Squadron', 3, 'random_enemies', [dmg(0.6, { hits: 3 }), sts('spd_down', 2, 40)], 'Three gulls attack. They want your lunch.'),
  ], ['wild', 'round', 'bow', 'circling gulls'], 'Skerry speaks fluent gull, which is mostly insults. She translates the gentler ones.'),
  hero('tb_cookie_pottage', 'Cookie Pottage', 'Galley Medic', 'tide', 'support', 'common', [1060, 70, 74, 108, 10, 50, 36, 4], [
    S('Skillet Tap', 0, 'enemy', [dmg(0.85)], 'A friendly bonk.'),
    S('Chowder Rescue', 3, 'lowest_hp_ally', [heal(1.3, 'atk'), CLEANSE], 'Hot chowder that heals the weakest and deletes the sniffles.'),
  ], ['wild', 'closed', 'staff', 'steaming bowls'], 'Cookie is the ship\'s cook and doctor. The distinction matters mostly to the patients.'),
  hero('tb_tick_bosun', 'Tick the Bosun', 'Whistle-Mouth', 'gale', 'support', 'common', [1000, 74, 70, 114, 10, 50, 28, 6], [
    S('Whistle Poke', 0, 'enemy', [dmg(0.85), mtr(3)], 'A shrill whistle that rattles teeth.'),
    S('Hoist the Sails', 3, 'all_allies', [sts('spd_up', 2, 100, 20), mtr(12)], 'A rope-and-whistle call; the squad is suddenly very busy and fast.'),
  ], ['crest', 'round', 'staff', 'billowing pennants'], 'Tick has not stopped whistling since his first day aboard. His crewmates have stopped counting the days.'),

  // ---------------- UNCOMMON (7) ----------------
  hero('tb_glimmer_deepbright', 'Sir Glimmer Deepbright', 'Lanternfish Knight', 'tide', 'warden', 'uncommon', [1150, 78, 88, 94, 11, 54, 34, 8], [
    S('Glimmer Bash', 0, 'enemy', [dmg(0.75, { scale: 'def' })], 'A shield bash that glows annoyingly.'),
    S('Lure Light', 3, 'all_enemies', [sts('taunt', 2, 100), sts('def_up', 2, 100, 25)], 'He dangles a glowing lure; every enemy wants a bite, and none of them get it.'),
    S('Deep Dive Guard', 4, 'all_allies', [sts('shield', 2, 100, 20), heal(0.2, 'hp')], 'Spreads a pressure-proof bubble and a little healing around the squad.'),
  ], ['helm', 'glow', 'spear', 'bobbing lure-light'], 'Glimmer has a glowing lure on his helm and a dignity problem. He cannot sneak; he can only be brilliant.'),
  hero('tb_ravi_riptide', 'Ravi Riptide', 'Undertow Rogue', 'tide', 'striker', 'uncommon', [1000, 98, 66, 108, 16, 64, 22, 12], [
    S('Tug', 0, 'enemy', [dmg(1), mtr(-5)], 'A yank that costs the target a half-step.'),
    S('Riptide Cut', 3, 'enemy', [dmg(1.5, { ignoreDef: 20 }), sts('bleed', 2, 70)], 'Slices where the current is strongest.'),
    S('Undertow', 4, 'all_enemies', [dmg(0.95), sts('spd_down', 2, 75), mtr(-15)], 'Everyone\'s feet are suddenly very heavy and very wet.'),
  ], ['mask', 'slit', 'dagger', 'swirling currents'], 'Ravi picks locks, pockets, and the occasional fight. The tide is his accomplice.'),
  hero('tb_wenna_undertow', 'Wenna Undertow', 'Tidecaller of the Low Moon', 'tide', 'mystic', 'uncommon', [1000, 100, 68, 98, 14, 56, 38, 26], [
    S('Wave Slap', 0, 'enemy', [dmg(1), sts('spd_down', 1, 25)], 'A wave in the face.'),
    S('Low Moon Pull', 3, 'all_enemies', [dmg(0.8), mtr(-12), sts('freeze', 1, 30)], 'The tide drags at their time and sometimes their joints.'),
    S('Drowning Tale', 4, 'enemy', [dmg(1.35), sts('silence', 2, 75), sts('poison', 2, 70)], 'A story so waterlogged it chokes the hearer.'),
  ], ['hood', 'glow', 'orb', 'moonlit ripples'], 'Wenna tells fortunes with seaweed. The seaweed has opinions on fortune and none on her.'),
  hero('tb_dagny_wreckdiver', 'Dagny Wreckdiver', 'Salvage Sniper', 'gale', 'ranger', 'uncommon', [950, 100, 64, 112, 17, 60, 20, 20], [
    S('Barnacle Bolt', 0, 'enemy', [dmg(1)], 'A bolt scavenged from a sunken ship.'),
    S('Salvage Shot', 3, 'lowest_hp_enemy', [dmg(1.7, { ignoreDef: 15 }), sts('mark', 2, 80)], 'Prises the weakest foe\'s armor like a rusty chest.'),
    S('Wreck Cascade', 4, 'random_enemies', [dmg(0.6, { hits: 4 }), sts('spd_down', 2, 40)], 'A rain of wreckage that is mostly accurate.'),
  ], ['crest', 'visor', 'bow', 'driftwood shards'], 'Dagny dives wrecks for the loot and a good story. The ghosts have started charging her rent.'),
  hero('tb_moss_reefwell', 'Chaplain Moss Reefwell', 'Tender of Drowned Prayers', 'tide', 'support', 'uncommon', [1060, 76, 72, 110, 10, 50, 36, 6], [
    S('Blessing Splash', 0, 'enemy', [dmg(0.85), mtr(4)], 'A splash of blessed brine.'),
    S('Tide of Mercy', 3, 'all_allies', [heal(0.9, 'atk'), sts('regen', 3, 100, 8)], 'A calm swell that mends and keeps mending.'),
    S('Wash Away Sins', 4, 'all_allies', [CLEANSE, sts('def_up', 2, 100, 15)], 'A rinse that clears every debuff and toughens skin.'),
  ], ['hood', 'closed', 'staff', 'floating prayer-scrolls'], 'Moss conducts services underwater and is therefore famed for brevity. Nobody has yet said the amen aloud.'),
  hero('tb_fenna_squall', 'Captain Fenna Squall', 'Storm With Opinions', 'gale', 'striker', 'uncommon', [1000, 96, 68, 106, 15, 62, 22, 14], [
    S('Gust Slash', 0, 'enemy', [dmg(1), mtr(5)], 'A swing that pushes her turn along.'),
    S('Squall Flurry', 3, 'enemy', [dmg(0.7, { hits: 3 }), ls(15)], 'Three strikes of crosswind and cutlass.'),
    S('Captain\'s Gale', 4, 'all_enemies', [dmg(1.0), sts('spd_down', 2, 60), sts('spd_up', 2, 100, 20)], 'A great gust that slows foes while she is carried onward.'),
  ], ['crest', 'glow', 'sword', 'storm-cloud cape'], 'Fenna is the captain of a ship called Reasonable Doubt. She has lost the ship twice and the doubt never.'),
  hero('tb_pell_sodden', 'Pell Sodden', 'Archivist of the Drowned Library', 'gale', 'mystic', 'uncommon', [1000, 96, 70, 100, 13, 56, 36, 28], [
    S('Wet Page', 0, 'enemy', [dmg(0.95), sts('weaken', 1, 30)], 'A page so soggy it weighs a kilo.'),
    S('Overdue Notice', 3, 'enemy', [dmg(1.15), sts('mark', 2, 90), mtr(-10)], 'You are late. The library is very strict about this.'),
    S('Ink Tempest', 4, 'all_enemies', [dmg(0.8), DISPEL, sts('silence', 1, 55)], 'Blows the dust off the room and the buffs off the enemy.'),
  ], ['mask', 'round', 'tome', 'swirling pages'], 'Pell\'s library has been underwater for two centuries and is, he insists, not "damaged", merely "rehydrated".'),

  // ---------------- RARE (5) ----------------
  hero('tb_reeve_calamar', 'Reeve Calamar', 'Keeper of the Kraken Chain', 'tide', 'warden', 'rare', [1190, 80, 90, 92, 12, 54, 38, 10], [
    S('Chain Lash', 0, 'enemy', [dmg(0.8, { scale: 'def' }), mtr(-5)], 'A heavy chain that pulls the foe off balance.'),
    S('Kraken Embrace', 3, 'enemy', [dmg(1.2, { scale: 'def' }), sts('stun', 1, 50), sts('taunt', 2, 100)], 'A tentacle-grip that may daze and certainly infuriates.'),
    S('Anchor Down', 4, 'all_allies', [sts('shield', 3, 100, 25), sts('def_up', 2, 100, 20), mtr(10)], 'Drops an anchor of iron resolve around the squad.'),
    P('Tentacle Reflex', 'on_hit', [heal(0.05, 'hp')], 'Shrugs off a hit and swallows a small snack.'),
  ], ['helm', 'slit', 'axe', 'anchor chains'], 'Reeve guards a kraken the size of a cathedral. He insists it is only "a very large pet".'),
  hero('tb_brannoch_stormprow', 'Brannoch Stormprow', 'Figurehead Who Walked Off', 'gale', 'striker', 'rare', [1010, 102, 68, 108, 19, 68, 24, 16], [
    S('Prow Cut', 0, 'enemy', [dmg(1.05), sts('bleed', 1, 35)], 'A hit like a wave breaking.'),
    S('Thunder Gale', 3, 'enemy', [dmg(1.75, { ignoreDef: 25 }), ls(25)], 'A blow that cracks the sky and nibbles at the foe.'),
    S('Storm Breaker', 4, 'all_enemies', [dmg(1.05), sts('spd_down', 2, 65), mtr(10)], 'Calls the storm to bear down on the entire front rank.'),
    P('Wind at the Back', 'on_kill', [sts('spd_up', 2, 100, 20), mtr(30)], 'A kill is a good reason to move faster.'),
  ], ['horns', 'glow', 'sword', 'carved-wood face, storm winds'], 'Brannoch was a ship\'s figurehead until he decided the ship was going the wrong way. He has been walking ever since.'),
  hero('tb_mirelle_hushwater', 'Mirelle Hushwater', 'Siren of Polite Silences', 'tide', 'mystic', 'rare', [1010, 104, 70, 100, 15, 60, 40, 28], [
    S('Soft Note', 0, 'enemy', [dmg(1.05), sts('silence', 1, 35)], 'A very polite note that can ruin a tune.'),
    S('Tidal Lullaby', 3, 'all_enemies', [dmg(0.95), sts('freeze', 1, 35), sts('spd_down', 2, 65)], 'A lullaby that slows the whole line and freezes a few.'),
    S('Hush of Tides', 4, 'enemy', [dmg(1.35), sts('silence', 2, 90), DISPEL], 'Silences, dispels, and apologizes for the inconvenience.'),
    P('Echoing Voice', 'on_turn_start', [mtr(5), sts('shield', 1, 25, 15)], 'Her voice carries and cushions her.'),
  ], ['crown', 'closed', 'orb', 'singing bubbles'], 'Mirelle is a siren who prefers quiet. Sailors still drown, mostly from embarrassment at disturbing her.'),
  hero('tb_isolde_windlass', 'Isolde Windlass', 'Harpooner of the Hundred Winds', 'gale', 'ranger', 'rare', [960, 106, 66, 114, 18, 66, 22, 20], [
    S('Windlass Bolt', 0, 'enemy', [dmg(1.05), mtr(4)], 'A bolt that slightly speeds her next turn.'),
    S('Hundred Winds', 3, 'random_enemies', [dmg(0.7, { hits: 4 }), sts('spd_down', 2, 40)], 'A flurry of harpoons slung from four directions.'),
    S('Leviathan Line', 4, 'lowest_hp_enemy', [dmg(2.3, { ignoreDef: 30 }), sts('bleed', 2, 100)], 'A single weighted harpoon that rarely misses and never apologizes.'),
    P('Fair Winds', 'on_kill', [mtr(40)], 'Kills lift the sails and let her act again sooner.'),
  ], ['crest', 'visor', 'bow', 'whipping rope-lines'], 'Isolde has harpooned weather before. The weather filed a complaint.'),
  hero('tb_marrow_tidewife', 'Marrow the Tidewife', 'Grandmother of the Ebb', 'tide', 'support', 'rare', [1090, 80, 74, 112, 10, 52, 40, 8], [
    S('Knitting Needle', 0, 'enemy', [dmg(0.9), mtr(5)], 'A pointed reminder to stand up straight.'),
    S('Ebb and Flow', 3, 'all_allies', [heal(1.0, 'atk'), sts('spd_up', 2, 100, 15)], 'A warm rising tide of heals and haste.'),
    S('Knit One, Heal One', 4, 'lowest_hp_ally', [heal(1.8, 'atk'), CLEANSE, sts('shield', 2, 100, 20)], 'A woolly blanket that cures the sniffles and stops bullets.'),
    P('Warm Cup of Brine', 'battle_start', [sts('regen', 3, 100, 8)], 'Everyone begins the day with a hot brine tea.', 'all_allies'),
  ], ['hood', 'closed', 'staff', 'drifting knitting-wool'], 'Marrow is older than the harbor and sharper than its rocks. She calls every adult "dear" and every monster "young man".'),

  // ---------------- ULTRA RARE (2) ----------------
  hero('tb_nerith_moonsinger', 'Nerith', 'Drowned Moon-Singer', 'tide', 'mystic', 'ultra_rare', [1100, 104, 74, 102, 18, 70, 40, 30], [
    S('Moonwater', 0, 'enemy', [dmg(1.1), sts('spd_down', 1, 40)], 'A bolt of cold, silver water.'),
    S('Tide-Locked Hymn', 3, 'all_enemies', [dmg(1.0), sts('freeze', 1, 40), mtr(-15)], 'The enemy line stalls as the moon pulls.'),
    S('Song of the Drowned Moon', 5, 'all_enemies', [dmg(2.1, { ignoreDef: 25 }), sts('silence', 2, 85), sts('poison', 3, 100)], 'The moon descends to hear her sing; no one else gets to speak.'),
    P('Lunar Pull', 'on_turn_start', [mtr(8), heal(0.05, 'hp')], 'The tide gives her a little extra with every turn.'),
  ], ['halo', 'glow', 'orb', 'crescent ripples'], 'Nerith sank with her city and kept singing. The moon liked the song so much it stayed.'),
  hero('tb_aldous_lanternkeel', 'Captain Aldous Lanternkeel', 'Last Light of Saltgate', 'gale', 'support', 'ultra_rare', [1150, 84, 82, 114, 12, 54, 40, 10], [
    S('Signal Lantern', 0, 'enemy', [dmg(0.9), mtr(5)], 'Flashes a signal that is rude in six dialects.'),
    S('Following Seas', 3, 'all_allies', [heal(1.2, 'atk'), sts('spd_up', 2, 100, 20)], 'A steady wind restores and quickens his crew.'),
    S('Back From the Deep', 5, 'all_allies', [rev(40), CLEANSE, sts('shield', 3, 100, 25)], 'The fallen rise, rinsed and shielded, to hear his speech.'),
    P('No Sailor Left Behind', 'on_ally_death', [heal(0.15, 'atk'), mtr(25)], 'He refuses to let a crewmate go quietly.', 'all_allies'),
  ], ['halo', 'round', 'staff', 'lantern-light on waves'], 'Aldous kept the Saltgate lantern lit for sixty years after the city drowned. He is very proud of his punctuality.'),
];
