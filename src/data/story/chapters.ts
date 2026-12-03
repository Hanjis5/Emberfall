import type { Chapter, Stage, Reward, RewardItem, GearSlot } from '../../core/types';

type StageSpec = [name: string, story: string[]];
interface ChapterSpec { id: number; name: string; blurb: string; boss: string; pool: string[]; stages: StageSpec[]; }

// Waves: 2 waves on early stages, 3 later; wave size grows with stage index (1..4). Boss stage ends on the boss.
function buildWaves(c: ChapterSpec, i: number): string[][] {
  const waveCount = i <= 3 ? 2 : 3;
  const waves: string[][] = [];
  for (let w = 0; w < waveCount; w++) {
    const n = Math.min(4, 1 + Math.floor((i + w * 1.5) / 3));
    const wave: string[] = [];
    for (let k = 0; k < n; k++) wave.push(c.pool[(i * 3 + w * 2 + k * 5) % c.pool.length]);
    waves.push(wave);
  }
  return waves;
}

const SLOTS: GearSlot[] = ['weapon', 'helm', 'chest', 'boots', 'ring', 'amulet'];

function buildStage(c: ChapterSpec, i: number, spec: StageSpec): Stage {
  const n = (c.id - 1) * 10 + (i - 1); // 0..59
  const t = n / 59;
  const boss = i === 10;
  const gold = Math.round((800 + 5200 * t) / 50) * 50;
  const items: RewardItem[] = [
    { kind: 'gold', amount: boss ? gold * 2 : gold },
    { kind: 'hero_xp', amount: Math.round(150 * (1 + n * 0.15)) * (boss ? 2 : 1) },
    { kind: 'diamonds', amount: boss ? 150 + 30 * (c.id - 1) : 20 + Math.round(40 * t) },
  ];
  if (i === 3) items.push({ kind: 'summon_scroll', tier: 'standard', amount: 1 });
  if (i === 6) items.push({ kind: 'summon_scroll', tier: 'standard', amount: 2 });
  if (i === 9) items.push({ kind: 'summon_scroll', tier: 'premium', amount: 1 });
  if (boss) {
    items.push({ kind: 'summon_scroll', tier: 'premium', amount: 2 });
    items.push({ kind: 'gear', slot: SLOTS[(c.id - 1) % 6], rarity: c.id >= 5 ? 'ultra_rare' : 'rare' });
  }
  const repeat: Reward = { items: [
    { kind: 'gold', amount: Math.round(gold / 4 / 10) * 10 },
    { kind: 'hero_xp', amount: Math.round(40 * (1 + n * 0.12)) },
    { kind: 'shards', amount: boss ? 4 : 1 + (n % 3) },
  ] };
  const base = Math.round(1200 * Math.pow(1.045, n) / 10) * 10;
  let waves = buildWaves(c, i);
  if (boss) {
    waves = [waves[0], waves[1].slice(0, 3), [c.boss]];
    if (c.id === 6) waves = [waves[0], ['hollow_knight', 'grief_wraith'], ['hollow_regent'], [c.boss]];
  }
  return {
    id: `c${c.id}s${i}`, chapter: c.id, index: i, name: spec[0], energy: boss ? 10 : 6, waves,
    firstClear: { items }, repeat, recommendedPower: boss ? Math.round(base * 1.1 / 10) * 10 : base, story: spec[1],
  };
}

