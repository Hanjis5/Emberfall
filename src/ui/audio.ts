// Procedural audio: every sound and music loop is synthesized with WebAudio at runtime (no audio files, no third-party assets).
import { loadUiSettings } from './util';
import type { Element, Role } from '../core/types';
import { mulberry32 } from '../core/rng';

export type Theme = 'camp' | 'map' | 'battle' | 'boss';
export type Sfx = 'hit' | 'crit' | 'heal' | 'skill' | 'ult' | 'button' | 'claim' | 'summon' | 'flipRare' | 'flipUltra' | 'victory' | 'defeat' | 'unlock';

let ctx: AudioContext | null = null;
let musicBus: GainNode | null = null;
let sfxBus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let theme: Theme | null = null;
let wanted: Theme | null = null;
let timer = 0;
let nextT = 0;
let step = 0;
let hidden = false;

const MIDI = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

function ensure(): AudioContext | null {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch { return null; }
  buildGraph(ctx);
  return ctx;
}

function buildGraph(c: BaseAudioContext): void {
  musicBus = c.createGain(); sfxBus = c.createGain();
  const comp = c.createDynamicsCompressor();
  musicBus.connect(comp); sfxBus.connect(comp); comp.connect(c.destination);
  noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < d.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = (seed / 4294967296) * 2 - 1; }
  applyVolumes();
}

/** QA trace of every sound request (epoch seconds), capped; lets a silent screen recording be scored afterwards. */
export interface AudioCue { t: number; kind: 'sfx' | 'music'; name: string | null; element?: Element; role?: Role }
export const audioLog: AudioCue[] = [];
const logCue = (kind: AudioCue['kind'], name: string | null, v: SfxVariant = {}): void => { if (audioLog.length < 2000) audioLog.push({ t: (performance.timeOrigin + performance.now()) / 1000, kind, name, ...v }); };

/** Renders cues (t in seconds from 0) with the real synth into a buffer using an OfflineAudioContext. Used to add sound to headless recordings. */
export async function renderOffline(cues: AudioCue[], seconds: number, rate = 32000): Promise<AudioBuffer> {
  const saved = { ctx, musicBus, sfxBus, noiseBuf };
  lastPlayed.clear();
  const oc = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  ctx = oc as unknown as AudioContext; buildGraph(oc);
  const sorted = [...cues].sort((x, y) => x.t - y.t);
  let cur: Theme | null = null, curT = 0;
  const flush = (end: number): void => {
    if (!cur) return;
    const s = SONGS[cur], beat = 60 / s.bpm / 4;
    let st = 0;
    for (let tt = curT; tt < end; tt += beat) { scheduleStep(s, st, tt); st = (st + 1) % 64; }
  };
  for (const c of sorted) {
    if (c.kind === 'music') {
      const th = c.name as Theme | null;
      if (th === cur) continue;
      flush(c.t); cur = th; curT = c.t;
    } else playSfx(c.name as Sfx, c.t, { element: c.element, role: c.role });
  }
  flush(seconds);
  try { return await oc.startRendering(); }
  finally { ctx = saved.ctx; musicBus = saved.musicBus; sfxBus = saved.sfxBus; noiseBuf = saved.noiseBuf; }
}

export function applyVolumes(): void {
  if (!ctx || !musicBus || !sfxBus) return;
  const s = loadUiSettings();
  musicBus.gain.setTargetAtTime((s.music / 100) ** 2 * 0.55, ctx.currentTime, 0.05);
  sfxBus.gain.setTargetAtTime((s.sfx / 100) ** 2 * 0.9, ctx.currentTime, 0.05);
}

// Per-sound pitch and volume multipliers; set by playSfx for the duration of one synchronous sfx build, 1 otherwise (music).
let pitchMul = 1, gainMul = 1;

function tone(bus: GainNode, t: number, freq: number, dur: number, type: OscillatorType, vol: number, opts: { attack?: number; slideTo?: number; detune?: number } = {}): void {
  const c = ctx!; const o = c.createOscillator(); const g = c.createGain();
  freq *= pitchMul; vol *= gainMul;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (opts.slideTo) o.frequency.exponentialRampToValueAtTime(opts.slideTo * pitchMul, t + dur);
  if (opts.detune) o.detune.value = opts.detune;
  const a = opts.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(bus); o.start(t); o.stop(t + dur + 0.05);
}

