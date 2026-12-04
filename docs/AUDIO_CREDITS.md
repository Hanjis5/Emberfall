# Audio sources

All audio in Emberfall Chronicles is synthesized at runtime by `src/ui/audio.ts` using the browser's WebAudio API (oscillators, filtered noise, envelopes). There are no audio files, no samples and no third-party tracks, so nothing needs a license or attribution. Everything is original to this project.

| Sound | Source (generated in code) |
|---|---|
| Music: camp | Procedural loop, A minor, 72 BPM: sine pad, bass, sparse triangle melody |
| Music: map | Procedural loop, D dorian, 96 BPM: triangle pad, arpeggiated melody, soft kick/hat |
| Music: battle | Procedural loop, E minor, 136 BPM: saw bass, square lead, kick/snare/hat |
| Music: boss | Procedural loop, phrygian-style mode, 148 BPM: heavier bass, saw lead, double kick |
| hit / crit | Pitch-dropped triangle/saw plus bandpassed noise burst |
| heal | Three rising sine notes |
| skill / ult | Rising filtered-noise sweep with triangle/saw; ult adds a sub drop |
| button | Short triangle blip |
| claim | Four-note rising arpeggio with a high noise sparkle |
| summon | Noise swell with a rising sine |
| rare pull | Four-note triangle chord with a bass note |
| ultra rare pull | Wide noise riser, seven-note arpeggio with octave shimmer, long sub drop (the biggest sound) |
| victory / defeat / unlock | Short rising / falling note phrases |

Volume: Settings has separate Music and Sound effects sliders (saved locally; the old single volume value migrates to both).
Music pauses when the app is in the background and starts after the first tap (browser and Android autoplay rules).
