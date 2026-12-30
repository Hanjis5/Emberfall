export const campQuips: string[] = [
  'Wick: "I am not saying the fire is judging us. I am saying it crackles disapprovingly."',
  'Hesper Quill: "That is not where the river goes. I drew it. I would know."',
  'Wick: "Marshmallows are just tiny clouds that have agreed to be eaten."',
  'Hesper Quill: "Do not sit on the map. The map is sensitive."',
  'Wick: "I have been told I am not a good listener. Anyway, as I was saying..."',
  '"Does anyone else hear the lantern humming, or is it just my regrets?"',
  'Wick: "Fun fact: moths love lanterns. Less fun fact: lanterns do not love back."',
  'Hesper Quill: "If one more person asks \'are we there yet\', I will redraw the destination further away."',
  '"I once out-argued a gate. The gate sulked for a week."',
  'Wick: "The Dusk is only scary until you are warm. Then it is just dim."',
  'Hesper Quill: "Everyone wants to find the sun. No one wants to carry the supplies."',
  '"Somebody left a sock by the fire. It is warm. It may have feelings now."',
  'Wick: "Count the stars. Oh, wait. We do not have stars. Count the embers instead."',
  '"You know the best part of the Dusk? Nobody can see my terrible haircut."',
  'Hesper Quill: "A compass points north. A hero points at trouble. Neither is reliable."',
  'Wick: "I have decided to become a mystery. Please do not ask about my plans."',
  '"If we win, I get to sleep for a week. If we lose, I still get to sleep. Win-win."',
  'Pip Hollowbell (from somewhere very far off): "A fire is only a very slow bell."',
  'Wick: "I am great at navigating. Except left. And right. And darkness."',
  '"Tell me again about the sun. Was it really that bright?"',
  'Wick: "Heroes are just people who forgot to be sensible at exactly the right time."',
  '"I made soup. It is mostly hope. Please add salt."',
  'Hesper Quill: "That squirrel has been watching me draw for an hour. I think it wants royalties."',
  'Wick: "Do you ever wonder what the Last Ember dreamed about? I hope it was something warm."',
  '"My feet hurt. My heart hurts. Pass the biscuits."',
  'Hesper Quill: "Scale: one thumb equals one very long walk."',
  'Wick: "Every lantern is brave. Even the broken ones. Especially the broken ones."',
  '"Do not let the fire go out. It has been a long road and it is a very small fire."',
  'Wick: "Whatever the sun costs, we will pay it together. Also, I am not paying for anything, I am a moth."',
  'Wick: "I have flown into the lantern twice today. For science. It hurt both times."',
  'Hesper Quill: "I have mapped three forests, two seas, and one very rude hedge. This road is the worst of them."',
  '"The echoes hum when they are happy. Nobody knows the tune. They hum it anyway."',
  'Wick: "If the sun comes back, I will miss the dark a little. Do not tell the dark."',
  'Hesper Quill: "I asked the forest for directions. It gave me a riddle and a thorn. I consider that a win."',
  '"Somebody should write down what the sun looked like. My hands are busy holding a lantern."',
  'Wick: "I am not small. I am travel-sized."',
];

/** Shown once before the first fight (new-account intro). Chapter 1's own intro below must not repeat these lines. */
export const prologue: string[] = ['The Dusk has lasted longer than any grandmother\'s memory.', 'Your lantern wakes. Wick the lantern-moth wakes with it, and will not stop talking.', 'The road east begins at your feet.'];

export const chapterIntros: Record<number, string[]> = {
  1: ['The last lit window of your village shrinks behind you, then goes out.', 'Ahead, Old Marrow keeps a tollgate on the Dusk Road. He does not accept coins.'],
  2: ['Salt on the wind, lamps beneath the waves.', 'The first Cinder lies in Veshmere, guarded by sailors who smile like locked doors.'],
  3: ['Thornwake does not want visitors. It is polite about it, in a hostile sort of way.', 'The second Cinder sleeps where the trees keep their secrets.'],
  4: ['A ball is held every night for guests who do not exist.', 'The Hollow Court wears masks. Something underneath is far more fragile.'],
  5: ['A sunrise stands on the horizon, golden and impossible.', 'The Dawn Order shines. You are not sure you should trust it.'],
  6: ['Four Cinders, one lantern, one hollow throne.', 'The sun is waiting. So is the cost.'],
};

export const chapterOutros: Record<number, string[]> = {
  1: ['Old Marrow dissolves, and the toll is paid in full. The road east is open.', 'Wick: "That went well. Nobody died. Us included — I checked twice."'],
  2: ['The first Cinder is yours. Freed at last, the Admiral\'s lamps drift up from the wreck and light the harbour on their own.', 'Captain Tarn: "The harbour will remember you. Please do not visit. It is awkward."'],
  3: ['Grandmother Bramblethorn lets you take the second Cinder. "Ask kindly next time," she says, and the forest blinks twice.', 'Wick sneezes spores for a week.'],
  4: ['The Duchess\'s mask falls away, and the Court exhales. The third Cinder warms your lantern.', 'Behind the throne, a music box finishes its tune for the first time in a hundred years.'],
  5: ['The painted dawn peels away, and Sister Candelle holds the fourth Cinder out to you with shaking hands.', 'Aurelian: "Let them see the Dusk. Let them hope anyway. It is braver."'],
  6: ['The Regent has a name again. He says it once, quietly, and the Ember answers.', 'The sun rises, small and real, and every lantern in the world flickers out because it no longer needs to burn.', 'Yours goes out last. That was the price: the light that woke you, gone for good.', 'Wick lands on your shoulder. "Worth it," he says. "Mostly. Shall we find breakfast?"'],
};