const SPECS: ChapterSpec[] = [
  {
    id: 1, name: 'The Dusk Road',
    blurb: 'The sun has been out for longer than anyone alive can say. You wake with a lantern that whispers, and a moth that will not stop talking.',
    boss: 'old_marrow', pool: ['dimmer_wisp', 'lampless_brigand', 'soot_hound', 'tollgate_bogle', 'ash_crow', 'hedge_mender'],
    stages: [
      ['A Lantern Wakes', ['The lantern in your hands is warm. Nothing has been warm in your village since before your grandmother.', '"Hello!" says the moth on its rim. "I am Wick. I am your guide, your conscience, and, regrettably, your snack-finder."', 'Something in the dark has noticed the glow. Time for your first fight.']],
      ['Wick Has Opinions', ['Wick insists the road east is "basically safe, in a poetic sense".', 'It is not safe. It is, however, extremely poetic.']],
      ['The First Echo', ['A fallen champion\'s echo rises from a cairn and clings to your lantern like a shy cat.', '"That is an echo," Wick whispers. "Bind it, and it fights beside you. Also, it judges your cooking."']],
      ['Hounds of the Hearth', ['The soot hounds are not evil, only hungry and badly paid.', 'Wick suggests bribing them with biscuits. You have no biscuits. You have a sword.']],
      ['Hesper Quill Draws a Line', ['A grumpy cartographer is redrawing the map at gunpoint. Her own gunpoint, aimed at a goat.', '"Quill. Hesper Quill. This road is on my map wrong and I take it personally. You, lantern person: walk me east."', 'She joins your hearth, muttering about scale.']],
      ['Brigands Without Lamps', ['The Lampless Brigands rob travellers of their light, which is rude, since there is so little of it.', '"We just wanted to see our own faces," one mutters, and then attacks you anyway.']],
      ['Crows Keep Accounts', ['Ash crows circle overhead, tallying every coin in your purse.', 'Hesper: "Do not make eye contact. They gossip."']],
      ['The Mender\'s Garden', ['A hedge-mender offers tea. The tea is mostly leaves and apology.', 'She warns of a gate ahead where a wraith charges a toll for walking in the dusk.']],
      ['The Cinder Throne\'s Shadow', ['A smoking banner hangs from a milestone. Forgemarshal Kettlebrand\'s pyromancers have been here, collecting shards of the Last Ember for the Throne.', '"Everyone wants the sun back," says Wick. "Nobody agrees on who gets to hold it."']],
      ['Old Marrow\'s Tollgate', ['The Toll-Wraith drifts out of the gate, a ledger in each hand. "Seven coins, or seven years," he drones.', 'Your lantern flares. The echoes in it growl back. Time to settle accounts.']],
    ],
  },
  {
    id: 2, name: 'Salt & Lanterns',
    blurb: 'The drowned city of Veshmere hangs its lanterns beneath the waves. The Tidebound guard the first Cinder, and they are very polite about refusing you.',
    boss: 'brackish_veil', pool: ['brinebound_sailor', 'lantern_eel', 'salt_witch', 'drowned_deckhand', 'coral_knight', 'gull_harrier', 'tidepool_mimic'],
    stages: [
      ['Down to the Shore', ['The road ends at a grey sea. Hesper unfolds a map that is now mostly sea.', '"I did not draw this much water," she says. "The water has been editing."']],
      ['Gull Diplomacy', ['A flock of gull harriers demands a toll in chips. You have chips. They want the other kind.']],
      ['Lamps Beneath the Waves', ['A tidal door opens to a street lit by glowing eels. Wick is delighted and also a little jealous.', 'A deckhand salutes, and then tries to arrest you for trespassing.']],
      ['The Salt Witch\'s Bargain', ['Salt witches trade in tears and secrets. The first is cheaper.', '"I will tell you where the Cinder sleeps," one says, "if you can last three bells in my kitchen."']],
      ['Captain Tarn Does Not Smile', ['Captain Marisol Tarn of the Tidebound wears an expression like a locked door.', '"The Cinder is ours. It keeps the harbour lit. Take it and Veshmere drowns in the dark."', 'She is not lying. That is the awful part.']],
      ['Coral Knights Hold the Line', ['Knights of living coral block the stairs. Their armour sings in the tide.', 'Hesper: "Eight hundred steps. I counted. Do not make me count again."']],
      ['The Mimic in the Chest', ['The treasure chest has teeth. Wick, who flew inside first, is now outside, extremely quickly.', '"It was a very small chest," he says, "and a very large opinion."']],
      ['A Deal Under Glass', ['Tarn offers a truce: the Cinder will light one lantern for you, and only one, if you quiet the Admiral who has gone mad below.', 'You accept. Wick makes a note to renegotiate.']],
      ['The Drowned Lamplighter', ['Admiral Brackish Veil wanders the sunken fleet, still lighting lamps that no ship will ever need.', '"If the lamps go out," he mumbles, "who will find them?"']],
      ['Brackish Veil, Lord of the Wreck', ['The Admiral rises from his flagship, tide-crowned and weeping brine. "Turn back!"', 'You cannot. Behind him the first Cinder pulses like a heart. Fight, then listen.']],
    ],
  },
  {
    id: 3, name: 'Thornwake',
    blurb: 'The Wildroot Circle keeps the second Cinder inside a forest that rearranges itself when you blink. The trees are listening. They are not impressed.',
    boss: 'grandmother_bramblethorn', pool: ['thorn_sprout', 'moss_brute', 'spore_sage', 'bramble_stalker', 'thistle_archer', 'fungal_witch', 'antler_wraith'],
    stages: [
      ['The Forest Blinks', ['You enter Thornwake. When you look back, the path is gone, replaced by a polite little sign: "No."', 'Hesper redraws the map. The forest redraws it again, rudely.']],
      ['Sprouts in Revolt', ['Thorn sprouts squeak and charge. They are very small and incredibly committed.']],
      ['Mushroom Moot', ['A circle of spore sages debates your fate. The vote is tied. The tiebreaker is a snail.', 'The snail votes to fight you. Democracy is cruel.']],
      ['Elder Burdock\'s Riddle', ['Elder Burdock, an old beast-kin with a lichen beard, sits on a stump that is also a chair that is also him.', '"The Cinder is not a thing to be taken. It is a thing to be asked. Ask the forest. It will say no. Ask again."']],
      ['Stalkers in the Brambles', ['Something low and thorned follows you for two hours. Wick names it Gerald. It does not like Gerald.']],
      ['The Antler Wraith', ['A stag of bones crosses your path, crowned with last winter\'s ice.', '"He lost a herd to the Dusk," says Burdock quietly. "He has been walking ever since."']],
      ['Thistle Archers\' Toll', ['Thistle archers rain seed-arrows from the canopy. Everything they hit sprouts something embarrassing.']],
      ['The Witch Beneath the Roots', ['A fungal witch has grown into the root network and knows everything the forest knows, including your embarrassing secret.', '"It is not a secret," says Wick. "I told everyone."']],
      ['Roots Remember', ['The trees, finally, speak. They remember the Last Ember, the warm summers, and the rude crows.', 'Grandmother Bramblethorn is waking. The forest holds its breath.']],
      ['Grandmother Bramblethorn', ['She is vast, ancient, and has opinions about your posture.', '"The sun burned my children," she says. "Why should I help you light it again?"', 'You do not have a good answer yet. You have a better one in your lantern.']],
    ],
  },
  {
    id: 4, name: 'The Masquerade of Nobody',
    blurb: 'The Hollow Court throws a ball every night, for guests who are not there. Behind the porcelain smiles, something in the palace is carefully, desperately tender.',
    boss: 'duchess_absent_faces', pool: ['porcelain_footman', 'cutpurse_shade', 'clockwork_cherub', 'masked_duelist', 'ghost_chambermaid', 'whisper_courtier', 'hourglass_butler'],
    stages: [
      ['An Invitation to No One', ['A black card arrives, addressed to "The Bearer of the Lantern, or whoever is holding it."', '"It is a trap," says Hesper. "It has a very nice font, though."']],
      ['The Doorman Has No Face', ['A porcelain footman bows. His face is a smooth white plate. He asks you to leave your swords at the door and your names at the desk.', 'You keep both. He insists on a duel.']],
      ['Pip Hollowbell', ['A jester in a bell-cap drops from a chandelier. "Soft welcome, little light," he says, so quietly you lean in.', 'Pip is the Regent\'s jester. He tells a joke. It lands like a lullaby. Then he vanishes.']],
      ['Cutpurses in the Cloakroom', ['Your coats are missing. So is your coat rack. So is the wall behind the coat rack.', '"Lovely," Hesper says. "I hate this place."']],
      ['Waltz of Gears', ['The clockwork cherubs play a waltz by firing arrows in time.', 'Wick: "I do not know the steps." You: "Neither does anyone." Dodge.']],
      ['The Chambermaid\'s Secret', ['A ghost chambermaid tidies a bedroom no one has slept in for a hundred years.', '"He still asks for the window left open," she whispers. "In case the sun returns."', 'You pause. This is not what you expected from the villain\'s palace.']],
      ['Whispers in the Gallery', ['The courtiers murmur behind painted fans. They are not cruel. They are afraid, and tired, and still dressed for dinner.']],
      ['The Hourglass Hall', ['The butler turns a great hourglass. Sand falls upward. "The Regent\'s hours are all the same hour," he says.', '"The hour he lost something." Hesper does not make a joke.']],
      ['What the Court Hides', ['Behind the throne room curtain: a nursery. Dust, small shoes, a lullaby music box that plays only half a tune.', 'The Court is not hiding a weapon. It is hiding a grief.']],
      ['The Duchess of Absent Faces', ['The Duchess removes her mask. There is only a pale reflection of you.', '"We keep the masks on so he cannot see how much we miss her," she says. "Please. Do not make us stop."', 'You must. The Cinder here is behind her.']],
    ],
  },
  {
    id: 5, name: 'False Dawn',
    blurb: 'The Dawn Order keeps a painted sunrise glowing over their monastery. It warms the people and feeds them hope. It is also a lie, and the Order knows.',
    boss: 'high_luminant_aurelian', pool: ['dawn_acolyte', 'gilt_sentinel', 'sunwarden_lancer', 'candle_choir', 'mirror_penitent', 'halo_zealot', 'ember_scribe'],
    stages: [
      ['The Painted Sunrise', ['Light on the horizon! Colour! Warmth! The crowd weeps with joy.', '"It is very pretty," says Wick, and then, much quieter: "It does not cast shadows."']],
      ['Acolytes with Open Hands', ['The Dawn Order\'s acolytes sing hymns and heal anything that walks within twenty paces. You are walking within twenty paces. They are smiling.']],
      ['Sister Candelle', ['Sister Candelle has kind eyes and ink-stained hands.', '"The dawn is not real," she admits. "But the people need to wake up for something. Hope is a muscle. We keep it working."', 'You do not know whether to argue or hug her.']],
      ['Gilt Sentinels', ['Gold-leaf guardians stand at every gate. They are paper-thin, and very, very shiny.', 'Hesper: "I could map their weaknesses. They are all wearing them on the front."']],
      ['Lancers of Noon', ['Sunwarden lancers charge across a field of wheat that is painted on the ground. The charge is real.']],
      ['The Mirror Penitents', ['Penitents with cracked mirrors reflect your lantern back at you. It is brighter. It is also lying.', '"Everything the Order shows you is true," says a mirror, "from a certain angle."']],
      ['The Candle Choir', ['The choir sings by burning their own candles down. Each note is a little shorter than the last.', '"Fifty years," Sister Candelle says. "We are almost out of wax."']],
      ['The Scribe\'s Revision', ['An ember scribe edits the chronicle of the world, replacing "dusk" with "morning" wherever it appears.', 'Wick rewrites it back with a very small, very angry leg.']],
      ['The Truth in the Vaults', ['In the vault: the real Cinder. It is nearly dead, kept under the painted sky like a sleeping child.', '"If the people learn the dawn is false, they will lose hope," Aurelian says. "If we light the Cinder, it dies."']],
      ['High Luminant Aurelian Vael', ['"I have lied for forty years so that no one would have to cry alone," he says. His halo flickers.', '"Take it from me, and you take every morning they have left."', 'You will not take their mornings. You will give them a real one.']],
    ],
  },
  {
    id: 6, name: 'The Hollow Regent',
    blurb: 'Four Cinders warm your lantern. The last Ember sleeps in the Regent\'s hollow keep. Relighting the sun will cost something. You must decide what.',
    boss: 'hollow_regent_unmasked', pool: ['hollow_knight', 'grief_wraith', 'ashen_titan', 'cinder_husk', 'fallen_echo', 'hollow_herald'],
    stages: [
      ['Four Cinders, One Road', ['The factions march together, grumbling. Captain Tarn, Elder Burdock, Sister Candelle, Forgemarshal Kettlebrand: four people who agree on nothing but you.', '"It is a miracle," Hesper says, "or a very elaborate hostage situation."']],
      ['The Keep Without a Name', ['The Regent\'s keep has no gate. Its stones have forgotten what they were holding up.', 'Wick: "I do not like this. This place does not even have a smell."']],
      ['Knights of Nothing', ['Hollow knights stand in empty armour, still guarding something none of them remember.']],
      ['The Weeping Hall', ['Grief wraiths line the hall in long veils. They do not attack. They simply cry, and the crying hurts.']],
      ['Pip\'s Lullaby', ['Pip Hollowbell steps out, bells silent. "He used to laugh," he says. "I was hired to make him laugh. I failed for a hundred years."', 'He lets you pass. He asks you to be gentle.']],
      ['Ashen Titan', ['A titan of cooled slag guards the stair, the shell of a fire that burned out. Kettlebrand salutes it, quietly.']],
      ['The Fallen Return', ['The echoes of fallen champions line the corridor, banners in hand. Your lantern hums back at every one of them.', '"They are not here to stop us," Wick says. "They are here to see."']],
      ['The Herald of Silence', ['The Hollow Herald reads a decree: the world must remain in Dusk. The decree is smudged. It has been read ten thousand times.']],
      ['The Cost of Light', ['At the throne\'s foot: the Last Ember, whole and dim. Wick explains the thing he has avoided saying since the first chapter.', '"To relight it, a Lantern-Bearer must burn it with a piece of themselves. Not their life. Their… ordinary. Something small and dear."', 'You think about what that might be. Then you step forward.']],
      ['The Hollow Regent', ['The Regent is a king in an empty crown, hollow where his name should be. "Leave the Ember dead," he says. "Light shows me what I lost."', 'He fights, and as he fights the iron falls away, and beneath it is a man who only wanted to stop hurting.', 'Fight him, name him, and relight the sun.']],
    ],
  },
];

export const chapters: Chapter[] = SPECS.map((c) => ({
  id: c.id, name: c.name, blurb: c.blurb, boss: c.boss,
  stages: c.stages.map((s, idx) => buildStage(c, idx + 1, s)),
}));
