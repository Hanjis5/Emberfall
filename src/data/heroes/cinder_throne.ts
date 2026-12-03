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

const FACTION: FactionId = 'cinder_throne';
const BASE = ['#b8321f', '#2a1210', '#ffb347'];
const SEED0 = 1000;

export const cinderThroneHeroes: HeroDef[] = [
  // ---------------- COMMON (10) ----------------
  hero('ct_bram_ashgrip', 'Bram Ashgrip', 'The Walking Brazier', 'ember', 'warden', 'common', [1180, 72, 88, 92, 10, 50, 32, 6], [
    S('Hearth Slam', 0, 'enemy', [dmg(1)], 'He hits you with a lit stove. Sometimes the stove is also him.'),
    S('Stoke the Coals', 3, 'self', [sts('def_up', 2, 100, 30), sts('taunt', 2), heal(0.12, 'hp')], 'Bram breathes in, glows, and dares everyone to try.'),
  ], ['helm', 'round', 'axe', 'glowing coal-cracks'], 'Bram was a hearth-warden until the Dusk made every room cold, so he became the room. Soldiers lean on him for warmth and, grudgingly, for protection.'),
  hero('ct_mortimer_flue', 'Mortimer Flue', 'Chimney Sentinel', 'umbra', 'warden', 'common', [1120, 76, 82, 90, 12, 52, 28, 10], [
    S('Brush-Off', 0, 'enemy', [dmg(0.95), sts('spd_down', 1, 25)], 'A long-handled sweep that leaves a smudge and a bruise.'),
    S('Soot Shroud', 4, 'all_allies', [sts('shield', 2, 100, 15), sts('spd_down', 2, 50)], 'He shakes out his coat; allies are shielded, and everyone smells like a fireplace.'),
  ], ['hood', 'slit', 'spear', 'drifting soot flakes'], 'Mortimer has guarded one chimney for forty years and cannot be convinced the throne room has moved. Nobody has the heart to tell him the roof is gone.'),
  hero('ct_sal_slagbrow', 'Sal Slagbrow', 'Foundry Brawler', 'ember', 'striker', 'common', [1000, 96, 66, 100, 14, 62, 18, 8], [
    S('Slag Jab', 0, 'enemy', [dmg(1), ls(5)], 'Short, hot, and rude.'),
    S('Molten Haymaker', 3, 'enemy', [dmg(1.6), sts('burn', 2, 70)], 'A swing wound up since breakfast; the burn is a free sample.'),
  ], ['horns', 'glow', 'axe', 'dripping slag'], 'Sal lost a bar-fight to a cauldron and has been angry at molten metal ever since. She hits things to prove a point; the point is usually "ouch".'),
  hero('ct_vesper_kilnblade', 'Vesper Kilnblade', 'Quiet Edge of the Furnace', 'umbra', 'striker', 'common', [920, 92, 62, 108, 18, 66, 20, 14], [
    S('Pinprick', 0, 'enemy', [dmg(0.9, { ignoreDef: 10 })], 'Polite, precise, and slightly insulting.'),
    S('Shadow Shank', 3, 'enemy', [dmg(1.3, { ignoreDef: 30 }), sts('bleed', 2, 80)], 'Slips between armor plates where the furnace light does not reach.'),
  ], ['mask', 'slit', 'dagger', 'blade-shaped shadows'], 'Vesper insists she is a "discreet metalworker". Her clients insist she is a problem. The coin spends the same either way.'),
  hero('ct_pim_wickwhisper', 'Pim Wickwhisper', 'Apprentice of Small Flames', 'ember', 'mystic', 'common', [960, 94, 64, 98, 12, 54, 30, 22], [
    S('Candle Prod', 0, 'enemy', [dmg(1, { scale: 'atk' })], 'A wick on a stick. It is more dangerous than it sounds.'),
    S('Candle Hex', 3, 'enemy', [dmg(1.1), sts('silence', 2, 75), sts('burn', 2, 50)], 'She blows out your confidence and lights your hair.'),
  ], ['hood', 'round', 'staff', 'floating candle stubs'], 'Pim talks to flames and, worryingly, they talk back. Mostly they complain about drafts.'),
  hero('ct_odalys_greyveil', 'Odalys Greyveil', 'Reader of Dust', 'umbra', 'mystic', 'common', [980, 90, 68, 96, 14, 56, 36, 24], [
    S('Dust Whisper', 0, 'enemy', [dmg(0.95), sts('weaken', 1, 30)], 'A sneeze-inducing curse.'),
    S('Dust Vision', 4, 'enemy', [sts('mark', 3), sts('weaken', 2, 85), mtr(-10)], 'She reads your future in the ash on your boots, then spoils it.'),
  ], ['hood', 'closed', 'orb', 'floating ash glyphs'], 'Odalys predicts the future by studying what falls off it. Her forecasts are accurate and deeply unwelcome at dinner.'),
  hero('ct_tamsin_sparkwright', 'Tamsin Sparkwright', 'Flint Volley Specialist', 'ember', 'ranger', 'common', [900, 98, 60, 106, 16, 58, 16, 14], [
    S('Flint Snap', 0, 'enemy', [dmg(1)], 'Click. Spark. Regret.'),
    S('Flint Volley', 3, 'random_enemies', [dmg(0.65, { hits: 3 })], 'Three sparks in quick succession, aimed with optimism.'),
  ], ['crest', 'round', 'bow', 'trailing sparks'], 'Tamsin once started a bonfire with a sneeze and a bad attitude. The Throne signed her up before the smoke cleared.'),
  hero('ct_corvin_cindershaft', 'Corvin Cindershaft', 'Smoke-Arrow Poacher', 'gale', 'ranger', 'common', [930, 90, 64, 112, 16, 52, 20, 20], [
    S('Quiet Nock', 0, 'enemy', [dmg(1), mtr(5)], 'Each shot nudges the tempo in his favor.'),
    S('Smoke Arrow', 3, 'enemy', [dmg(1.25), sts('spd_down', 2, 80), mtr(-15)], 'The arrow trails thick smoke; targets stumble, cough, and queue up late.'),
  ], ['hood', 'visor', 'bow', 'curling smoke trails'], 'Corvin poaches from the Throne\'s own hunting grounds and calls it "market research". He has never once been caught, only mildly glared at.'),
  hero('ct_nib_bellows', 'Nib Bellows', 'Hearth-Boy of Great Importance', 'ember', 'support', 'common', [1000, 72, 70, 112, 10, 50, 28, 4], [
    S('Puff', 0, 'enemy', [dmg(0.8), mtr(3)], 'A very small gust of very warm air.'),
    S('Bellows Boost', 3, 'ally', [sts('atk_up', 2, 100, 25), mtr(20)], 'Pumps the bellows until an ally practically levitates, then pushes them forward.'),
  ], ['crest', 'round', 'staff', 'puffing cinders'], 'Nib has been told he is the youngest member of the Throne\'s fire-tenders. He has also been told to stop touching the bellows. He is not listening.'),
  hero('ct_hester_ladlewick', 'Hester Ladlewick', 'Soup-Ladle Medic', 'verdant', 'support', 'common', [1060, 70, 74, 108, 10, 50, 38, 6], [
    S('Ladle Rap', 0, 'enemy', [dmg(0.85)], 'A tap on the head. "That\'s for not eating."'),
    S('Hearty Broth', 3, 'lowest_hp_ally', [heal(1.3, 'atk'), CLEANSE], 'A thick broth that heals the weakest and washes away the ickies.'),
  ], ['wild', 'closed', 'staff', 'steam curls'], 'Hester believes every wound is a hunger in disguise. Surprisingly often, she is right; the rest of the time, she is still feeding you.'),

  // ---------------- UNCOMMON (7) ----------------
  hero('ct_griselda_anvil', 'Griselda Anvil', 'Dame of the Tempering Hall', 'ember', 'warden', 'uncommon', [1150, 78, 88, 94, 11, 54, 34, 8], [
    S('Tempering Strike', 0, 'enemy', [dmg(0.7, { scale: 'def' })], 'Her armor does the hitting; she merely supervises.'),
    S('Quench', 3, 'enemy', [dmg(1.2, { scale: 'def' }), sts('weaken', 2, 70), sts('def_up', 2, 100, 20)], 'Hot plate meets cold water; the enemy gets weaker and she gets sturdier.'),
    S('Forge Wall', 4, 'all_allies', [sts('shield', 2, 100, 20), sts('regen', 2, 100, 10)], 'Raises a wall of half-cooled iron around the squad.'),
  ], ['helm', 'visor', 'axe', 'hammer-struck plates'], 'Griselda taught three emperors how to hold a hammer and zero how to say thank you. She keeps score.'),
  hero('ct_rook_pyremark', 'Rook Pyremark', 'Duelist With Excellent Hair', 'ember', 'striker', 'uncommon', [1000, 98, 66, 106, 16, 64, 22, 12], [
    S('Flourish', 0, 'enemy', [dmg(1), mtr(5)], 'He says it is footwork. It is mostly hair.'),
    S('Lunging Pyre', 3, 'enemy', [dmg(0.8, { hits: 2 }), ls(25)], 'Two quick thrusts that feed him warmth from your wound.'),
    S('Cinder Dash', 4, 'enemy', [dmg(1.5), mtr(30)], 'A spectacular entrance that conveniently ends with him moving again soon.'),
  ], ['crest', 'glow', 'sword', 'flame-edged cloak'], 'Rook has fought forty-one duels and won forty. The forty-first, against a goat, is not discussed.'),
  hero('ct_thaddeus_inkwell', 'Thaddeus Inkwell', 'Clerk of the Black Ledgers', 'umbra', 'mystic', 'uncommon', [1000, 100, 68, 98, 14, 56, 38, 26], [
    S('Red-Ink Remark', 0, 'enemy', [dmg(1), sts('weaken', 1, 25)], 'A strongly worded correction.'),
    S('Audit of Debts', 3, 'all_enemies', [dmg(0.75), sts('weaken', 2, 60)], 'Everyone in the room owes him something. Mostly their composure.'),
    S('Foreclose', 4, 'enemy', [DISPEL, sts('silence', 2, 85), dmg(1.1)], 'Repossesses every buff and the ability to speak.'),
  ], ['mask', 'round', 'tome', 'floating ledger pages'], 'Thaddeus can recall the interest on a loan from three Ages ago. He is, naturally, owed a candle by every ghost he meets.'),
  hero('ct_ilsa_torchfoot', 'Ilsa Torchfoot', 'Scout of the Signal Line', 'ember', 'ranger', 'uncommon', [950, 100, 64, 112, 17, 60, 20, 18], [
    S('Bright Shot', 0, 'enemy', [dmg(1)], 'Aim, release, wave.'),
    S('Signal Flare', 3, 'all_enemies', [dmg(0.5), sts('mark', 2, 90)], 'A flare so bright every enemy gets marked and mildly offended.'),
    S('Pinpoint Shot', 4, 'lowest_hp_enemy', [dmg(2.1, { ignoreDef: 20 })], 'Finishes the weakest foe with a single, very rude arrow.'),
  ], ['crest', 'visor', 'bow', 'torch-sparks'], 'Ilsa runs the Throne\'s signal line by sprinting between towers with a torch. The sprinting is the part she complains about.'),
  hero('ct_wren_emberlay', 'Wren Emberlay', 'Cantor of the Warm Hymn', 'ember', 'support', 'uncommon', [1060, 76, 72, 110, 10, 50, 34, 6], [
    S('Earworm Hum', 0, 'enemy', [dmg(0.85), mtr(4)], 'A hum so annoyingly catchy it gets into your head.'),
    S('Warm Hymn', 3, 'all_allies', [heal(0.9, 'atk'), sts('regen', 2, 100, 8)], 'A soothing chorus that mends everyone a little and keeps mending.'),
    S('Rousing Verse', 4, 'all_allies', [CLEANSE, sts('atk_up', 2, 100, 20)], 'Cleans up the squad and fills them with inappropriate confidence.'),
  ], ['crown', 'closed', 'staff', 'drifting song-embers'], 'Wren leads hymns that nobody asked for and everybody joins. Her singing has relit three lanterns and exactly one bad mood.'),
  hero('ct_gus_smeltmore', 'Gus Smeltmore', 'Overtime Enthusiast', 'ember', 'striker', 'uncommon', [1080, 94, 72, 100, 14, 60, 24, 10], [
    S('Tongs Swing', 0, 'enemy', [dmg(1)], 'Pinch, lift, and throw.'),
    S('Pour the Crucible', 3, 'all_enemies', [dmg(0.85), sts('burn', 2, 55)], 'A ladle of liquid metal across the whole front line.'),
    S('Forge Overtime', 4, 'enemy', [dmg(2), sts('stun', 1, 35), sts('def_up', 2, 100, 15)], 'A shift that never ends; the foe is smacked, possibly stunned, and Gus is toughened by spite.'),
  ], ['helm', 'slit', 'axe', 'molten ladle drips'], 'Gus has not clocked out in eleven years. His union rep stopped asking and started bringing snacks.'),
  hero('ct_linnet_gloam', 'Linnet Gloam', 'Mapmaker of Dim Places', 'umbra', 'mystic', 'uncommon', [1000, 96, 70, 100, 13, 56, 36, 28], [
    S('Ink Flick', 0, 'enemy', [dmg(1)], 'A snap of the wrist, a splatter of dark ink.'),
    S('Ink Blot', 3, 'enemy', [dmg(0.9), sts('poison', 3, 80), sts('spd_down', 2, 60)], 'A blot that spreads through the enemy and the road ahead.'),
    S('Vanishing Margin', 4, 'ally', [sts('invulnerable', 1), mtr(15)], 'She erases an ally from the map for one turn, then draws them back in a better position.'),
  ], ['hood', 'visor', 'tome', 'ink-blot constellations'], 'Linnet draws maps of places that are only there when it is dark. Her compass points to whichever direction is most awkward.'),

  // ---------------- RARE (5) ----------------
  hero('ct_hale_brandt', 'Forgemaster Hale Brandt', 'Hammer of the Hundred Hearths', 'ember', 'warden', 'rare', [1190, 80, 90, 92, 12, 54, 38, 10], [
    S('Hearthstone Smash', 0, 'enemy', [dmg(0.8, { scale: 'def' }), mtr(-5)], 'A hammer strike that drags down the tempo.'),
    S('Molten Bulwark', 4, 'all_allies', [sts('shield', 3, 100, 25), sts('def_up', 2, 100, 20)], 'Pours liquid steel into a shell around the squad.'),
    S('Rivet Rain', 3, 'all_enemies', [dmg(0.9, { scale: 'def' }), sts('taunt', 1, 100)], 'Flings red-hot rivets. Everyone is now very angry at Hale.'),
    P('Heat Treated', 'on_low_hp', [sts('shield', 3, 100, 30), heal(0.2, 'hp')], 'When pushed to the brink, he tempers himself.'),
  ], ['helm', 'visor', 'axe', 'glowing rivets'], 'Hale has forged eight thousand nails and a crown. He is proudest of the nails.'),
  hero('ct_ione_ashblade', 'Ione Ashblade', 'The Sword That Forgot Scabbards', 'umbra', 'striker', 'rare', [1010, 100, 68, 108, 19, 68, 24, 16], [
    S('Ash Cut', 0, 'enemy', [dmg(1.05), sts('bleed', 1, 35)], 'A clean slice that leaves a dusty line.'),
    S('Ember Eclipse', 3, 'enemy', [dmg(1.7, { ignoreDef: 25 }), ls(30)], 'A lunge from a shadow that feeds on the cut.'),
    S('Scabbard? Never Heard of It', 4, 'all_enemies', [dmg(1.05), sts('bleed', 2, 65), mtr(10)], 'Swinging in a wide arc while dragging her own momentum into the next turn.'),
    P('Edge of Dusk', 'on_kill', [sts('atk_up', 2, 100, 25), mtr(30)], 'Each kill sharpens her mood and her blade.'),
  ], ['mask', 'glow', 'sword', 'sword-shaped ash trails'], 'Ione lost her scabbard in her first duel and gained a reputation instead. She still does not own a replacement.'),
  hero('ct_zosia_vantblaze', 'Zosia Vantblaze', 'Lecturer in Controlled Disasters', 'ember', 'mystic', 'rare', [1010, 104, 70, 100, 15, 60, 40, 28], [
    S('Footnote of Fire', 0, 'enemy', [dmg(1.05), sts('burn', 1, 40)], 'A small correction, in flame.'),
    S('Controlled Disaster', 3, 'all_enemies', [dmg(1.0), sts('burn', 3, 70)], 'Ninety percent controlled. The other ten percent is the lecture.'),
    S('Pop Quiz', 4, 'enemy', [dmg(1.3), sts('silence', 2, 90), sts('weaken', 2, 70)], 'A question nobody can answer because their mouth is on fire.'),
    P('Tenure', 'on_turn_start', [mtr(5), sts('atk_up', 1, 25, 15)], 'Her authority grows steadily and mostly unwarranted.'),
  ], ['crown', 'round', 'tome', 'chalk-and-flame glyphs'], 'Zosia teaches at the Cinder Academy and is the reason it has a fire-safety wing. The wing is on fire.'),
  hero('ct_selwyn_duskeye', 'Selwyn Duskeye', 'Duke of Excessive Aim', 'ember', 'ranger', 'rare', [960, 106, 66, 114, 18, 66, 22, 20], [
    S('Gentle Hint', 0, 'enemy', [dmg(1.05)], 'A courteous arrow that arrives before the apology.'),
    S('Dusk Barrage', 3, 'random_enemies', [dmg(0.7, { hits: 4 })], 'Four arrows, politely distributed.'),
    S('The Long Fire', 4, 'lowest_hp_enemy', [dmg(2.3, { ignoreDef: 30 }), sts('burn', 2, 100)], 'A single flaming bolt from three counties away.'),
    P('Overkill Etiquette', 'on_kill', [mtr(40)], 'Killing is rude, so he does it quickly and gets back to his tea.'),
  ], ['crest', 'visor', 'bow', 'tea-steam and arrows'], 'Selwyn once felled a stag in the next county to avoid disturbing a picnic. The picnic still doesn\'t know.'),
  hero('ct_odile_wickhand', 'Odile Wickhand', 'Lamplighter-General', 'ember', 'support', 'rare', [1090, 80, 74, 112, 10, 52, 40, 8], [
    S('Wick Tap', 0, 'enemy', [dmg(0.9), mtr(5)], 'A gentle tap with a very hot taper.'),
    S('Light the Lamps', 3, 'all_allies', [heal(1.0, 'atk'), sts('spd_up', 2, 100, 15)], 'Every lantern in range blooms; allies mend and hurry.'),
    S('Snuff the Shadows', 4, 'all_allies', [CLEANSE, sts('shield', 2, 100, 20), mtr(10)], 'Dispels the dark things that cling to her troops.'),
    P('Standing Order', 'battle_start', [sts('regen', 3, 100, 8)], 'Begins each battle with a warm routine.', 'all_allies'),
  ], ['crown', 'round', 'staff', 'floating lamp-lights'], 'Odile commands every lamp in the empire and has named most of them. Do not ask about the one called Gerald.'),

  // ---------------- ULTRA RARE (2) ----------------
  hero('ct_ignatia_ashcrown', 'Ignatia Ashcrown', 'The Soot Empress', 'ember', 'striker', 'ultra_rare', [1120, 100, 76, 108, 20, 70, 32, 20], [
    S('Imperial Scorch', 0, 'enemy', [dmg(1.1), sts('burn', 2, 50)], 'A royal glare that sets things on fire, formally.'),
    S('Decree of Cinders', 3, 'all_enemies', [dmg(1.0), sts('weaken', 2, 70), mtr(-15)], 'A written order that the enemy will be late, weak, and slightly singed.'),
    S('Coronation of Cinders', 5, 'all_enemies', [dmg(2.2, { ignoreDef: 30 }), sts('burn', 3, 100), ls(20)], 'The crown ignites and so does everything in the room. The Empress feeds on the blaze.'),
    P('Heir to the Last Ember', 'on_kill', [sts('atk_up', 2, 100, 30), heal(0.1, 'hp'), mtr(25)], 'Every fallen foe fuels her claim to the flame.'),
  ], ['crown', 'glow', 'sword', 'burning crown-shards'], 'Ignatia took the throne after a very short, very dramatic argument. She still insists the Last Ember wanted her to have it.'),
  hero('ct_perpetua_cindermother', 'Perpetua Cindermother', 'Keeper of the Second Chance', 'ember', 'support', 'ultra_rare', [1150, 84, 82, 114, 12, 54, 40, 10], [
    S('Kindly Ember', 0, 'enemy', [dmg(0.9), mtr(5)], 'A warm, disapproving pat.'),
    S('Mother\'s Mending', 3, 'all_allies', [heal(1.3, 'atk'), CLEANSE], 'Heals everyone and tuts at the mess.'),
    S('Second Chance', 5, 'all_allies', [rev(40), heal(1.2, 'atk'), sts('shield', 2, 100, 25)], 'Brings fallen allies back at 40% HP and wraps the whole squad in a warm shield.'),
    P('Nobody Leaves Hungry', 'on_ally_death', [sts('regen', 3, 100, 10), mtr(20)], 'Her grief is quick, practical, and followed by soup.', 'all_allies'),
  ], ['halo', 'closed', 'staff', 'phoenix-feather embers'], 'Perpetua is said to have been buried three times and bored of it every time. She has since taken to returning other people instead.'),
];
