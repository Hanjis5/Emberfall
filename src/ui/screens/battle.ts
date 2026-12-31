// Battle screen: animated playback of the engine event log, AUTO/manual, speed, skip, result modal.
import { isStoryStage } from '../../engine/events';
import { activeEvent } from './shared/events';
import type { PlayerSave, RewardItem, Stage } from '../../core/types';
import type { BattleClaim, BattleOp } from '../../core/economy';
import { initialOp } from '../../engine/replay';
import { mulberry32 } from '../../core/rng';
import { enemyPortraitSVG, heroPortraitSVG } from '../../art/portrait';
import { icon, ELEMENT_COLORS } from '../../art/icons';
import { arenaUrl, BOSS_SCALE, LAYERED_HEROES, layerUrl, mountSprite, SPRITE_SCALE, spriteUrl } from '../../art/sprites';
import { createBattle, getActiveUnit, getLegalSkills, getResult, getUnit, performAction, stepTurn } from '../../engine/battle';
import { stageWaves } from '../../engine/stage';
import { BOSS_STAT_REF, BOSS_TIERS, BOSS_TRIAL, bossDamage, bossTierFor, bossTrialDef, parseBossId, parseDungeonId, parseStageId, variantStage } from '../../engine/modes';
import type { Battle, BattleEvent, BattleUnit, LegalSkill } from '../../engine/types';
import { chapterOutros } from '../../data/story/dialogue';
import type { AppContext, Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { bondLabel, buildSquad, findStageById, isEliteStage, mergeItems, powerTone, squadPower, stageCleared, stageOpen } from './shared/game';
import { attackStyleFor, describeTarget, effectiveSpeed, nextSpeed, predictQueue, starCriteria, statusIconHTML, STATUS_UI } from './shared/battleView';
import { showDialogue } from './shared/dialogue';
import { getGraphics, GFX } from '../graphics';
import { music, sfx } from '../audio';
import { ftueStep, inTutorial } from '../../engine/ftue';
import { bindContent, tilesHTML } from './shared/rewardView';
import { btn, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efb { position: relative; height: 100%; overflow: hidden !important; padding: 0 !important; background: #0a0710; }
.efb-bg { position: absolute; inset: 0; z-index: 0; background: radial-gradient(120% 60% at 50% 0%, #3a2a5a 0%, #1a1226 55%, #08060c 100%); background-size: cover; background-position: 50% 60%; }
.efb-bg::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(4,3,10,.6) 0%, rgba(4,3,10,0) 18%, rgba(4,3,10,0) 78%, rgba(4,3,10,.5) 100%), radial-gradient(100% 90% at 50% 55%, transparent 60%, rgba(0,0,0,.4) 100%); }
.efb-bg.is-boss::after { background: linear-gradient(180deg, rgba(40,4,8,.6) 0%, rgba(40,4,8,0) 18%, rgba(4,3,10,0) 70%, rgba(4,3,10,.6) 100%), radial-gradient(100% 90% at 50% 55%, transparent 55%, rgba(60,0,10,.5) 100%); }
.efb-top { position: absolute; z-index: 5; left: 0; right: 0; top: 0; display: grid; grid-template-columns: 1fr auto 1fr; align-items: start; gap: 8px; padding: calc(var(--ef-safe-top) + 6px) calc(env(safe-area-inset-right, 0px) + 10px) 6px calc(env(safe-area-inset-left, 0px) + 10px); background: linear-gradient(180deg, rgba(3,5,12,.82), rgba(3,5,12,0)); pointer-events: none; }
.efb-top > * { pointer-events: auto; }
.efb-corner { display: flex; align-items: center; gap: 6px; }
.efb-corner--r { justify-content: flex-end; }
.efb-center { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; }

.efb-title { text-align: center; line-height: 1.1; text-shadow: 0 1px 3px #000; }
.efb-title b { display: inline; font-family: var(--ef-font-display); font-size: 12px; color: var(--ef-gold-hi); margin-right: 6px; }
.efb-title small { font-size: 11px; color: var(--ef-text-dim); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
.efb-ctl { min-height: 40px !important; min-width: 44px; padding: 0 12px !important; font-size: 12px !important; }
.efb-ctl.is-on { box-shadow: 0 0 14px rgba(255,138,61,.7), 0 3px 0 #6a2208 !important; }
.efb-queue { display: flex; align-items: center; gap: 5px; min-height: 40px; padding: 3px 10px; border-radius: 999px; background: rgba(6,8,18,.66); border: 1px solid rgba(255,255,255,.14); }
.efb-q { position: relative; flex: none; width: 34px; height: 34px; border-radius: 50%; overflow: hidden; border: 2px solid #4f9bff; background: #0b0710; transition: transform .25s var(--ef-ease); }
.efb-q svg { width: 100%; height: 100%; }
.efb-q.is-enemy { border-color: #e2483b; } .efb-q.is-now { transform: scale(1.22); box-shadow: 0 0 10px var(--ef-gold); border-color: var(--ef-gold); margin-right: 4px; }
.efb-queue__lbl { font-size: 9.5px; color: var(--ef-text-faint); font-weight: 800; letter-spacing: .1em; margin-right: 2px; }
.efb-stage { position: absolute; z-index: 2; inset: 0; container-type: size; pointer-events: none; }
.efb-mid { position: absolute; z-index: 300; left: 0; right: 0; top: calc(var(--ef-safe-top) + 69px); height: 22px; pointer-events: none; }
.efb-banner { position: absolute; left: 50%; top: 0; transform: translate(-50%, 0); white-space: nowrap; padding: 2px 14px; border-radius: 999px; background: linear-gradient(180deg, rgba(30,46,80,.96), rgba(8,12,24,.96)); border: 1.5px solid var(--ef-line); font-weight: 800; font-size: 12px; box-shadow: 0 2px 6px rgba(0,0,0,.6); animation: efb-banner 1s var(--ef-ease) both; will-change: transform, opacity; display: flex; align-items: center; gap: 6px; pointer-events: none; }
.efb-banner.is-ult { border-color: var(--ef-gold); color: var(--ef-gold-hi); font-size: 13px; }
.efb-banner.is-pas { font-size: 11px; }
.efb-wave { position: absolute; z-index: 20; left: 0; right: 0; top: 38%; text-align: center; pointer-events: none; font-family: var(--ef-font-display); font-size: 44px; font-weight: 800; color: var(--ef-gold-hi); text-shadow: 0 3px 0 #000, 0 0 30px rgba(255,138,61,.9); animation: efb-wave 1s var(--ef-ease) both; }
.efb-wave small { display: block; width: max-content; margin: 0 auto 4px; padding: 2px 12px; border-radius: 10px; background: rgba(4,6,14,.7); font-size: 12px; letter-spacing: .1em; line-height: 1.3; color: var(--ef-text); text-shadow: none; }
.efb-wave.is-boss { color: #ff8a7a; text-shadow: 0 3px 0 #000, 0 0 34px rgba(226,72,59,.95); }
.efb-u { --uh: 37cqh; --h: calc(var(--uh) * var(--sc, 1)); position: absolute; left: calc(var(--x) * 1%); top: calc(var(--y) * 1%); translate: -50% -100%; z-index: calc(var(--y) * 1); display: flex; flex-direction: column; align-items: center; pointer-events: auto; -webkit-tap-highlight-color: transparent; transition: opacity .6s ease .15s, translate .6s ease; }
.efb-u.is-lunging { z-index: 200; }
.efb-u__lbl { position: relative; z-index: 2; display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 74px; width: max-content; margin-bottom: 3px; pointer-events: none; }
.efb-u--boss .efb-u__lbl { min-width: 124px; }
.efb-u__nm { display: flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 800; line-height: 1.1; color: #fff; white-space: nowrap; text-shadow: 0 1px 2px #000, 0 0 4px #000, 0 0 2px #000; }
.efb-u__nm svg { flex: none; width: 12px; height: 12px; }
.efb-u--enemy .efb-u__nm { color: #ffd9d2; } .efb-u--boss .efb-u__nm { color: #ffb4a4; letter-spacing: .02em; }
.efb-hp { position: relative; width: 100%; min-width: 66px; height: 7px; border-radius: 4px; background: rgba(0,0,0,.7); border: 1px solid #000; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.7); }
.efb-u--boss .efb-hp { height: 9px; }
.efb-hp i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; will-change: transform; background: linear-gradient(180deg, #a4f0a0, #3fb352 55%, #1d6a2f); transition: transform .35s var(--ef-ease); }
.efb-hp.is-low i { background: linear-gradient(180deg, #ffd27a, #ff8a3d 55%, #c4361f); }
.efb-u--enemy .efb-hp i { background: linear-gradient(180deg, #ff9a8a, #e2483b 55%, #7a1010); }
.efb-status { display: flex; flex-wrap: wrap; justify-content: center; gap: 1px; min-height: 0; max-width: 90px; }
.efb-st { position: relative; display: inline-grid; place-items: center; width: 14px; height: 14px; border-radius: 4px; background: rgba(0,0,0,.7); border: 1px solid #ff7a6a; animation: ef-pop .3s var(--ef-ease-bounce) both; }
.efb-st svg { width: 10px; height: 10px; }
.efb-st.is-buff { border-color: #6fcf7f; } .efb-st i { position: absolute; right: -2px; bottom: -3px; font-size: 7px; font-style: normal; font-weight: 800; color: #fff; text-shadow: 0 1px 1px #000; }
.efb-u__shadow { position: absolute; left: 50%; bottom: -5px; width: calc(var(--h) * .64); height: calc(var(--h) * .15); translate: -50% 0; background: radial-gradient(ellipse at center, rgba(0,0,0,.62) 0%, rgba(0,0,0,.3) 45%, transparent 72%); pointer-events: none; }
.efb-u--boss .efb-u__shadow { width: calc(var(--h) * .8); }
.efb-u__ring { position: absolute; left: 50%; bottom: -8px; width: calc(var(--h) * .86); height: calc(var(--h) * .22); translate: -50% 0; border-radius: 50%; border: 2px solid transparent; opacity: 0; pointer-events: none; transition: opacity .2s; }
.efb-u__mv { position: relative; display: flex; justify-content: center; will-change: transform; }
.efb-u__spr { position: relative; height: var(--h); display: flex; align-items: flex-end; justify-content: center; transform-origin: 50% 100%; animation: efb-breath 3.4s ease-in-out infinite; animation-delay: var(--d, 0s); will-change: transform; }
.efb-u__img { display: block; height: var(--h); width: auto; max-width: calc(var(--h) * 1.5); object-fit: contain; user-select: none; -webkit-user-drag: none; pointer-events: none; }
.efb-u__img--baked { height: calc(var(--h) * 1.2); width: auto; max-width: none; margin: calc(var(--h) * -.1); }
.efb-u__arm { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; user-select: none; -webkit-user-drag: none; will-change: transform; }
.efb-u__fl { position: absolute; inset: 0; opacity: 0; pointer-events: none; -webkit-mask: var(--m) center / 100% 100% no-repeat; mask: var(--m) center / 100% 100% no-repeat; }
.efb-u__fl--hit { background: #ffd0c4; } .efb-u__fl--heal { background: #5dff8a; }
.efb-u.is-hit .efb-u__fl--hit { animation: efb-fl .4s ease-out; } .efb-u.is-healed .efb-u__fl--heal { animation: efb-fl .55s ease-out; }
.efb-u.is-hit .efb-u__mv { animation: efb-shake .4s ease-out; }
.gfx-low .efb-u__fl { display: none; } .gfx-low .efb-u__spr { animation: none; }
.efb-u__fallback { width: calc(var(--h) * .83); max-width: none; -webkit-mask-image: radial-gradient(ellipse 48% 50% at 50% 46%, #000 52%, transparent 74%); mask-image: radial-gradient(ellipse 48% 50% at 50% 46%, #000 52%, transparent 74%); }
.efb-u__fallback svg { display: block; width: 100%; height: 100%; }
.efb-u.is-active .efb-u__ring { opacity: 1; border-color: #ffd25a; box-shadow: 0 0 8px #ffc857, inset 0 0 8px rgba(255,200,87,.6); animation: efb-pulse .8s ease-in-out infinite alternate; }
.efb-u.is-active .efb-u__nm { color: #ffe49a; }
.efb-u.is-target { cursor: pointer; } .efb-u.is-target .efb-u__ring { opacity: 1; border-color: #ff5f6d; box-shadow: 0 0 8px #ff5f6d, inset 0 0 8px rgba(255,95,109,.6); animation: efb-pulse .6s ease-in-out infinite alternate; }
.efb-u.is-target.is-ally .efb-u__ring { border-color: #6fcf7f; box-shadow: 0 0 8px #6fcf7f, inset 0 0 8px rgba(111,207,127,.6); }
.efb-u.is-dead { opacity: 0; translate: -50% calc(-100% + 8px); pointer-events: none; }
.efb-ghost { --uh: 37cqh; --h: calc(var(--uh) * var(--sc, 1)); position: absolute; left: calc(var(--x) * 1%); top: calc(var(--y) * 1%); translate: -50% -100%; z-index: 1; display: flex; flex-direction: column; align-items: center; pointer-events: none; animation: ef-fade .8s .3s both; }
.efb-ghost__sil { display: block; height: var(--h); aspect-ratio: var(--ar, .66); opacity: .55; background: linear-gradient(180deg, #e6f7ff, #3a7fe0); -webkit-mask: var(--m) center / 100% 100% no-repeat; mask: var(--m) center / 100% 100% no-repeat; }
.efb-ghost__fire { position: absolute; left: 50%; top: 30%; width: 26px; height: 38px; translate: -50% 0; will-change: transform; border-radius: 50% 50% 50% 50% / 65% 65% 35% 35%; background: radial-gradient(ellipse at 50% 80%, #eaffff 0%, #7fd8ff 40%, #3a7fe0 72%, transparent 78%); opacity: .95; animation: efb-flick 1.1s ease-in-out infinite alternate; }
.efb-ghost__nm { margin-top: 3px; padding: 1px 7px; border-radius: 9px; background: rgba(6,14,30,.6); font-size: 11px; font-weight: 800; color: #e4f6ff; opacity: .9; white-space: nowrap; text-shadow: 0 1px 2px #000, 0 0 4px #000; }
@keyframes efb-flick { from { transform: scale(.9, 1) translateY(0); } to { transform: scale(1.08, 1.12) translateY(-3px); } }
.efb-u.is-leaving { opacity: 0; transition: opacity .4s; }
.efb-u.is-entering { animation: efb-enter .55s var(--ef-ease) both; animation-delay: var(--ed, 0s); }
.efb-u--player.is-entering { --from: -46px; } .efb-u--enemy.is-entering { --from: 46px; }
.efb-fxl { position: absolute; inset: 0; z-index: 300; pointer-events: none; overflow: visible; }
.efb-fxl.is-warm { opacity: .01; }
.efb-fx { position: absolute; left: 0; top: 0; width: 0; height: 0; --c: #ffb347; }
.efb-fx i { position: absolute; display: block; will-change: transform, opacity; }
.fx-slash i { left: -62px; top: -3px; width: 124px; height: 6px; border-radius: 3px; background: linear-gradient(90deg, transparent, #fff 38%, var(--c) 72%, transparent); transform-origin: 0 50%; animation: fx-slash .36s ease-out both; }
.fx-slash i:nth-child(1) { rotate: -38deg; } .fx-slash i:nth-child(2) { rotate: 26deg; top: 10px; animation-delay: .07s; } .fx-slash i:nth-child(3) { rotate: -6deg; top: -10px; animation-delay: .13s; }
.efb-fx .g { left: -70px; top: -70px; width: 140px; height: 140px; border-radius: 50%; background: radial-gradient(circle, rgba(255,255,255,.95) 0%, var(--c) 30%, transparent 68%); animation: fx-pop .6s ease-out both; }
.fx-fire .p { left: -10px; top: -14px; width: 20px; height: 28px; border-radius: 50% 50% 50% 50% / 65% 65% 35% 35%; background: radial-gradient(ellipse at 50% 80%, #fff6b0 0%, #ffb02e 35%, #e5391a 70%, transparent 76%); translate: calc(var(--dx) * 1px) 0; animation: fx-rise .8s ease-out both; animation-delay: calc(var(--n) * .04s); }
.fx-water .g { left: -44px; top: -22px; width: 88px; height: 44px; background: none; border: 3px solid rgba(200,245,255,.95); animation: fx-ring .6s ease-out both; }
.fx-water .p { left: -4px; top: -6px; width: 8px; height: 12px; border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%; background: radial-gradient(circle at 35% 30%, #fff, #7fe3ff 42%, #1e7fa8); animation: fx-splash .75s ease-out both; animation-delay: calc(var(--n) * .03s); }
.fx-leaf .p { left: -5px; top: -8px; width: 10px; height: 16px; border-radius: 0 100% 0 100%; background: linear-gradient(135deg, #c9f57a, #3f9a4a); animation: fx-spiral .95s ease-out both; animation-delay: calc(var(--n) * .04s); }
.fx-leaf .g { --c: #8ee86a; }
.fx-wind .p { left: -28px; top: -2px; width: 56px; height: 4px; border-radius: 3px; background: linear-gradient(90deg, transparent, #eaffee, transparent); rotate: var(--r); animation: fx-swirl .6s ease-out both; animation-delay: calc(var(--n) * .05s); }
.fx-dark .g { width: 170px; height: 170px; left: -85px; top: -85px; background: radial-gradient(circle, rgba(20,6,40,.95) 0%, var(--c) 36%, transparent 70%); }
.fx-dark .p { left: -12px; top: -12px; width: 24px; height: 24px; border-radius: 50%; background: radial-gradient(circle, #e0b0ff 0%, #7a3cc0 45%, transparent 72%); animation: fx-implode .7s ease-in both; animation-delay: calc(var(--n) * .04s); }
.fx-holy .b { left: -34px; top: -210px; width: 68px; height: 210px; -webkit-mask: linear-gradient(90deg, transparent, #000 35%, #000 65%, transparent); mask: linear-gradient(90deg, transparent, #000 35%, #000 65%, transparent); background: linear-gradient(180deg, transparent, rgba(255,246,190,.9) 70%, rgba(255,255,255,.95)); transform-origin: 50% 100%; animation: fx-beam .7s ease-out both; }
.fx-holy .p, .fx-heal .p { left: -5px; top: -5px; width: 10px; height: 10px; background: #fff6c0; clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%); translate: calc(var(--dx) * 1px) 0; animation: fx-sparkle .85s ease-out both; animation-delay: calc(var(--n) * .05s); }
.fx-heal .p { background: linear-gradient(#8dff9f, #8dff9f) center / 3px 100% no-repeat, linear-gradient(#8dff9f, #8dff9f) center / 100% 3px no-repeat; clip-path: none; }
.fx-arc i { left: -56px; top: -48px; width: 96px; height: 96px; border-radius: 50%; border: 7px solid transparent; border-right-color: #fff; border-top-color: var(--c); box-shadow: inset -6px 0 12px var(--c); transform-origin: 50% 50%; animation: fx-arc .34s var(--ef-ease) both; }
.fx-arc.is-flip i { scale: -1 1; }
.fx-tip .g { left: -34px; top: -34px; width: 68px; height: 68px; background: radial-gradient(circle, #fff 0%, var(--c) 38%, transparent 72%); animation: fx-tip .36s ease-out both; }
.fx-tip .s { left: -16px; top: -16px; width: 32px; height: 32px; background: #fff; clip-path: polygon(50% 0, 60% 40%, 100% 50%, 60% 60%, 50% 100%, 40% 60%, 0 50%, 40% 40%); animation: fx-tip .36s ease-out both; }
.fx-glow .g { left: -58px; top: -58px; width: 116px; height: 116px; background: radial-gradient(circle, rgba(255,255,255,.78) 0%, var(--c) 36%, transparent 70%); animation: fx-halo .52s ease-out both; }
.fx-glow .r { left: -44px; top: -44px; width: 88px; height: 88px; border-radius: 50%; border: 2px solid var(--c); animation: fx-ring .48s ease-out both; }
.efb-proj { position: absolute; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; background: radial-gradient(circle, #fff 0%, var(--c) 45%, transparent 72%); will-change: transform; }
.efb-proj--arrow { width: 42px; height: 6px; margin: -3px 0 0 -21px; border-radius: 3px; background: linear-gradient(90deg, transparent 0%, var(--c) 38%, #fff 88%, #fff 100%); box-shadow: 0 0 8px var(--c); }
.efb-proj--spell { width: 46px; height: 18px; margin: -9px 0 0 -23px; border-radius: 999px; background: radial-gradient(ellipse at 72% 50%, #fff 0%, var(--c) 40%, transparent 76%); box-shadow: 0 0 12px var(--c); }
@keyframes fx-arc { 0% { opacity: 0; transform: rotate(-68deg) scale(.65); } 25% { opacity: 1; } 65% { opacity: 1; transform: rotate(22deg) scale(1.08); } 100% { opacity: 0; transform: rotate(48deg) scale(1.16); } }
@keyframes fx-tip { 0% { opacity: 0; transform: scale(.25); } 35% { opacity: 1; transform: scale(1.18); } 100% { opacity: 0; transform: scale(.5); } }
@keyframes fx-halo { 0% { opacity: 0; transform: scale(.35); } 35% { opacity: .9; } 100% { opacity: 0; transform: scale(1.4); } }
@keyframes efb-breath { 0%, 100% { transform: scale(1, 1); } 50% { transform: scale(1.014, 1.032); } }
@keyframes efb-enter { from { opacity: 0; transform: translateX(var(--from)); } to { opacity: 1; transform: none; } }
@keyframes efb-fl { from { opacity: .8; } to { opacity: 0; } }
@keyframes efb-shake { 0% { translate: 0; } 14% { translate: -8px; } 50% { translate: -5px; } 30% { translate: 7px; } 75% { translate: 2px; } 100% { translate: 0; } }
@keyframes fx-slash { 0% { transform: scaleX(0); opacity: 1; } 40% { transform: scaleX(1); opacity: 1; } 100% { transform: scaleX(1.12); opacity: 0; } }
@keyframes fx-pop { 0% { transform: scale(.2); opacity: 0; } 30% { opacity: .95; } 100% { transform: scale(1.35); opacity: 0; } }
@keyframes fx-ring { 0% { transform: scale(.2); opacity: 1; } 100% { transform: scale(1.5); opacity: 0; } }
@keyframes fx-rise { 0% { transform: translateY(16px) scale(.4); opacity: 0; } 25% { opacity: 1; } 100% { transform: translateY(-62px) scale(1.2); opacity: 0; } }
@keyframes fx-splash { 0% { transform: translate(0, 8px) scale(.6); opacity: 1; } 40% { transform: translate(calc(var(--dx) * .6px), -48px); } 100% { transform: translate(calc(var(--dx) * 1px), 14px) scale(.8); opacity: 0; } }
@keyframes fx-spiral { 0% { transform: rotate(0) translate(0, 14px); opacity: 0; } 20% { opacity: 1; } 100% { transform: rotate(540deg) translate(calc(var(--dx) * 1px), -72px); opacity: 0; } }
@keyframes fx-swirl { 0% { transform: translateX(-34px); opacity: 0; } 30% { opacity: 1; } 100% { transform: translateX(34px); opacity: 0; } }
@keyframes fx-implode { 0% { transform: translate(calc(var(--dx) * 1px), calc(var(--dy) * 1px)) scale(1.3); opacity: 0; } 50% { opacity: .95; } 100% { transform: translate(0, 0) scale(.3); opacity: 0; } }
@keyframes fx-beam { 0% { transform: scaleY(0); opacity: 0; } 25% { transform: scaleY(1); opacity: 1; } 100% { transform: scaleY(1); opacity: 0; } }
@keyframes fx-sparkle { 0% { transform: translateY(10px) scale(.4); opacity: 0; } 30% { opacity: 1; } 100% { transform: translateY(-72px) scale(1); opacity: 0; } }
.efb-q__img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 50% 6%; }
.efb-q .efb-u__fallback { width: 100%; height: 100%; -webkit-mask-image: none; mask-image: none; }
.efb-float { position: absolute; left: 0; top: 0; will-change: transform, opacity; white-space: nowrap; font-weight: 900; font-size: 19px; color: #fff; -webkit-text-stroke: 3px #1a0a0a; paint-order: stroke fill; text-shadow: 0 2px 0 rgba(0,0,0,.6); animation: efb-float 1s var(--ef-ease) forwards; }
.efb-float.is-crit { font-size: 28px; color: #ffe066; -webkit-text-stroke: 4px #5a1a00; animation-name: efb-crit; }
.efb-float.is-heal { color: #8dff9f; -webkit-text-stroke-color: #0a3a14; } .efb-float.is-txt { font-size: 12px; -webkit-text-stroke-width: 2.5px; letter-spacing: .04em; }
.efb-float small { font-size: 12px; margin-left: 2px; }
.efb-panel { position: absolute; z-index: 6; right: calc(env(safe-area-inset-right, 0px) + 10px); bottom: calc(var(--ef-safe-bottom) + 8px); width: min(52%, 470px); text-shadow: 0 1px 2px #000; }
.efb-panel:empty { display: none; }
.efb-logbox { position: absolute; z-index: 6; left: calc(env(safe-area-inset-left, 0px) + 10px); bottom: calc(var(--ef-safe-bottom) + 8px); width: min(30%, 250px); padding: 3px 8px; border-radius: 8px; background: rgba(4,6,14,.38); text-shadow: 0 1px 2px #000; pointer-events: auto; cursor: pointer; opacity: .9; }
.efb-logbox:not(.is-open) .efb-log div:not(:last-child), .efb-logbox:not(.is-open) .efb-hint { display: none; }
.efb-logbox:not(.is-open) .efb-log div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.efb-logbox.is-open { width: min(46%, 340px); background: rgba(4,6,14,.78); }
.efb-logbox .efb-hint { margin-top: 3px; text-align: left; font-size: 11px; }
.efb-log { display: flex; flex-direction: column; gap: 2px; font-size: 11px; color: var(--ef-text-dim); }
.efb-log div { animation: ef-fade .3s both; } .efb-log div:last-child { color: var(--ef-text); font-weight: 700; }
.efb-skills { display: flex; justify-content: flex-end; gap: 8px; }
.efb-skills > .efb-skill { flex: 0 1 150px; }
.efb-skill { position: relative; min-height: 58px; padding: 6px 4px; border-radius: 12px; border: 2px solid var(--ef-ink); background: linear-gradient(180deg, #3b6a86, #1c3a52); color: var(--ef-text); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; cursor: pointer; box-shadow: 0 3px 0 rgba(0,0,0,.6); font-weight: 800; font-size: 12px; line-height: 1.15; text-align: center; }
.efb-skill small { font-size: 9.5px; color: #bcd; font-weight: 700; } .efb-skill.is-sel { outline: 3px solid var(--ef-gold); } .efb-skill:active { transform: translateY(2px); }
.efb-skill.is-ult { background: linear-gradient(180deg, #ffb347, #c4501c); color: #2a0d02; } .efb-skill.is-ult small { color: #5a2a08; }
.efb-skill[disabled] { filter: grayscale(1) brightness(.55); cursor: not-allowed; }
.efb-skill .cd { position: absolute; top: 3px; right: 5px; font-size: 11px; color: #ffd27a; }
.efb-hint { margin-top: 6px; text-align: center; font-size: 12px; color: var(--ef-gold-hi); font-weight: 700; }
.efb-who { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-bottom: 5px; font-weight: 800; font-size: 12px; }
.efb-flash { position: absolute; inset: 0; z-index: 6; pointer-events: none; background: radial-gradient(circle, rgba(255,230,150,.55), transparent 70%); animation: ef-fade-out .35s forwards; }
.efb-res { text-align: center; display: flex; flex-direction: column; gap: 12px; }
.efb-res__stars { display: flex; justify-content: center; gap: 6px; } .efb-res__stars .ef-star { width: 46px; height: 46px; display: inline-grid; opacity: .25; filter: grayscale(1); }
.efb-res__stars .ef-star.is-on { opacity: 1; filter: none; animation: ef-pop .6s var(--ef-ease-bounce) both; }
.efb-res__stars .ef-star:nth-child(2) { margin-top: -10px; animation-delay: .25s !important; } .efb-res__stars .ef-star:nth-child(3) { animation-delay: .5s !important; }
.efb-tip { align-self: center; justify-self: center; padding: 4px 14px; border-radius: 999px; background: linear-gradient(180deg, #223558, #111c33); border: 2px solid #ffd25a; color: #fff3d6; font-weight: 800; font-size: 12px; grid-column: 1 / -1; }
.efb-res ul { list-style: none; margin: 0; padding: 0; font-size: 12px; text-align: left; display: inline-block; align-self: center; }
@media (orientation: landscape) {
  .ef-modal:has(.efb-res) { max-width: min(720px, 94vw); padding: 12px 18px 12px; }
  .efb-res { display: grid; grid-template-columns: minmax(0, 200px) minmax(0, 1fr); grid-auto-flow: row; column-gap: 20px; row-gap: 6px; align-items: center; text-align: center; }
  .efb-res > .efb-res__stars { grid-column: 1; } .efb-res__stars .ef-star { width: 36px; height: 36px; }
  .efb-res > .ef-caption, .efb-res > ul { grid-column: 1; }
  .efb-res > div:nth-of-type(3) { grid-column: 2; grid-row: 1 / span 3; }
  .efb-res > div:nth-of-type(4) { grid-column: 1 / -1; } .efb-res > .ef-modal__actions { grid-column: 1 / -1; grid-row: auto; margin-top: 4px; }
}
.efb-res li.is-met { color: var(--ef-ok); } .efb-res li.is-miss { color: var(--ef-text-faint); }
@keyframes efb-banner { 0% { opacity: 0; transform: translate(-50%, 6px) scale(.85); } 15%, 80% { opacity: 1; transform: translate(-50%, 0) scale(1); } 100% { opacity: 0; transform: translate(-50%, -6px) scale(1); } }
@keyframes efb-wave { 0% { opacity: 0; transform: scale(1.4); } 18%, 60% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(.97); } }
@keyframes efb-float { 0% { opacity: 0; transform: translate(-50%, 8px) scale(.6); } 15% { opacity: 1; transform: translate(-50%, -6px) scale(1.15); } 100% { opacity: 0; transform: translate(-50%, -52px) scale(1); } }
@keyframes efb-crit { 0% { opacity: 0; transform: translate(-50%, 8px) scale(.4) rotate(-6deg); } 20% { opacity: 1; transform: translate(-50%, -10px) scale(1.5) rotate(3deg); } 100% { opacity: 0; transform: translate(-50%, -64px) scale(1.1); } }
@keyframes efb-pulse { from { opacity: .6; } to { opacity: 1; } }
`;

const PREF_AUTO = 'emberfall:b:auto';
const PREF_SPEED = 'emberfall:b:speed';
const ls = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

interface UV {
  id: string; side: 'player' | 'enemy'; name: string; maxHp: number; hp: number; alive: boolean;
  el: HTMLElement; mv: HTMLElement; spr: HTMLElement; hpFill: HTMLElement; hpBar: HTMLElement; st: HTMLElement;
  boss: boolean; weapon: string; element: string; floatN: number;
  url: string; px: number; py: number; psc: number; stHtml: string;
  arms?: { el: HTMLElement; windup: number; strike: number }[];
  statuses: { id: import('../../core/types').StatusId; turns: number }[];
}

interface SprInfo { baked: HTMLCanvasElement | null; ar: number }
const RIM_PAD = 0.1;
const RIM_FILTER = {
  player: (k: number) => `drop-shadow(0 0 ${k}px rgba(255,244,220,1)) drop-shadow(0 0 ${2 * k}px rgba(255,225,180,.55)) drop-shadow(0 0 ${6 * k}px rgba(255,205,150,.38)) drop-shadow(0 ${3 * k}px ${3 * k}px rgba(0,0,0,.5))`,
  enemy: (k: number) => `drop-shadow(0 0 ${k}px rgba(255,205,190,.95)) drop-shadow(0 0 ${5 * k}px rgba(255,120,100,.3)) drop-shadow(0 ${3 * k}px ${3 * k}px rgba(0,0,0,.5))`,
};
// Rim glow + contact shadow are painted once into a canvas instead of a live CSS filter on a moving sprite.
function bakeRim(img: HTMLImageElement, side: 'player' | 'enemy'): HTMLCanvasElement | null {
  try {
    const w = img.naturalWidth, hh = img.naturalHeight, p = Math.round(hh * RIM_PAD);
    const c = document.createElement('canvas'); c.width = w + 2 * p; c.height = hh + 2 * p;
    const g = c.getContext('2d'); if (!g || typeof g.filter !== 'string') return null;
    g.filter = RIM_FILTER[side](hh / 150);
    g.drawImage(img, p, p);
    return c;
  } catch { return null; }
}

export const battleScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('efb-css', CSS);
  const timers = new Timers();
  const content = ctx.content;
  bindContent(content);
  const root = h('div', 'ef-screen ef-screen--bleed efb');
  const stageId = ctx.params.stageId ?? ctx.params.stage ?? '';
  const stage: Stage | undefined = findStageById(stageId, content);
  const save0 = ctx.getSave();

  if (!stage) {
    root.className = 'ef-screen ef-center';
    root.innerHTML = `<div class="ef-panel ef-col ef-gap-3 ef-center" style="padding:24px"><h2 class="ef-h2">No battle selected</h2><p class="ef-small ef-dim">Pick a stage on the Dusk Map.</p></div>`;
    root.querySelector('.ef-panel')!.appendChild(btn('To the Map', 'ef-btn--primary', () => ctx.navigate('campaign')));
    return { el: root };
  }
  const bossId = parseBossId(stage.id), isBoss = bossId !== null;
  const st: Stage = isBoss ? { ...stage, name: `Boss Trial: ${ctx.content.enemies.find((e) => e.id === bossId)?.name ?? 'The Dusk'}` } : stage;
  const elite = isEliteStage(st);
  const chapter = content.chapters.find((c) => c.id === st.chapter);
  const { members, bonds } = buildSquad(save0, content);
  const bossRef = content.enemies.find((e) => e.id === BOSS_STAT_REF);
  const enemyDef = (id: string) => {
    const d = content.enemies.find((e) => e.id === id);
    return isBoss && d && bossRef ? bossTrialDef(d, bossRef) : d;
  };

  // energy: campaign normally pays before navigating (paid=1); otherwise pay here
  let blocked = '';
  if (!members.length) blocked = 'Your squad is empty. Choose heroes first.';
  else if (!stageOpen(save0, st, content.chapters)) blocked = 'This stage is still locked.';
  else if (isBoss && ctx.params.paid !== '1') blocked = 'Start the boss trial from the Trials screen.';
  else if (ctx.params.paid !== '1' && !ctx.adminState.infiniteEnergy) {
    let ok = true;
    try { const t = ctx.economy.startStage(ctx.getSave(), st); ctx.update(() => t.save); } catch { ok = false; }
    if (!ok) blocked = 'Not enough energy.';
  }
  if (blocked) {
    root.className = 'ef-screen ef-center';
    root.innerHTML = `<div class="ef-panel ef-col ef-gap-3 ef-center" style="padding:24px;text-align:center"><h2 class="ef-h2">Cannot start</h2><p class="ef-small ef-dim">${esc(blocked)}</p></div>`;
    root.querySelector('.ef-panel')!.appendChild(btn('Back', 'ef-btn--primary', () => home()));
    return { el: root };
  }

  // ---------- engine ----------
  // Boss + signed in + online: the seed was issued by the server (POST /v1/boss/start), so the fight can be replayed and ranked.
  // Anything else (offline, signed out, refused) uses a normal local seed and never goes on the leaderboard.
  const cloud = isBoss ? (ctx as ShellContext).services.cloud ?? null : null;
  const issuedSeed = isBoss && cloud?.session && /^\d+$/.test(ctx.params.lbSeed ?? '') ? Number(ctx.params.lbSeed) : null;
  const seed = issuedSeed ?? ctx.newSeed('battle');
  const waves = stageWaves(st, (id) => enemyDef(id));
  // Tutorial fight: start in manual so the coach can teach turns and skills before Auto.
  let auto = ftueStep(save0) === 'fight' ? false : ls(PREF_AUTO) !== '0';
  let uiSpeed = Number(ls(PREF_SPEED)) || 1;
  let usedManual = false;
  const b: Battle = createBattle(members, waves, { rng: mulberry32(seed), auto, godMode: ctx.adminState.godMode, ...(isBoss ? { maxTurns: BOSS_TRIAL.maxTurns } : {}) });
  // Every player decision is logged against the battle's event count, so a server can replay the fight exactly (see engine/replay.ts).
  const recordOps = !!(ctx as ShellContext).services.cloud?.session;
  const ops: BattleOp[] = [initialOp(b, auto)];
  const setBattleAuto = (on: boolean) => { if (b.auto === on) return; ops.push({ n: b.events.length, a: on ? 1 : 0 }); b.auto = on; };
  const canSkip = () => ctx.adminState.skipBattles || stageCleared(save0, st.id) > 0;
  let skipping = false, finished = false;
  let evPtr = 0;
  let manualWaiter: ((a: 'auto' | { index: number; target?: string }) => void) | null = null;
  let resModal: { close(): void } | null = null;
  const nav = (route: 'campaign' | 'battle' | 'trials', p?: Record<string, string>) => { resModal?.close(); resModal = null; ctx.navigate(route, p); };
  const mode = parseStageId(st.id), isDungeon = !!parseDungeonId(st.id), isVariant = mode.difficulty !== 'normal';
  /** Where Back / Map / Retreat go: the dungeon list, the chapter at the same difficulty, or the Dusk Map. */
  const home = () => (isBoss ? nav('trials', { tab: 'boss' }) : isDungeon ? nav('trials') : nav('campaign', { chapter: String(st.chapter), ...(isVariant ? { diff: mode.difficulty } : {}) }));
  let targetMode: { index: number; ids: string[] } | null = null;

  // ---------- DOM ----------
  const views = new Map<string, UV>();
  const queueArt = new Map<string, { url: string; svg: string }>();
  const sprites = new Map<string, SprInfo>();
  const G = GFX[getGraphics()];
  root.classList.add(`gfx-${getGraphics()}`);
  const top = h('div', 'efb-top');
  const retreat = btn(icon('close', 14) + ' Retreat', 'ef-btn--sm ef-btn--ghost efb-ctl', () => confirmRetreat());
  const statusLine = (turn: number): string => {
    if (!isBoss) return `Wave ${b.waveIndex + 1} / ${waves.length} &middot; Turn ${turn}`;
    const dmg = bossDamage(b.events), tier = bossTierFor(dmg), next = BOSS_TIERS[tier];
    return `Damage ${fmt(dmg)}${tier ? ` &middot; ${BOSS_TIERS[tier - 1]!.name}` : ''}${next ? ` &middot; next ${fmt(next.damage)}` : ' &middot; max tier'} &middot; Turn ${turn}/${BOSS_TRIAL.maxTurns}`;
  };
  const title = h('div', 'efb-title', `<b>${esc(st.name)}</b><small data-w>${isBoss ? 'Damage 0' : `Wave 1 / ${waves.length} &middot; Turn 0`}</small>`);
  const speedBtn = btn('x1', 'ef-btn--sm ef-btn--secondary efb-ctl', () => { uiSpeed = nextSpeed(uiSpeed); lsSet(PREF_SPEED, String(uiSpeed)); refreshControls(); });
  const autoBtn = btn('AUTO', 'ef-btn--sm ef-btn--secondary efb-ctl', () => setAuto(!auto));
  autoBtn.dataset.coach = 'auto';
  const skipBtn = btn('Skip', 'ef-btn--sm ef-btn--gold efb-ctl', () => doSkip());
  const queue = h('div', 'efb-queue');
  const queueLbl = h('span', 'efb-queue__lbl', 'TURNS');
  const queueTpl = new Map<string, HTMLElement>();
  const left = h('div', 'efb-corner'), center = h('div', 'efb-center'), right = h('div', 'efb-corner efb-corner--r');
  left.append(retreat);
  center.append(queue, title);
  right.append(skipBtn, speedBtn, autoBtn);
  if (bonds.length) {
    const bb = btn(`${icon('star', 12)} Bond x${bonds.length}`, 'ef-btn--sm ef-btn--ghost efb-ctl', () => {
      const body = h('div', 'ef-col ef-gap-2', bonds.map((x) => `<div class="ef-panel ef-panel--inset" style="text-align:left"><b class="ef-gold-text">${esc(x.name)}</b> <span class="ef-badge ef-badge--ok">${esc(bondLabel(x))}</span><div class="ef-small ef-dim">${esc(x.blurb)}</div></div>`).join(''));
      ctx.modal(body, { title: 'Echo Bonds', dismissable: true });
    });
    left.append(bb);
  }
  top.append(left, center, right);
  const bg = h('div', 'efb-bg');
  bg.style.backgroundImage = `url(${arenaUrl(st.chapter)}), radial-gradient(120% 60% at 50% 0%, #3a2a5a 0%, #1a1226 55%, #08060c 100%)`;
  const arena = h('div', 'efb-stage');
  const mid = h('div', 'efb-mid');
  const fxl = h('div', 'efb-fxl');
  const bannerEl = h('div', 'efb-banner'); bannerEl.style.display = 'none';
  bannerEl.addEventListener('animationend', () => { bannerEl.style.display = 'none'; });
  mid.append(bannerEl);
  arena.append(mid, fxl);
  const panel = h('div', 'efb-panel');
  const logBox = h('div', 'efb-logbox');
  logBox.addEventListener('click', () => logBox.classList.toggle('is-open'));
  root.append(bg, arena, top, logBox, panel);

  const logLines: string[] = [];
  const pushLog = (t: string) => { logLines.push(t); if (logLines.length > 4) logLines.shift(); if (!manualWaiter) renderLog(); };
  function renderLog(): void {
    panel.innerHTML = '';
    logBox.innerHTML = `<div class="efb-log">${logLines.map((l) => `<div>${esc(l)}</div>`).join('') || '<div>The battle begins...</div>'}</div><div class="efb-hint">${auto ? 'AUTO battle. Tap AUTO to take control.' : 'Waiting for the next turn...'}</div>`;
  }

  function refreshControls(): void {
    speedBtn.textContent = `x${uiSpeed}${ctx.adminState.speedMultiplier > 1 ? `*${ctx.adminState.speedMultiplier}` : ''}`;
    autoBtn.classList.toggle('is-on', auto); autoBtn.classList.toggle('ef-btn--primary', auto); autoBtn.classList.toggle('ef-btn--secondary', !auto);
    skipBtn.classList.toggle('ef-hidden', !canSkip() || finished);
  }
  const spd = () => effectiveSpeed(uiSpeed, ctx.adminState.speedMultiplier);
  const wait = async (ms: number): Promise<void> => { if (skipping || ms <= 0) return; await timers.sleep(ms / spd()); };

  // Formations in stage percent (feet position). Players on the left, enemies mirrored on the right; front column nearer the centre.
  const SLOTS: Record<number, [number, number][]> = {
    1: [[36, 78]], 2: [[40, 70], [27, 83]], 3: [[42, 80], [30, 66], [17, 80]],
    4: [[45, 80], [33, 66], [21, 80], [9, 66]], 5: [[46, 84], [35.5, 67], [25, 84], [14.5, 67], [6, 84]],
  };
  const slotFor = (i: number, n: number): [number, number] => (SLOTS[Math.min(5, Math.max(1, n))] ?? SLOTS[5]!)[i % 5]!;
  function placeUnit(v: UV, x: number, y: number, sc: number, delay: number): void {
    const depth = 0.9 + 0.1 * (y / 100);
    v.px = x; v.py = y; v.psc = +(sc * depth).toFixed(3);
    v.el.style.setProperty('--x', String(x)); v.el.style.setProperty('--y', String(y));
    v.el.style.setProperty('--sc', String(+(sc * depth).toFixed(3)));
    v.el.style.setProperty('--d', `${-delay}s`); v.el.style.setProperty('--ed', `${delay * 0.12}s`);
  }

  function ensureQueueArt(u: BattleUnit): { url: string; svg: string } | undefined {
    const def = u.side === 'player' ? content.heroes.find((z) => z.id === u.defId) : enemyDef(u.defId);
    if (!def) return undefined;
    const svg = u.side === 'player' ? heroPortraitSVG(def.art, { size: 40 }) : enemyPortraitSVG(def.art, { size: 40 });
    const qa = { url: spriteUrl(u.side, u.defId), svg };
    queueArt.set(u.id, qa);
    return qa;
  }
  const ghosts = new Map<string, HTMLElement>();
  const battleName = (n: string): string => n.split(',')[0]!.replace(/^The /, '').trim();
  const nameSize = (n: string, boss: boolean): number => Math.max(7.5, Math.min(boss ? 12 : 10, (boss ? 150 : 104) / (n.length * 0.58 + 2)));
  function makeView(u: BattleUnit, x: number, y: number, idx: number): UV {
    const def = u.side === 'player' ? content.heroes.find((z) => z.id === u.defId) : enemyDef(u.defId);
    const fb = (px: number) => def ? (u.side === 'player' ? heroPortraitSVG(def.art, { size: px }) : enemyPortraitSVG(def.art, { size: px })) : '';
    ensureQueueArt(u);
    const el = h('div', `efb-u efb-u--${u.side}${u.boss ? ' efb-u--boss' : ''}`);
    el.dataset.id = u.id;
    el.innerHTML = `<div class="efb-u__lbl"><div class="efb-u__nm" style="font-size:${nameSize(battleName(u.name), u.boss).toFixed(1)}px">${icon(u.element, 12)}<span>${esc(battleName(u.name))}</span></div><div class="efb-hp"><i></i></div><div class="efb-status"></div></div>
      <div class="efb-u__shadow"></div><div class="efb-u__ring"></div><div class="efb-u__mv"><div class="efb-u__spr"></div></div>`;
    const spr = el.querySelector<HTMLElement>('.efb-u__spr')!;
    const url = spriteUrl(u.side, u.defId);
    const layers = u.side === 'player' ? LAYERED_HEROES[u.defId] : undefined;
    let arms: UV['arms'];
    if (layers?.length) {
      mountSprite(spr, layerUrl(u.defId, 'body'), fb(200), 'efb-u__img');
      arms = layers.map((a) => {
        const img = new Image();
        img.className = 'efb-u__arm'; img.alt = ''; img.draggable = false; img.decoding = 'async';
        img.style.transformOrigin = `${a.ox}% ${a.oy}%`;
        img.src = layerUrl(u.defId, a.file);
        spr.appendChild(img);
        return { el: img, windup: a.windup, strike: a.strike };
      });
    } else {
      const info = sprites.get(url);
      if (info?.baked) {
        const c = document.createElement('canvas'); c.width = info.baked.width; c.height = info.baked.height;
        c.getContext('2d')!.drawImage(info.baked, 0, 0); c.className = 'efb-u__img efb-u__img--baked';
        spr.replaceChildren(c);
      } else mountSprite(spr, url, fb(200), 'efb-u__img');
    }
    el.style.setProperty('--m', `url("${url}")`);
    spr.insertAdjacentHTML('beforeend', '<i class="efb-u__fl efb-u__fl--hit"></i><i class="efb-u__fl efb-u__fl--heal"></i>');
    const v: UV = { id: u.id, side: u.side, name: u.name, maxHp: u.maxHp, hp: u.maxHp, alive: true, el, mv: el.querySelector('.efb-u__mv')!, spr,
      hpBar: el.querySelector('.efb-hp')!, hpFill: el.querySelector('.efb-hp i')!, st: el.querySelector('.efb-status')!, statuses: [],
      boss: u.boss, weapon: def?.art.weapon ?? '', element: u.element, floatN: 0, url, px: x, py: y, psc: 1, stHtml: '', arms };
    placeUnit(v, x, y, (u.boss ? BOSS_SCALE : 1) * (SPRITE_SCALE[u.defId] ?? 1), idx * 0.7 + (u.side === 'enemy' ? 0.35 : 0));
    el.addEventListener('click', () => onUnitTap(v));
    views.set(u.id, v);
    paintHp(v);
    return v;
  }
  function placeEnemies(ids: string[]): void {
    const bossId = ids.find((id) => getUnit(b, id)?.boss);
    const rest = ids.filter((id) => id !== bossId);
    ids.forEach((id) => {
      const u = getUnit(b, id); if (!u) return;
      let x: number, y: number;
      if (id === bossId) { x = 68; y = 82; }
      else if (bossId) { const k = rest.indexOf(id); const ys = rest.length === 1 ? [74] : rest.length === 2 ? [66, 80] : [66, 75, 85]; x = 87; y = ys[Math.min(k, ys.length - 1)]!; }
      else { const [sx, sy] = slotFor(ids.indexOf(id), ids.length); x = 100 - sx; y = sy; }
      const v = makeView(u, x, y, ids.indexOf(id)); v.el.classList.add('is-entering'); v.el.addEventListener('animationend', (ev) => { if (ev.target === v.el) v.el.classList.remove('is-entering'); }); arena.appendChild(v.el);
    });
  }
  function paintHp(v: UV): void {
    const r = Math.max(0, Math.min(1, v.hp / v.maxHp));
    v.hpFill.style.transform = `scaleX(${r})`;
    v.hpBar.classList.toggle('is-low', r < 0.3);
  }
  function paintStatuses(v: UV): void { const html = v.statuses.map((s) => statusIconHTML(s.id, s.turns)).join(''); if (html !== v.stHtml) { v.stHtml = html; v.st.innerHTML = html; } }
  function setAlive(v: UV, alive: boolean): void {
    v.alive = alive; v.el.classList.toggle('is-dead', !alive);
    ghosts.get(v.id)?.remove(); ghosts.delete(v.id);
    if (!alive && v.side === 'player') {
      const g = h('div', 'efb-ghost');
      for (const k of ['--x', '--y', '--sc']) g.style.setProperty(k, v.el.style.getPropertyValue(k));
      g.style.setProperty('--m', `url("${v.url}")`); g.style.setProperty('--ar', String(sprites.get(v.url)?.ar ?? 0.66));
      g.appendChild(h('div', 'efb-ghost__sil'));
      g.append(h('div', 'efb-ghost__fire'), h('div', 'efb-ghost__nm', esc(battleName(v.name))));
      arena.appendChild(g); ghosts.set(v.id, g);
    }
  }

  function syncAll(): void {
    for (const v of views.values()) {
      const u = getUnit(b, v.id);
      if (!u) continue;
      v.hp = u.hp; v.maxHp = u.maxHp; paintHp(v); setAlive(v, u.alive);
      v.statuses = u.statuses.map((s) => ({ id: s.id, turns: s.turns })); paintStatuses(v);
    }
    renderQueue();
  }

  function renderQueue(): void {
    const items: Node[] = [queueLbl.cloneNode(true)];
    if (b.state === 'running') {
      let shown = 0;
      for (const id of predictQueue(b, 10)) {
        const u = getUnit(b, id);
        if (!u || !u.alive) continue;
        let tpl = queueTpl.get(id);
        if (!tpl) {
          const qa = queueArt.get(id) ?? ensureQueueArt(u);
          if (!qa) continue;
          tpl = h('div', 'efb-q'); mountSprite(tpl, qa.url, qa.svg, 'efb-q__img'); queueTpl.set(id, tpl);
        }
        const q = tpl.cloneNode(true) as HTMLElement;
        q.className = `efb-q ${u.side === 'enemy' ? 'is-enemy' : ''}${shown === 0 ? ' is-now' : ''}`;
        items.push(q);
        if (++shown === 8) break;
      }
    }
    queue.replaceChildren(...items);
  }

  // Anchors are computed from the formation numbers and a cached stage size: no layout reads while fighting.
  let AW = 0, AH = 0;
  const measure = (): void => { const r = arena.getBoundingClientRect(); AW = r.width; AH = r.height; };
  function anchor(v: UV, where: 'body' | 'head' | 'feet' | 'tip' = 'body'): { x: number; y: number } {
    if (!AW) measure();
    const hpx = 0.37 * AH * v.psc, feetY = (v.py / 100) * AH;
    if (where === 'tip') {
      const dir = v.side === 'player' ? 1 : -1;
      return { x: (v.px / 100) * AW + dir * hpx * 0.24, y: feetY - hpx * 0.78 };
    }
    return { x: (v.px / 100) * AW, y: feetY - hpx * (where === 'body' ? 0.5 : where === 'head' ? 0.95 : 0.05) };
  }
  // Reused effect elements: hidden with display:none, restarted by re-showing and replaying their CSS animations.
  const restart = (el: HTMLElement): void => { el.style.display = ''; for (const an of el.getAnimations({ subtree: true })) { an.cancel(); an.play(); } };
  const floatFree: HTMLElement[] = [];
  function float(v: UV | undefined, html: string, cls = ''): void {
    if (!v || skipping) return;
    const a = anchor(v, 'head'); const k = v.floatN++ % 3;
    let f = floatFree.pop();
    if (!f) { f = h('div', 'efb-float'); fxl.appendChild(f); }
    f.className = `efb-float ${cls}`; f.innerHTML = html;
    f.style.translate = `${a.x + (k - 1) * 18}px ${a.y - 8 + k * 12 - (cls.includes('is-heal') ? 38 : 0)}px`;
    restart(f);
    const el = f;
    timers.timeout(() => { el.style.display = 'none'; floatFree.push(el); }, 1100);
  }
  const FX_KIND: Record<string, string> = { ember: 'fire', tide: 'water', gale: 'wind', verdant: 'leaf', umbra: 'dark', radiant: 'holy' };
  const FX_COUNT: Record<string, number> = { fire: 9, water: 10, leaf: 9, wind: 5, dark: 8, holy: 6, heal: 6 };
  const fxFree = new Map<string, HTMLElement[]>();
  let fxLive = 0;
  function buildFx(kind: string): HTMLElement {
    const el = h('div', `efb-fx fx-${kind}`);
    let inner = '';
    if (kind === 'slash') inner = '<i></i><i></i><i></i>';
    else if (kind === 'arc') inner = '<i></i>';
    else if (kind === 'tip') inner = '<i class="g"></i><i class="s"></i>';
    else if (kind === 'glow') inner = '<i class="g"></i><i class="r"></i>';
    else {
      if (kind !== 'wind') inner += '<i class="g"></i>';
      if (kind === 'holy') inner += '<i class="b"></i>';
      const cnt = FX_COUNT[kind] ?? 0, total = cnt ? Math.max(2, Math.round(cnt * G.particles)) : 0;
      for (let n = 0; n < total; n++) {
        const an = (n / total) * Math.PI * 2;
        inner += `<i class="p" style="--n:${n};--dx:${Math.round(Math.cos(an) * 34 + (n % 2 ? 6 : -6))};--dy:${Math.round(Math.sin(an) * 34)};--r:${(n * 37) % 70 - 35}deg"></i>`;
      }
    }
    el.innerHTML = inner; el.style.display = 'none'; fxl.appendChild(el);
    return el;
  }
  function spawnFx(kind: string, color: string, x: number, y: number, scale = 1, flip = false): void {
    if (skipping || (fxLive >= G.maxFx && kind !== 'slash' && kind !== 'arc' && kind !== 'tip')) return;
    const list = fxFree.get(kind) ?? []; fxFree.set(kind, list);
    const el = list.pop() ?? buildFx(kind);
    el.classList.toggle('is-flip', flip);
    el.style.translate = `${x}px ${y}px`; el.style.scale = String(scale); el.style.setProperty('--c', color);
    restart(el); fxLive++;
    timers.timeout(() => { el.style.display = 'none'; list.push(el); fxLive--; }, 1000);
  }
  function projectile(from: UV, to: UV, color: string, ms: number, style: 'arrow' | 'spell' = 'spell'): void {
    if (skipping) return;
    const a = anchor(from, 'tip'), c = anchor(to, 'body');
    const dx = c.x - a.x, dy = c.y - a.y;
    const ang = Math.atan2(dy, dx) * (180 / Math.PI);
    const p = h('div', `efb-proj efb-proj--${style}`);
    p.style.setProperty('--c', color); p.style.left = `${a.x}px`; p.style.top = `${a.y}px`;
    fxl.appendChild(p);
    const lift = style === 'arrow' ? -10 : -18;
    const angMid = Math.atan2(dy + lift, dx) * (180 / Math.PI);
    p.animate([
      { transform: `translate(0,0) rotate(${angMid.toFixed(1)}deg) scale(.75)`, opacity: 0.9 },
      { transform: `translate(${(dx * 0.5).toFixed(1)}px, ${(dy * 0.5 + lift).toFixed(1)}px) rotate(${ang.toFixed(1)}deg) scale(1.12)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${ang.toFixed(1)}deg) scale(.95)`, opacity: 1 },
    ], { duration: ms, easing: style === 'arrow' ? 'linear' : 'ease-in' });
    timers.timeout(() => p.remove(), Math.max(0, ms - 8));
  }
  if (location.search.includes('efbdebug')) (window as unknown as Record<string, unknown>).__efb = { spawnFx, anchor, views, kill: (id: string) => { const v = views.get(id); if (v) { setAlive(v, false); b.players.concat(b.enemies).forEach((u) => { if (u.id === id) u.alive = false; }); renderQueue(); } } };
  const later = (ms: number, fn: () => void): void => { if (!skipping) timers.timeout(fn, ms / spd()); };
  // Attack / cast animation + skill effects on top. Returns how long the caller should wait (ms at x1) before damage numbers appear.
  function animateSkill(v: UV, u: BattleUnit, skillIdx: number, targetIds: string[], passive: boolean): number {
    if (skipping) return 0;
    const sk = u.skills[skillIdx];
    const color = ELEMENT_COLORS[u.element];
    const targets = targetIds.map((id) => views.get(id)).filter((t): t is UV => !!t);
    const hostile = targets.some((t) => t.side !== v.side);
    const ult = skillIdx >= 2 && !passive;
    const kind = FX_KIND[u.element] ?? 'fire';
    const heals = !!sk?.effects.some((e) => e.kind === 'heal');
    const sc = ult ? 1.3 : 1;
    const dir = v.side === 'player' ? 1 : -1;
    const style = attackStyleFor(v.weapon, u.role, passive || !hostile);
    const mvAnim = (frames: Keyframe[], ms: number, easing = 'ease-in-out') => v.mv.animate(frames, { duration: ms / spd(), easing });

    if (style === 'support') {
      const dur = passive ? 340 : 420;
      const tip = anchor(v, 'tip');
      mvAnim([
        { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
        { transform: `translate(0,-10px) rotate(${-5 * dir}deg) scale(1.04,1.03)`, offset: 0.42 },
        { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
      ], dur);
      spawnFx('tip', heals ? '#8dff9f' : color, tip.x, tip.y, 0.85);
      spawnFx('glow', heals ? '#6fe08a' : color, anchor(v, 'body').x, anchor(v, 'body').y, 0.85);
      const hit = Math.round(dur * 0.6);
      for (const t of targets) {
        const a = anchor(t, 'body');
        later(hit - 40, () => spawnFx(heals ? 'heal' : 'glow', heals ? '#6fe08a' : color, a.x, a.y, heals ? 1.05 : 0.95));
      }
      return hit;
    }

    if (style === 'melee') {
      const dur = ult ? 540 : 420;
      const hit = Math.round(dur * 0.42);
      const single = targets.length === 1;
      v.el.classList.add('is-lunging');
      timers.timeout(() => v.el.classList.remove('is-lunging'), (dur + 40) / spd());
      if (v.arms?.length) {
        for (const arm of v.arms) {
          arm.el.animate([
            { transform: 'rotate(0deg)' },
            { transform: `rotate(${arm.windup}deg)`, offset: 0.2 },
            { transform: `rotate(${arm.strike}deg)`, offset: 0.42 },
            { transform: `rotate(${Math.round(arm.strike * 0.65)}deg)`, offset: 0.62 },
            { transform: 'rotate(0deg)' },
          ], { duration: dur / spd(), easing: 'ease-in-out' });
        }
      }
      if (single) {
        const t = targets[0]!; const a = anchor(v); const c = anchor(t);
        const dx = (c.x - a.x) * 0.68, dy = (c.y - a.y) * 0.68;
        mvAnim([
          { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
          { transform: `translate(${(-dx * 0.14).toFixed(1)}px, ${(-dy * 0.06).toFixed(1)}px) rotate(${-10 * dir}deg) scale(1.02,0.96)`, offset: 0.18 },
          { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${14 * dir}deg) scale(1.12,0.94)`, offset: 0.42 },
          { transform: `translate(${(dx * 0.92).toFixed(1)}px, ${(dy * 0.92).toFixed(1)}px) rotate(${6 * dir}deg) scale(1.04,0.98)`, offset: 0.62 },
          { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
        ], dur);
        later(hit - 45, () => {
          const p = anchor(t);
          spawnFx('arc', color, p.x, p.y, sc, dir < 0);
          spawnFx('slash', color, p.x, p.y, sc);
          spawnFx(kind, color, p.x, p.y, ult ? 1.05 : 0.65);
        });
      } else {
        // Multi-target melee sweep: step forward with a wide lean and slash arc across each target.
        const sx = 28 * dir;
        mvAnim([
          { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
          { transform: `translate(${-8 * dir}px, 0) rotate(${-12 * dir}deg) scale(1.02,0.96)`, offset: 0.2 },
          { transform: `translate(${sx}px, -4px) rotate(${15 * dir}deg) scale(1.1,0.95)`, offset: 0.44 },
          { transform: `translate(${sx * 0.8}px, 0) rotate(${5 * dir}deg) scale(1.02,0.99)`, offset: 0.64 },
          { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
        ], dur);
        later(hit - 45, () => {
          for (const t of targets) {
            const p = anchor(t);
            spawnFx('arc', color, p.x, p.y, sc * 0.9, dir < 0);
            spawnFx('slash', color, p.x, p.y, sc * 0.9);
          }
        });
      }
      return hit;
    }

    if (style === 'ranged') {
      // Bow / ranger: pull back to draw, snap forward on release, sleek arrow streak to target.
      const pre = ult ? 220 : 170, fly = ult ? 200 : 170;
      const dur = pre + fly + 60;
      mvAnim([
        { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
        { transform: `translate(${-9 * dir}px, 2px) rotate(${-6 * dir}deg) scale(0.95,1.03)`, offset: 0.34 },
        { transform: `translate(${5 * dir}px, -2px) rotate(${4 * dir}deg) scale(1.04,0.97)`, offset: 0.5 },
        { transform: `translate(${-3 * dir}px, 0) rotate(${-1 * dir}deg) scale(0.99,1.01)`, offset: 0.68 },
        { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
      ], dur);
      const tip = anchor(v, 'tip');
      later(pre - 30, () => spawnFx('tip', '#fff6d6', tip.x, tip.y, 0.55));
      for (const t of targets) {
        later(pre - 10, () => projectile(v, t, color, fly / spd(), 'arrow'));
        later(pre + fly - 20, () => {
          const p = anchor(t);
          spawnFx('slash', color, p.x, p.y, ult ? 1.0 : 0.72);
          spawnFx(kind, color, p.x, p.y, ult ? 0.95 : 0.62);
        });
      }
      return pre + fly;
    }

    // caster (wand/staff/orb/tome/mystic): raise weapon, tip glow pulse, spell bolt, element burst.
    const pre = ult ? 260 : 200, fly = ult ? 210 : 180;
    const dur = pre + fly + 70;
    mvAnim([
      { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
      { transform: `translate(${-4 * dir}px, -14px) rotate(${-7 * dir}deg) scale(1.06,1.04)`, offset: 0.38 },
      { transform: `translate(${7 * dir}px, -10px) rotate(${6 * dir}deg) scale(1.08,1.0)`, offset: 0.56 },
      { transform: 'translate(0,0) rotate(0deg) scale(1,1)' },
    ], dur);
    const tip = anchor(v, 'tip');
    spawnFx('tip', color, tip.x, tip.y, 0.95 * sc);
    spawnFx('glow', color, anchor(v, 'body').x, anchor(v, 'body').y, 0.78 * sc);
    const bulk = targets.length > 3;
    for (const t of targets) {
      if (!bulk) later(pre - 20, () => projectile(v, t, color, fly / spd(), 'spell'));
      later(pre + (bulk ? 0 : fly) - 20, () => { const p = anchor(t); spawnFx(kind, color, p.x, p.y, sc); });
    }
    return pre + (bulk ? 0 : fly);
  }
  function pulse(v: UV | undefined, cls: string, ms = 380): void {
    if (!v || skipping) return;
    v.el.classList.remove(cls); void v.el.offsetWidth; v.el.classList.add(cls);
    timers.timeout(() => v.el.classList.remove(cls), ms);
  }
  function banner(html: string, cls = ''): void {
    if (skipping) return;
    if (cls.includes('is-pas') && bannerEl.style.display !== 'none' && !bannerEl.classList.contains('is-pas')) return;
    bannerEl.className = `efb-banner ${cls}`; bannerEl.innerHTML = html; restart(bannerEl);
  }
  function waveSplash(text: string, sub: string, boss: boolean): void {
    if (skipping) return;
    const w = h('div', `efb-wave${boss ? ' is-boss' : ''}`, `<small>${esc(sub)}</small>${esc(text)}`);
    root.appendChild(w); timers.timeout(() => w.remove(), 1000);
  }

  function setActive(id: string | null): void {
    for (const v of views.values()) v.el.classList.toggle('is-active', v.id === id);
  }

  // ---------- event playback ----------
  async function play(evs: BattleEvent[]): Promise<void> {
    for (const e of evs) {
      if (timers.dead) return;
      switch (e.type) {
        case 'wave_start': {
          for (const [id, v] of views) if (v.side === 'enemy') { v.el.remove(); views.delete(id); }
          placeEnemies(e.enemyIds);
          const boss = e.enemyIds.some((id) => getUnit(b, id)?.boss);
          bg.classList.toggle('is-boss', boss);
          music(boss ? 'boss' : 'battle');
          (title.querySelector('[data-w]') as HTMLElement).innerHTML = statusLine(b.turn);
          waveSplash(boss ? 'BOSS' : `Wave ${e.wave + 1}`, boss ? `Wave ${e.wave + 1} of ${e.totalWaves}` : e.wave === 0 ? st.name : `${e.wave + 1} of ${e.totalWaves}`, boss);
          renderQueue();
          await wait(e.wave === 0 ? 1100 : 900);
          break;
        }
        case 'turn_start': {
          setActive(e.unitId);
          (title.querySelector('[data-w]') as HTMLElement).innerHTML = statusLine(e.turn);
          await wait(160); break;
        }
        case 'turn_skipped': float(views.get(e.unitId), e.reason === 'stun' ? 'Stunned!' : 'Frozen!', 'is-txt'); pushLog(`${views.get(e.unitId)?.name} cannot act (${e.reason}).`); await wait(450); break;
        case 'skill_used': {
          const u = getUnit(b, e.unitId); const v = views.get(e.unitId);
          const sk = u?.skills[e.skillIndex];
          const ult = e.skillIndex >= 2 && !e.passive;
          banner(`${icon(u?.element ?? 'ember', 14)} ${esc(u?.name ?? '')}: ${esc(sk?.name ?? '')}`, e.passive ? 'is-pas' : ult ? 'is-ult' : '');
          pushLog(`${u?.name ?? '?'} uses ${sk?.name ?? 'a skill'}${e.passive ? ' (passive)' : ''}.`);
          sfx(ult ? 'ult' : 'skill', { element: u?.element, role: u?.role });
          const lead = v && u ? animateSkill(v, u, e.skillIndex, e.targetIds, e.passive) : 0;
          if (ult && !skipping && G.flash) { const fl = h('div', 'efb-flash'); root.appendChild(fl); timers.timeout(() => fl.remove(), 400); }
          await wait(Math.max(e.passive ? 300 : 240, lead + 40)); break;
        }
        case 'damage': {
          const v = views.get(e.targetId);
          if (v) { v.hp = e.hpAfter; paintHp(v); }
          if (e.blocked) float(v, 'Immune', 'is-txt');
          else {
            const adv = e.advantage === 'strong' ? '<small style="color:#ffb347">&#9650;</small>' : e.advantage === 'weak' ? '<small style="color:#7fc8ff">&#9660;</small>' : '';
            const col = e.dot ? ` style="color:${STATUS_UI[e.dot].color}"` : '';
            float(v, e.amount > 0 ? `<span${col}>${fmt(e.amount)}</span>${e.crit ? '!' : ''}${adv}` : 'Absorbed', e.crit ? 'is-crit' : e.amount > 0 ? '' : 'is-txt');
            pulse(v, 'is-hit'); sfx(e.crit ? 'crit' : 'hit');
            if (e.crit && !skipping && G.flash) { const fl = h('div', 'efb-flash'); root.appendChild(fl); timers.timeout(() => fl.remove(), 400); }
          }
          await wait(e.crit ? 380 : e.dot ? 300 : 240); break;
        }
        case 'heal': { const v = views.get(e.targetId); if (v) { v.hp = e.hpAfter; paintHp(v); } if (e.amount > 0) float(v, `+${fmt(e.amount)}`, 'is-heal'); pulse(v, 'is-healed', 500); sfx('heal'); await wait(240); break; }
        case 'status_applied': {
          const v = views.get(e.targetId);
          if (v) { v.statuses = v.statuses.filter((s) => s.id !== e.status); v.statuses.push({ id: e.status, turns: e.turns }); paintStatuses(v); float(v, STATUS_UI[e.status].label, 'is-txt'); }
          await wait(110); break;
        }
        case 'status_resisted': float(views.get(e.targetId), 'Resist', 'is-txt'); await wait(90); break;
        case 'status_expired': case 'status_removed': { const v = views.get(e.targetId); if (v) { v.statuses = v.statuses.filter((s) => s.id !== e.status); paintStatuses(v); } break; }
        case 'death': { const v = views.get(e.unitId); if (v) { v.hp = 0; paintHp(v); setAlive(v, false); v.statuses = []; paintStatuses(v); pushLog(`${v.name} falls.`); } renderQueue(); await wait(420); break; }
        case 'revive': { const v = views.get(e.unitId); if (v) { v.hp = e.hp; paintHp(v); setAlive(v, true); float(v, 'Revived!', 'is-heal is-txt'); } await wait(400); break; }
        case 'wave_clear': { await wait(260); for (const v of views.values()) if (v.side === 'enemy') v.el.classList.add('is-leaving'); await wait(380); break; }
        default: break;
      }
    }
  }

  // ---------- manual control ----------
  function onUnitTap(v: UV): void {
    if (!targetMode || !targetMode.ids.includes(v.id) || !manualWaiter) return;
    const w = manualWaiter; const idx = targetMode.index;
    clearTargets(); w({ index: idx, target: v.id });
  }
  function clearTargets(): void { targetMode = null; for (const v of views.values()) v.el.classList.remove('is-target', 'is-ally'); }
  function enterTargetMode(ls0: LegalSkill): void {
    targetMode = { index: ls0.index, ids: ls0.targetIds };
    for (const id of ls0.targetIds) { const v = views.get(id); if (v) { v.el.classList.add('is-target'); v.el.classList.toggle('is-ally', v.side === 'player'); } }
  }

  function showSkillPanel(u: BattleUnit): void {
    const legal = getLegalSkills(b, u);
    const def = content.heroes.find((x) => x.id === u.defId);
    panel.innerHTML = '';
    panel.appendChild(h('div', 'efb-who', `${icon(u.element, 18)} <span>${esc(u.name)}</span><span class="ef-caption">choose a skill</span>`));
    const grid = h('div', 'efb-skills');
    u.skills.forEach((sk, index) => {
      if (sk.passive) return;
      const l = legal.find((x) => x.index === index);
      const cdLeft = u.cooldowns[index] ?? 0;
      const bt = h('button', `efb-skill${index >= 2 ? ' is-ult' : ''}`, `${cdLeft > 0 ? `<span class="cd">${cdLeft}</span>` : ''}<span>${esc(sk.name)}</span><small>${describeTarget(sk.target)}${sk.cooldown ? ` &middot; CD ${sk.cooldown}` : ''}</small>`);
      bt.type = 'button'; bt.title = sk.desc;
      if (!l) bt.setAttribute('disabled', '');
      bt.addEventListener('click', () => {
        if (!l || !manualWaiter) return;
        clearTargets();
        grid.querySelectorAll('.is-sel').forEach((x) => x.classList.remove('is-sel')); bt.classList.add('is-sel');
        if (l.needsTarget) { enterTargetMode(l); hint.textContent = `${sk.name}: tap a highlighted ${l.skill.target === 'ally' ? 'ally' : 'enemy'}.`; }
        else { const w = manualWaiter; w({ index, target: l.targetIds.length === 1 ? l.targetIds[0] : undefined }); }
      });
      grid.appendChild(bt);
    });
    const hint = h('div', 'efb-hint', def?.skills[1]?.desc ? esc(def.skills[1].desc) : 'Tap a skill.');
    hint.textContent = 'Tap a skill to act.';
    panel.append(grid, hint);
  }

  function waitForPlayer(u: BattleUnit): Promise<'auto' | { index: number; target?: string }> {
    return new Promise((resolve) => {
      manualWaiter = (a) => { manualWaiter = null; clearTargets(); resolve(a); };
      showSkillPanel(u);
    });
  }

  function setAuto(on: boolean): void {
    auto = on; lsSet(PREF_AUTO, on ? '1' : '0'); setBattleAuto(on);
    if (!on) usedManual = usedManual || false;
    refreshControls();
    if (on && manualWaiter) manualWaiter('auto'); else if (!manualWaiter) renderLog();
  }

  function doSkip(): void {
    if (!canSkip() || finished) return;
    skipping = true; setBattleAuto(true);
    if (manualWaiter) manualWaiter('auto');
  }

  // ---------- main loop ----------
  async function loop(): Promise<void> {
    try {
      await play(b.events.slice(evPtr)); evPtr = b.events.length; syncAll(); renderLog();
      let guard = 0;
      while (b.state === 'running' && !timers.dead && guard++ < 5000) {
        if (skipping) { setBattleAuto(true); let g = 0; while (b.state === 'running' && g++ < 100000) stepTurn(b); break; }
        if (b.pendingId && !b.auto) {
          const u = getActiveUnit(b);
          if (!u) { setBattleAuto(true); continue; }
          const a = await waitForPlayer(u);
          if (timers.dead) return;
          if (a === 'auto') { setBattleAuto(true); continue; }
          usedManual = true; root.dataset.acted = '1';
          let evs: BattleEvent[];
          try { const n = b.events.length; evs = performAction(b, a.index, a.target); ops.push({ n, s: a.index, ...(a.target ? { t: a.target } : {}) }); } catch (err) { console.error(err); setBattleAuto(true); continue; }
          renderLog(); await play(evs); evPtr = b.events.length; syncAll(); continue;
        }
        const evs = stepTurn(b);
        evPtr = b.events.length;
        await play(evs);
        if (!skipping) syncAll();
        if (b.pendingId && !b.auto) { setActive(b.pendingId); }
      }
    } catch (err) {
      console.error('battle loop failed', err);
      ctx.toast('Battle error. Resolving automatically.', 'bad');
      try { b.auto = true; let g = 0; while (b.state === 'running' && g++ < 100000) stepTurn(b); } catch { /* ignore */ }
    }
    if (timers.dead) return;
    if (b.state === 'running') { // should be impossible: force-resolve
      b.auto = true; let g = 0; while (b.state === 'running' && g++ < 100000) stepTurn(b);
    }
    syncAll(); setActive(null);
    await finish();
  }

  // ---------- result ----------
  const wins = (): boolean => b.state === 'victory';

  async function finish(): Promise<void> {
    finished = true; refreshControls();
    const r = getResult(b);
    const stars = r.victory ? (r.deaths === 0 ? 3 : r.deaths === 1 ? 2 : 1) : 0;
    if (isBoss) await showBossResult(); else if (r.victory) await playVictory(stars); else showDefeat(r.reason);
  }

  async function showBossResult(): Promise<void> {
    music(null);
    const dmg = bossDamage(b.events);
    type BossRes = { damage: number; tier: number; tierName: string | null; paidTiers: number[]; grants: { item: RewardItem }[] };
    let res = null as BossRes | null;
    try {
      const t = ctx.economy.bossSettle(ctx.getSave(), dmg, recordOps ? { seed, squad: members.map((m) => m.inst.uid), ops, upTo: b.events.length } : undefined); ctx.update(() => t.save);
      res = t.txn.result as BossRes;
    } catch (err) { ctx.toast(err instanceof Error ? err.message : 'Could not record the trial.', 'bad'); }
    const tier = res?.tier ?? bossTierFor(dmg);
    sfx(tier ? 'victory' : 'defeat');
    const items = mergeItems((res?.grants ?? []).map((g) => g.item));
    const body = h('div', 'efb-res');
    body.innerHTML = `<div class="ef-caption" style="text-align:center">Total damage</div><div class="ef-num ef-gold-text" style="font-size:32px;text-align:center">${fmt(res?.damage ?? dmg)}</div>
      <div class="ef-body" style="text-align:center">${tier ? `Reached <b class="ef-gold-text">${esc(BOSS_TIERS[tier - 1]!.name)}</b>${res && !res.paidTiers.length ? ' (already collected today)' : ''}` : `Below Bronze (${fmt(BOSS_TIERS[0]!.damage)}). Level up, gear up and try again.`}</div>
      ${items.length ? `<div><div class="ef-label" style="margin-bottom:6px;text-align:center">Rewards</div>${tilesHTML(items)}</div>` : ''}`;
    const lbLine = h('div', 'ef-small ef-dim');
    lbLine.style.textAlign = 'center';
    if (issuedSeed !== null) { lbLine.textContent = 'Posting to the leaderboard...'; body.append(lbLine); }
    const acts = h('div', 'ef-modal__actions');
    acts.append(btn('Back to Trials', 'ef-btn--primary', () => home()));
    body.append(acts);
    resModal = ctx.modal(body, { title: tier ? 'Boss Trial' : 'Boss Trial: no tier', dismissable: false });
    if (issuedSeed !== null) void postToBoard(lbLine);
  }

  async function postToBoard(line: HTMLElement): Promise<void> {
    try {
      const r = await cloud!.submitBoss(issuedSeed!);
      line.innerHTML = `Leaderboard: <b class="ef-gold-text">#${r.rank}</b> of ${r.total} today. Server-verified damage ${fmt(r.damage)}${r.improved ? '' : ` (your best today is ${fmt(r.best)})`}.`;
    } catch (e) {
      const code = (e as { code?: string }).code;
      line.textContent = code === 'display_name_required' ? 'Set a leaderboard name in Settings to appear on the board.' : code === 'network' ? 'Offline: this score was not posted.' : code === 'seed_expired' ? 'This run took too long to post (seeds last 30 minutes), so it is not ranked.' : 'Could not post to the leaderboard.';
    }
  }

  function launch(next: Stage): void {
    if (!ctx.adminState.infiniteEnergy) {
      let ok = true;
      try { const t = ctx.economy.startStage(ctx.getSave(), next); ctx.update(() => t.save); } catch { ok = false; }
      if (!ok) { ctx.toast('Not enough energy. It refills over time, or visit the Shop.', 'bad'); return; }
    }
    nav('battle', { stageId: next.id, paid: '1', chapter: String(next.chapter) });
  }

  async function playVictory(stars: number): Promise<void> {
    music(null); sfx('victory');
    const before = ctx.getSave();
    const first = !(st.id in before.progress.clearedStages);
    const claim: BattleClaim = { stageId: st.id, seed, squad: members.map((m) => m.inst.uid), auto: !usedManual, won: true, turns: b.turn, stars, ...(recordOps ? { ops } : {}) };
    let items: RewardItem[] = (first ? st.firstClear : st.repeat).items;
    let levelUps: { uid: string; to: number }[] = [];
    let after: PlayerSave = before;
    try {
      const t = ctx.economy.completeStage(before, st, claim, isStoryStage(st) ? activeEvent('weekend_double', ctx.now()) ?? undefined : undefined);
      after = t.save; ctx.update(() => t.save);
      const res = t.txn.result as { items?: RewardItem[]; grants?: { item: RewardItem }[]; levelUps?: { uid: string; to: number }[]; stars?: number } | undefined;
      if (res?.items) items = res.items; else if (res?.grants) items = res.grants.map((g) => g.item);
      if (res?.levelUps) levelUps = res.levelUps;
    } catch (err) {
      ctx.toast(err instanceof Error ? err.message : 'Could not record victory.', 'bad');
    }
    const bestStars = Math.max(stars, stageCleared(after, st.id));
    const body = h('div', 'efb-res');
    body.innerHTML = `<div class="efb-res__stars">${[1, 2, 3].map((i) => `<span class="ef-star${i <= stars ? ' is-on' : ''}">${icon('star', 46)}</span>`).join('')}</div>
      <div class="ef-caption">${first ? '<span class="ef-badge ef-badge--new">FIRST CLEAR</span> ' : ''}Turns: ${b.turn} &middot; Best: ${bestStars}/3 stars</div>
      <ul>${starCriteria({ deaths: r0().deaths }).map((c, i) => `<li class="${(i === 0) || (i === 1 && r0().deaths <= 1) || (i === 2 && r0().deaths === 0) ? 'is-met' : 'is-miss'}">&#9733; ${esc(c)}</li>`).join('')}</ul>
      <div><div class="ef-label" style="margin-bottom:6px">Rewards</div>${tilesHTML(mergeItems(items))}</div>
      ${levelUps.length ? `<div class="ef-small ef-gold-text">${levelUps.map((l) => `${esc(members.find((m) => m.inst.uid === l.uid)?.def.name ?? 'Hero')} reached Lv ${l.to}`).join(' &middot; ')}</div>` : ''}`;
    const acts = h('div', 'ef-modal__actions');
    const finalFirst = !elite && !isDungeon && !isVariant && first && chapter && st.index === Math.max(...chapter.stages.map((s) => s.index));
    const back = () => home();
    const goBack = async () => {
      if (finalFirst && chapterOutros[st.chapter]) { await showDialogue(chapterOutros[st.chapter], { title: `${chapter?.name ?? ''} complete` }).done; nav('campaign'); }
      else back();
    };
    const nextBase = !elite && !isDungeon && !isBoss && chapter ? chapter.stages.find((s) => s.index === st.index + 1) : undefined;
    const nextSt = nextBase && isVariant && mode.difficulty !== 'normal' ? variantStage(nextBase, mode.difficulty) : nextBase;
    acts.append(btn('Map', 'ef-btn--secondary', () => void goBack()), btn('Replay', 'ef-btn--secondary', () => launch(st)));
    if (nextSt && stageOpen(after, nextSt, content.chapters)) acts.append(btn('Next', 'ef-btn--primary', () => launch(nextSt)));
    if (inTutorial(after)) body.append(h('div', 'efb-tip', 'Great fight! Tap Map: your free summon is waiting there.'));
    else if (nextSt?.id === 'c1s2' && !after.flags.ftue?.skipped && !after.progress.clearedStages['c1s2']) body.append(h('div', 'efb-tip', 'Next up: 1-2 Wick Has Opinions. Tap Next!'));
    body.append(acts);
    resModal = ctx.modal(body, { title: 'Victory!', dismissable: false });
  }
  const r0 = () => getResult(b);

  function showDefeat(reason?: 'wipe' | 'stalemate'): void {
    music(null); sfx('defeat');
    const power = squadPower(ctx.getSave(), content);
    const tone = powerTone(power, st.recommendedPower);
    const body = h('div', 'efb-res');
    body.innerHTML = `<div class="ef-body">${reason === 'stalemate' ? 'The fight dragged on too long and the Dusk swallowed the field.' : 'Your squad has fallen. The lantern flickers, but does not go out.'}</div>
      <div class="ef-panel ef-panel--inset"><div class="ef-caption">YOUR SQUAD POWER</div><b class="ef-num efc-pw--${tone}" style="font-size:20px;color:${tone === 'ok' ? 'var(--ef-ok)' : tone === 'warn' ? 'var(--ef-warn)' : '#ff7a6a'}">${fmt(power)}</b> <span class="ef-dim ef-small">/ recommended ${fmt(st.recommendedPower)}</span></div>
      <div class="ef-small ef-dim">Tip: level up heroes, equip gear, or build Echo Bonds, then try again.</div>`;
    const acts = h('div', 'ef-modal__actions');
    acts.append(btn('Back', 'ef-btn--secondary', () => home()), btn('Retry', 'ef-btn--primary', () => launch(st)));
    body.append(acts);
    resModal = ctx.modal(body, { title: 'Defeat', dismissable: false });
    void wins;
  }

  function confirmRetreat(): void {
    if (finished) return;
    const body = h('div', 'ef-col ef-gap-3', `<p class="ef-body">${isBoss ? 'Leave the trial? The attempt is used, and the damage dealt so far counts.' : 'Leave the battle? The energy spent is not refunded.'}</p>`);
    const acts = h('div', 'ef-modal__actions');
    let m: { close(): void } | null = null;
    acts.append(btn('Keep fighting', 'ef-btn--secondary', () => m?.close()), btn('Retreat', 'ef-btn--danger', () => { m?.close(); if (isBoss) { finished = true; timers.clear(); void showBossResult(); } else home(); }));
    body.append(acts);
    m = ctx.modal(body, { title: 'Retreat?', dismissable: true });
  }

  // Decode and bake every sprite and build the effect pools before the first turn, so nothing loads mid-fight.
  function loadSprite(side: 'player' | 'enemy', defId: string): Promise<void> {
    const url = spriteUrl(side, defId);
    if (sprites.has(url)) return Promise.resolve();
    const info: SprInfo = { baked: null, ar: 0.66 }; sprites.set(url, info);
    return new Promise((res) => {
      const img = new Image(); img.decoding = 'async';
      img.onload = () => { void img.decode().catch(() => undefined).then(() => { info.ar = img.naturalWidth / img.naturalHeight; if (G.rim) info.baked = bakeRim(img, side); res(); }); };
      img.onerror = () => res();
      img.src = url;
    });
  }
  async function preload(): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const p of b.players) jobs.push(loadSprite('player', p.defId));
    for (const w of waves) for (const e of w) jobs.push(loadSprite('enemy', e.def.id));
    await Promise.race([Promise.all(jobs), new Promise<void>((r) => window.setTimeout(r, 4000))]);
    const kinds = new Set<string>(['slash', 'glow', 'heal']);
    for (const u of [...b.players, ...b.enemies, ...waves.flat().map((e) => ({ element: e.def.element }))]) { const k = FX_KIND[u.element ?? '']; if (k) kinds.add(k); }
    measure();
    fxl.classList.add('is-warm');
    for (const k of kinds) { const l: HTMLElement[] = []; fxFree.set(k, l); for (let i = 0; i < 2; i++) { const el = buildFx(k); restart(el); l.push(el); } }
    for (let i = 0; i < 6; i++) { const f = h('div', 'efb-float is-txt', '.'); fxl.appendChild(f); restart(f); floatFree.push(f); }
    await new Promise<void>((r) => window.setTimeout(r, 180));
    for (const l of fxFree.values()) for (const el of l) el.style.display = 'none';
    for (const f of floatFree) f.style.display = 'none';
    fxl.classList.remove('is-warm');
  }
  async function start(): Promise<void> {
    await preload();
    if (timers.dead) return;
    b.players.forEach((p, i) => {
      const [x, y] = slotFor(i, b.players.length);
      const v = makeView(p, x, y, i); v.el.classList.add('is-entering'); v.el.addEventListener('animationend', (ev) => { if (ev.target === v.el) v.el.classList.remove('is-entering'); }); arena.appendChild(v.el);
    });
    renderLog();
    await loop();
  }
  refreshControls();
  void start();
  return { el: root, destroy: () => { timers.clear(); manualWaiter = null; resModal?.close(); } };
};