function noise(bus: GainNode, t: number, dur: number, vol: number, filt: { type: BiquadFilterType; f: number; to?: number; q?: number }): void {
  const c = ctx!; const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  vol *= gainMul;
  const f = c.createBiquadFilter(); f.type = filt.type; f.frequency.setValueAtTime(filt.f * pitchMul, t); f.Q.value = filt.q ?? 0.8;
  if (filt.to) f.frequency.exponentialRampToValueAtTime(filt.to * pitchMul, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(bus); s.start(t); s.stop(t + dur + 0.05);
}

export interface SfxVariant { element?: Element; role?: Role }

// Combat SFX mix: hits/heals about 30% quieter than before, skills about 60% quieter. Crit, ult and victory stay louder, with little or no jitter, so they stand out.
// jitter = random pitch spread (+/- fraction) and volume spread; gap = minimum seconds between two plays of the same sound (rate limit).
const MIX: Partial<Record<Sfx, { gain: number; pitchJitter: number; gainJitter: number; gap: number }>> = {
  hit: { gain: 0.7, pitchJitter: 0.09, gainJitter: 0.15, gap: 0.07 },
  skill: { gain: 0.38, pitchJitter: 0.07, gainJitter: 0.15, gap: 0.16 },
  heal: { gain: 0.7, pitchJitter: 0.05, gainJitter: 0.1, gap: 0.12 },
  crit: { gain: 0.8, pitchJitter: 0.03, gainJitter: 0.05, gap: 0.1 },
  ult: { gain: 0.8, pitchJitter: 0, gainJitter: 0, gap: 0.3 },
  victory: { gain: 0.9, pitchJitter: 0, gainJitter: 0, gap: 0 },
};
// Role shifts the skill pitch (semitones) so wardens sound heavy and rangers sharp; element picks the timbre.
const ROLE_SEMITONES: Record<Role, number> = { warden: -4, striker: -1, mystic: 2, ranger: 4, support: 1 };
const lastPlayed = new Map<Sfx, number>();
const sfxRng = mulberry32(0x5f3759df);
const jitter = (spread: number): number => 1 + (sfxRng() * 2 - 1) * spread;

export function sfx(name: Sfx, variant: SfxVariant = {}): void {
  logCue('sfx', name, variant);
  const c = ensure(); if (!c || !sfxBus || hidden) return;
  if (c.state === 'suspended') void c.resume();
  playSfx(name, c.currentTime, variant);
}

function skillVariant(b: GainNode, t: number, el: Element): void {
  switch (el) {
    case 'ember': noise(b, t, 0.26, 0.32, { type: 'bandpass', f: 1400, to: 3800, q: 1.2 }); tone(b, t, 260, 0.22, 'sawtooth', 0.22, { slideTo: 720 }); break;
    case 'tide': tone(b, t, 380, 0.16, 'sine', 0.32, { slideTo: 760 }); tone(b, t + 0.1, 520, 0.18, 'sine', 0.26, { slideTo: 980 }); noise(b, t, 0.3, 0.14, { type: 'lowpass', f: 700, to: 300 }); break;
    case 'gale': noise(b, t, 0.34, 0.38, { type: 'bandpass', f: 700, to: 4200, q: 0.6 }); tone(b, t + 0.05, 900, 0.22, 'sine', 0.1, { slideTo: 1500 }); break;
    case 'verdant': tone(b, t, MIDI(72), 0.2, 'triangle', 0.34); tone(b, t + 0.07, MIDI(76), 0.22, 'triangle', 0.3); noise(b, t, 0.1, 0.1, { type: 'highpass', f: 5000 }); break;
    case 'umbra': tone(b, t, 170, 0.34, 'sawtooth', 0.22, { slideTo: 70 }); tone(b, t, 180, 0.34, 'sine', 0.3, { slideTo: 80, detune: 40 }); noise(b, t, 0.3, 0.2, { type: 'lowpass', f: 600, to: 150 }); break;
    case 'radiant': tone(b, t, MIDI(84), 0.38, 'sine', 0.3); tone(b, t + 0.05, MIDI(88), 0.34, 'sine', 0.22); tone(b, t, MIDI(84) * 2.005, 0.3, 'sine', 0.1); break;
  }
}

function playSfx(name: Sfx, t: number, v: SfxVariant = {}): void {
  const mix = MIX[name];
  if (mix) {
    const prev = lastPlayed.get(name);
    if (prev !== undefined && t - prev < mix.gap && t >= prev) return;
    lastPlayed.set(name, t);
    pitchMul = jitter(mix.pitchJitter) * (name === 'skill' && v.role ? 2 ** (ROLE_SEMITONES[v.role] / 12) : 1);
    gainMul = mix.gain * jitter(mix.gainJitter);
  }
  try { buildSfx(name, t, v); } finally { pitchMul = 1; gainMul = 1; }
}

function buildSfx(name: Sfx, t: number, v: SfxVariant): void {
  const b = sfxBus!;
  switch (name) {
    case 'hit': tone(b, t, 180, 0.12, 'triangle', 0.5, { slideTo: 60 }); noise(b, t, 0.1, 0.35, { type: 'bandpass', f: 1800, to: 500 }); break;
    case 'crit': tone(b, t, 240, 0.22, 'sawtooth', 0.45, { slideTo: 50 }); noise(b, t, 0.2, 0.6, { type: 'bandpass', f: 2600, to: 400 }); tone(b, t + 0.02, 1200, 0.12, 'square', 0.15, { slideTo: 600 }); tone(b, t + 0.03, 1800, 0.1, 'sine', 0.12, { slideTo: 2400 }); break;
    case 'heal': [72, 76, 79].forEach((n, i) => tone(b, t + i * 0.07, MIDI(n), 0.35, 'sine', 0.28)); break;
    case 'skill': if (v.element) skillVariant(b, t, v.element); else { noise(b, t, 0.28, 0.3, { type: 'bandpass', f: 400, to: 3000, q: 1.5 }); tone(b, t, 330, 0.25, 'triangle', 0.25, { slideTo: 880 }); } break;
    case 'ult': noise(b, t, 0.7, 0.45, { type: 'lowpass', f: 300, to: 4000, q: 2 }); tone(b, t, 110, 0.7, 'sawtooth', 0.35, { slideTo: 440 }); tone(b, t + 0.45, 60, 0.5, 'sine', 0.7, { slideTo: 35 }); [67, 74, 79].forEach((n, i) => tone(b, t + 0.45 + i * 0.05, MIDI(n), 0.7, 'triangle', 0.16)); noise(b, t + 0.45, 0.5, 0.2, { type: 'highpass', f: 5000 }); break;
    case 'button': tone(b, t, 620, 0.06, 'triangle', 0.3, { slideTo: 420 }); break;
    case 'claim': [76, 81, 85, 88].forEach((n, i) => tone(b, t + i * 0.06, MIDI(n), 0.3, 'triangle', 0.3)); noise(b, t + 0.2, 0.25, 0.12, { type: 'highpass', f: 6000 }); break;
    case 'summon': noise(b, t, 0.6, 0.35, { type: 'bandpass', f: 300, to: 2500, q: 1 }); tone(b, t, 220, 0.6, 'sine', 0.3, { slideTo: 660 }); break;
    case 'flipRare': [69, 73, 76, 81].forEach((n, i) => tone(b, t + i * 0.08, MIDI(n), 0.7, 'triangle', 0.32)); tone(b, t, 110, 0.6, 'sine', 0.4); break;
    case 'flipUltra':
      noise(b, t, 1.2, 0.5, { type: 'bandpass', f: 200, to: 6000, q: 1.2 });
      [60, 64, 67, 72, 76, 79, 84].forEach((n, i) => { tone(b, t + 0.15 + i * 0.1, MIDI(n), 1.4, 'triangle', 0.3); tone(b, t + 0.15 + i * 0.1, MIDI(n) * 2.005, 1.2, 'sine', 0.12); });
      tone(b, t + 0.1, 55, 1.6, 'sine', 0.8, { slideTo: 40 }); break;
    case 'victory': [67, 72, 76, 79, 84].forEach((n, i) => tone(b, t + i * 0.12, MIDI(n), 0.6, 'triangle', 0.32, { detune: 4 })); [84, 88, 91, 96].forEach((n, i) => tone(b, t + 0.6 + i * 0.07, MIDI(n), 0.9, 'sine', 0.14)); tone(b, t + 0.48, MIDI(48), 1.2, 'sine', 0.4); break;
    case 'defeat': [64, 60, 57, 52].forEach((n, i) => tone(b, t + i * 0.2, MIDI(n), 0.7, 'sine', 0.35)); break;
    case 'unlock': [79, 84].forEach((n, i) => tone(b, t + i * 0.1, MIDI(n), 0.4, 'sine', 0.3)); break;
  }
}

interface Song { bpm: number; root: number; scale: number[]; chords: number[][]; lead: number[]; bass: number[]; drums: number; pad: OscillatorType; leadWave: OscillatorType; leadVol: number }
// 16 steps per bar (sixteenth notes), 4 bars per loop. Numbers are scale degrees; -1 is a rest.
const SONGS: Record<Theme, Song> = {
  camp: { bpm: 72, root: 57, scale: [0, 2, 3, 5, 7, 8, 10], chords: [[0, 2, 4], [5, 0, 2], [3, 5, 0], [4, 6, 1]], pad: 'sine', leadWave: 'triangle', leadVol: 0.12, drums: 0,
    lead: [4, -1, -1, 2, -1, -1, 0, -1, 2, -1, 4, -1, -1, -1, -1, -1, 5, -1, -1, 4, -1, -1, 2, -1, 0, -1, -1, -1, -1, -1, -1, -1, 3, -1, -1, 5, -1, -1, 4, -1, 2, -1, -1, -1, 0, -1, -1, -1, 4, -1, 2, -1, 1, -1, 0, -1, -1, -1, -1, -1, -1, -1, -1, -1],
    bass: [0, 5, 3, 4] },
  map: { bpm: 96, root: 50, scale: [0, 2, 3, 5, 7, 9, 10], chords: [[0, 2, 4], [3, 5, 0], [6, 1, 3], [4, 6, 1]], pad: 'triangle', leadWave: 'triangle', leadVol: 0.14, drums: 1,
    lead: [0, -1, 2, -1, 4, -1, 2, -1, 0, -1, 2, -1, 5, -1, 4, -1, 3, -1, 5, -1, 7, -1, 5, -1, 3, -1, 5, -1, 4, -1, 2, -1, 6, -1, 4, -1, 2, -1, 4, -1, 6, -1, 8, -1, 6, -1, 4, -1, 4, -1, 6, -1, 8, -1, 6, -1, 4, -1, 2, -1, 1, -1, 0, -1],
    bass: [0, 3, 6, 4] },
  battle: { bpm: 136, root: 52, scale: [0, 2, 3, 5, 7, 8, 10], chords: [[0, 2, 4], [5, 0, 2], [2, 4, 6], [6, 1, 3]], pad: 'sawtooth', leadWave: 'square', leadVol: 0.09, drums: 2,
    lead: [4, -1, 4, 5, -1, 4, 2, -1, 4, -1, 7, -1, 5, 4, 2, -1, 5, -1, 5, 7, -1, 5, 4, -1, 5, -1, 9, -1, 7, 5, 4, -1, 2, -1, 2, 4, -1, 2, 0, -1, 2, -1, 4, -1, 6, 4, 2, -1, 6, -1, 6, 4, -1, 2, 1, -1, 4, 2, 1, -1, 0, -1, -1, -1],
    bass: [0, 5, 2, 6] },
  boss: { bpm: 148, root: 49, scale: [0, 1, 3, 5, 7, 8, 11], chords: [[0, 2, 4], [1, 3, 5], [0, 2, 4], [6, 1, 3]], pad: 'sawtooth', leadWave: 'sawtooth', leadVol: 0.085, drums: 3,
    lead: [0, 0, -1, 1, -1, 0, -1, 3, 4, -1, 3, -1, 1, -1, 0, -1, 0, 0, -1, 1, -1, 0, -1, 5, 4, -1, 3, -1, 1, 0, 1, -1, 7, -1, 6, -1, 4, -1, 3, -1, 4, 3, 1, -1, 0, -1, -1, -1, 3, 3, -1, 4, -1, 5, -1, 6, 7, -1, 6, 4, 3, 1, 0, -1],
    bass: [0, 1, 0, 6] },
};

const degreeToMidi = (s: Song, d: number): number => s.root + s.scale[((d % 7) + 7) % 7]! + 12 * Math.floor(d / 7);

function scheduleStep(s: Song, i: number, t: number): void {
  const bar = Math.floor(i / 16) % 4, k = i % 16;
  const beat = 60 / s.bpm / 4;
  const mb = musicBus!;
  if (k === 0) {
    const ch = s.chords[bar]!, dur = beat * 16;
    ch.forEach((d) => tone(mb, t, MIDI(degreeToMidi(s, d + 7)), dur, s.pad, s.pad === 'sine' ? 0.1 : 0.04, { attack: dur * 0.25 }));
  }
  const bd = s.bass[bar]!;
  if (s.drums >= 2 ? k % 2 === 0 : k % 8 === 0) tone(mb, t, MIDI(degreeToMidi(s, bd - 7) - 12 + (s.drums >= 2 ? 12 : 0)), beat * (s.drums >= 2 ? 1.6 : 6), s.drums >= 2 ? 'sawtooth' : 'sine', s.drums >= 2 ? 0.1 : 0.2);
  const ld = s.lead[bar * 16 + k]!;
  if (ld >= 0) tone(mb, t, MIDI(degreeToMidi(s, ld + 7)), beat * 2.4, s.leadWave, s.leadVol);
  if (s.drums >= 1) {
    if (k % 4 === 0) tone(mb, t, 120, 0.15, 'sine', s.drums >= 2 ? 0.55 : 0.28, { slideTo: 45 });
    if (s.drums >= 2 && (k === 4 || k === 12)) noise(mb, t, 0.14, 0.25, { type: 'bandpass', f: 1800, q: 0.7 });
    if (k % 2 === 0 || s.drums >= 2) noise(mb, t, 0.04, s.drums >= 2 ? 0.08 : 0.05, { type: 'highpass', f: 7000 });
    if (s.drums === 3 && k % 8 === 6) tone(mb, t, 70, 0.3, 'sine', 0.5, { slideTo: 35 });
  }
}

function pump(): void {
  const c = ctx; if (!c || !theme) return;
  const s = SONGS[theme];
  const beat = 60 / s.bpm / 4;
  while (nextT < c.currentTime + 0.3) {
    if (nextT >= c.currentTime - 0.05) scheduleStep(s, step, nextT);
    nextT += beat; step = (step + 1) % 64;
  }
}

function startTheme(t: Theme): void {
  const c = ensure(); if (!c) return;
  if (c.state === 'suspended') void c.resume();
  theme = t; step = 0; nextT = c.currentTime + 0.08;
  if (!timer) timer = window.setInterval(pump, 90);
}

function stopTheme(): void {
  theme = null;
  if (timer) { clearInterval(timer); timer = 0; }
}

export function music(t: Theme | null): void {
  logCue('music', t);
  wanted = t;
  if (!t) { stopTheme(); return; }
  if (t === theme || hidden) return;
  startTheme(t);
}

/** Audio contexts start suspended until the first tap. Call once at app start. */
export function unlockAudioOnFirstTap(): void {
  const go = (): void => {
    const c = ensure();
    if (c && c.state === 'suspended') void c.resume();
    if (wanted && !theme && !hidden) startTheme(wanted);
  };
  document.addEventListener('pointerdown', go, { capture: true });
  document.addEventListener('keydown', go, { capture: true });
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    if (hidden) { stopTheme(); void ctx?.suspend(); }
    else { void ctx?.resume(); if (wanted) startTheme(wanted); }
  });
  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement | null)?.closest?.('button, .ef-btn, [role=button]') as HTMLElement | null;
    if (el && !el.hasAttribute('disabled') && !el.hasAttribute('data-nosound')) sfx('button');
  }, true);
}
