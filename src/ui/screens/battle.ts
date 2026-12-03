// Battle screen: animated playback of the engine event log, AUTO/manual, speed, skip, result modal.
import type { PlayerSave, RewardItem, Stage } from '../../core/types';
import type { BattleClaim } from '../../core/economy';
import { mulberry32 } from '../../core/rng';
import { enemyPortraitSVG, heroPortraitSVG } from '../../art/portrait';
import { icon, ELEMENT_COLORS } from '../../art/icons';
import { createBattle, getActiveUnit, getLegalSkills, getResult, getUnit, performAction, stepTurn } from '../../engine/battle';
import type { Battle, BattleEvent, BattleUnit, LegalSkill } from '../../engine/types';
import { chapterOutros } from '../../data/story/dialogue';
import type { AppContext, Screen, ScreenFactory } from '../context';
import { bondLabel, buildSquad, findStageById, isEliteStage, mergeItems, powerTone, squadPower, stageCleared, stageOpen } from './shared/game';
import { compactNum, describeTarget, effectiveSpeed, nextSpeed, predictQueue, starCriteria, statusIconHTML, STATUS_UI } from './shared/battleView';
import { showDialogue } from './shared/dialogue';
import { bindContent, tilesHTML } from './shared/rewardView';
import { btn, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efb { position: relative; display: flex; flex-direction: column; height: 100%; overflow: hidden !important; padding: 0 !important; background: radial-gradient(120% 60% at 50% 0%, #2a3f6a 0%, #101a30 48%, #070a14 100%); }
.efb::before { content: ''; position: absolute; inset: 0; background: radial-gradient(60% 30% at 50% 100%, rgba(255,138,61,.18), transparent 70%); pointer-events: none; }
.efb-top { position: relative; z-index: 5; display: flex; flex-direction: column; gap: 6px; padding: calc(var(--ef-safe-top) + 8px) 10px 6px; background: linear-gradient(180deg, rgba(3,5,12,.9), rgba(3,5,12,.35)); }
.efb-top__row { display: flex; align-items: center; gap: 6px; }
.efb-title { flex: 1; min-width: 0; text-align: center; line-height: 1.1; }
.efb-title b { display: block; font-family: var(--ef-font-display); font-size: 14px; color: var(--ef-gold-hi); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.efb-title small { font-size: 11px; color: var(--ef-text-dim); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
.efb-ctl { min-height: 40px !important; min-width: 44px; padding: 0 12px !important; font-size: 12px !important; }
.efb-ctl.is-on { box-shadow: 0 0 14px rgba(255,138,61,.7), 0 3px 0 #6a2208 !important; }
.efb-queue { display: flex; align-items: center; gap: 4px; min-height: 34px; overflow: hidden; }
.efb-q { position: relative; flex: none; width: 30px; height: 30px; border-radius: 50%; overflow: hidden; border: 2px solid #4f9bff; background: #0b0710; transition: transform .25s var(--ef-ease); }
.efb-q svg { width: 100%; height: 100%; }
.efb-q.is-enemy { border-color: #e2483b; } .efb-q.is-now { transform: scale(1.22); box-shadow: 0 0 10px var(--ef-gold); border-color: var(--ef-gold); margin-right: 4px; }
.efb-queue__lbl { font-size: 9.5px; color: var(--ef-text-faint); font-weight: 800; letter-spacing: .1em; margin-right: 2px; }
.efb-field { position: relative; z-index: 2; flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: space-around; padding: 4px 8px; }
.efb-row { display: flex; justify-content: center; align-items: flex-end; gap: 6px; }
.efb-mid { position: relative; height: 40px; display: flex; align-items: center; justify-content: center; }
.efb-mid::before { content: ''; position: absolute; left: 6%; right: 6%; top: 50%; height: 1px; background: linear-gradient(90deg, transparent, var(--ef-line), transparent); }
.efb-banner { position: absolute; z-index: 8; left: 50%; top: 50%; transform: translate(-50%, -50%); white-space: nowrap; padding: 6px 16px; border-radius: 999px; background: linear-gradient(180deg, rgba(30,46,80,.96), rgba(8,12,24,.96)); border: 1.5px solid var(--ef-line); font-weight: 800; font-size: 13px; box-shadow: 0 4px 14px rgba(0,0,0,.6); animation: efb-banner 1s var(--ef-ease) both; display: flex; align-items: center; gap: 6px; pointer-events: none; }
.efb-banner.is-ult { border-color: var(--ef-gold); color: var(--ef-gold-hi); font-size: 15px; box-shadow: 0 0 22px rgba(255,200,87,.6); }
.efb-banner.is-pas { opacity: .85; font-size: 11px; }
.efb-wave { position: absolute; z-index: 9; left: 0; right: 0; top: 38%; text-align: center; pointer-events: none; font-family: var(--ef-font-display); font-size: 40px; font-weight: 800; color: var(--ef-gold-hi); text-shadow: 0 3px 0 #000, 0 0 30px rgba(255,138,61,.9); animation: efb-wave 1.4s var(--ef-ease) both; }
.efb-wave small { display: block; font-size: 14px; letter-spacing: .2em; color: var(--ef-text); }
.efb-wave.is-boss { color: #ff8a7a; text-shadow: 0 3px 0 #000, 0 0 34px rgba(226,72,59,.95); }
.efb-unit { position: relative; flex: 1 1 0; max-width: 92px; min-width: 0; display: flex; flex-direction: column; gap: 2px; transition: transform .28s var(--ef-ease), opacity .4s, filter .4s; }
.efb-unit--boss { max-width: 150px; }
.efb-unit__art { position: relative; aspect-ratio: 5 / 6; border-radius: 12px; overflow: hidden; background: #0b0710; border: 2px solid var(--el, #888); box-shadow: 0 0 10px color-mix(in srgb, var(--el, #888) 55%, transparent), inset 0 0 0 1px rgba(0,0,0,.6); }
.efb-unit__art svg { width: 100%; height: 100%; }
.efb-unit--enemy .efb-unit__art { border-color: color-mix(in srgb, var(--el, #888) 55%, #e2483b); }
.efb-unit--boss .efb-unit__art { border-width: 3px; box-shadow: 0 0 18px rgba(226,72,59,.7); }
.efb-unit__el { position: absolute; left: 3px; top: 3px; width: 20px; height: 20px; border-radius: 50%; background: rgba(5,8,16,.85); display: grid; place-items: center; border: 1px solid var(--el); }
.efb-unit__el svg { width: 14px; height: 14px; }
.efb-unit__name { font-size: 10.5px; font-weight: 800; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 0 #000; }
.efb-hp { position: relative; height: 11px; border-radius: 6px; background: rgba(0,0,0,.7); border: 1.5px solid var(--ef-ink); overflow: hidden; box-shadow: 0 0 0 1px rgba(242,193,78,.2); }
.efb-hp i { display: block; height: 100%; width: 100%; background: linear-gradient(180deg, #a4f0a0, #3fb352 55%, #1d6a2f); transition: width .35s var(--ef-ease); }
.efb-hp.is-low i { background: linear-gradient(180deg, #ffd27a, #ff8a3d 55%, #c4361f); }
.efb-unit--enemy .efb-hp i { background: linear-gradient(180deg, #ff9a8a, #e2483b 55%, #7a1010); }
.efb-hp span { position: absolute; inset: 0; display: grid; place-items: center; font-size: 8.5px; font-weight: 800; color: #fff; text-shadow: 0 1px 1px #000, 0 0 2px #000; }
.efb-meter { height: 4px; border-radius: 3px; background: rgba(0,0,0,.65); overflow: hidden; } .efb-meter i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, #4fa0ff, #9fe8ff); transition: width .3s linear; }
.efb-status { display: flex; flex-wrap: wrap; justify-content: center; gap: 1px; min-height: 15px; }
.efb-st { position: relative; display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 4px; background: rgba(0,0,0,.65); border: 1px solid #ff7a6a; animation: ef-pop .3s var(--ef-ease-bounce) both; }
.efb-st.is-buff { border-color: #6fcf7f; } .efb-st i { position: absolute; right: -2px; bottom: -3px; font-size: 8px; font-style: normal; font-weight: 800; color: #fff; text-shadow: 0 1px 1px #000; }
.efb-unit.is-active .efb-unit__art { box-shadow: 0 0 0 2px var(--ef-gold), 0 0 22px rgba(255,200,87,.9); }
.efb-unit.is-active::after { content: ''; position: absolute; top: -9px; left: 50%; width: 0; height: 0; margin-left: -6px; border: 6px solid transparent; border-top-color: var(--ef-gold); border-bottom: 0; animation: ef-bob 0.6s ease-in-out infinite alternate; }
.efb-unit.is-dead { opacity: .35; filter: grayscale(1); transform: scale(.92); } .efb-unit.is-leaving { opacity: 0; transform: translateY(-14px) scale(.9); }
.efb-unit.is-entering { animation: ef-pop .5s var(--ef-ease-bounce) both; }
.efb-unit.is-target .efb-unit__art { box-shadow: 0 0 0 3px #ff5f6d, 0 0 20px rgba(255,95,109,.9); animation: efb-pulse .7s ease-in-out infinite alternate; cursor: pointer; }
.efb-unit.is-target.is-ally .efb-unit__art { box-shadow: 0 0 0 3px #6fcf7f, 0 0 20px rgba(111,207,127,.9); }
.efb-unit.lunge-up { transform: translateY(-16px) scale(1.07); z-index: 4; } .efb-unit.lunge-down { transform: translateY(16px) scale(1.07); z-index: 4; }
.efb-unit.is-hit .efb-unit__art { animation: ef-shake 360ms ease-in-out; } .efb-unit.is-hit .efb-unit__art::after { content: ''; position: absolute; inset: 0; background: rgba(255,60,40,.45); animation: ef-fade-out .35s forwards; }
.efb-unit.is-healed .efb-unit__art::after { content: ''; position: absolute; inset: 0; background: rgba(90,255,130,.35); animation: ef-fade-out .5s forwards; }
.efb-floats { position: absolute; left: 0; right: 0; top: 18%; height: 0; z-index: 7; pointer-events: none; }
.efb-float { position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap; font-weight: 900; font-size: 19px; color: #fff; -webkit-text-stroke: 3px #1a0a0a; paint-order: stroke fill; text-shadow: 0 2px 0 rgba(0,0,0,.6); animation: efb-float 1s var(--ef-ease) forwards; }
.efb-float.is-crit { font-size: 28px; color: #ffe066; -webkit-text-stroke: 4px #5a1a00; animation-name: efb-crit; }
.efb-float.is-heal { color: #8dff9f; -webkit-text-stroke-color: #0a3a14; } .efb-float.is-txt { font-size: 12px; -webkit-text-stroke-width: 2.5px; letter-spacing: .04em; }
.efb-float small { font-size: 12px; margin-left: 2px; }
.efb-panel { position: relative; z-index: 5; min-height: 148px; padding: 8px 10px calc(10px + var(--ef-safe-bottom)); background: linear-gradient(180deg, rgba(8,12,26,.55), rgba(3,5,12,.96)); border-top: 1px solid var(--ef-line); }
.efb-log { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--ef-text-dim); }
.efb-log div { animation: ef-fade .3s both; } .efb-log div:last-child { color: var(--ef-text); font-weight: 700; }
.efb-skills { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.efb-skill { position: relative; min-height: 64px; padding: 6px 4px; border-radius: 12px; border: 2px solid var(--ef-ink); background: linear-gradient(180deg, #3b6a86, #1c3a52); color: var(--ef-text); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; cursor: pointer; box-shadow: 0 3px 0 rgba(0,0,0,.6); font-weight: 800; font-size: 12px; line-height: 1.15; text-align: center; }
.efb-skill small { font-size: 9.5px; color: #bcd; font-weight: 700; } .efb-skill.is-sel { outline: 3px solid var(--ef-gold); } .efb-skill:active { transform: translateY(2px); }
.efb-skill.is-ult { background: linear-gradient(180deg, #ffb347, #c4501c); color: #2a0d02; } .efb-skill.is-ult small { color: #5a2a08; }
.efb-skill[disabled] { filter: grayscale(1) brightness(.55); cursor: not-allowed; }
.efb-skill .cd { position: absolute; top: 3px; right: 5px; font-size: 11px; color: #ffd27a; }
.efb-hint { margin-top: 6px; text-align: center; font-size: 12px; color: var(--ef-gold-hi); font-weight: 700; }
.efb-who { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-weight: 800; font-size: 13px; }
.efb-flash { position: absolute; inset: 0; z-index: 6; pointer-events: none; background: radial-gradient(circle, rgba(255,230,150,.55), transparent 70%); animation: ef-fade-out .35s forwards; }
.efb-res { text-align: center; display: flex; flex-direction: column; gap: 12px; }
.efb-res__stars { display: flex; justify-content: center; gap: 6px; } .efb-res__stars .ef-star { width: 46px; height: 46px; display: inline-grid; opacity: .25; filter: grayscale(1); }
.efb-res__stars .ef-star.is-on { opacity: 1; filter: none; animation: ef-pop .6s var(--ef-ease-bounce) both; }
.efb-res__stars .ef-star:nth-child(2) { margin-top: -10px; animation-delay: .25s !important; } .efb-res__stars .ef-star:nth-child(3) { animation-delay: .5s !important; }
.efb-res ul { list-style: none; margin: 0; padding: 0; font-size: 12px; text-align: left; display: inline-block; align-self: center; }
.efb-res li.is-met { color: var(--ef-ok); } .efb-res li.is-miss { color: var(--ef-text-faint); }
@keyframes efb-banner { 0% { opacity: 0; transform: translate(-50%, -50%) scale(.7); } 15%, 80% { opacity: 1; transform: translate(-50%, -50%) scale(1); } 100% { opacity: 0; transform: translate(-50%, -80%) scale(1); } }
@keyframes efb-wave { 0% { opacity: 0; transform: scale(1.6); } 20%, 70% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(.95); } }
@keyframes efb-float { 0% { opacity: 0; transform: translate(-50%, 8px) scale(.6); } 15% { opacity: 1; transform: translate(-50%, -6px) scale(1.15); } 100% { opacity: 0; transform: translate(-50%, -52px) scale(1); } }
@keyframes efb-crit { 0% { opacity: 0; transform: translate(-50%, 8px) scale(.4) rotate(-6deg); } 20% { opacity: 1; transform: translate(-50%, -10px) scale(1.5) rotate(3deg); } 100% { opacity: 0; transform: translate(-50%, -64px) scale(1.1); } }
@keyframes efb-pulse { to { filter: brightness(1.3); } }
`;

const PREF_AUTO = 'emberfall:b:auto';
const PREF_SPEED = 'emberfall:b:speed';
const ls = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

interface UV {
  id: string; side: 'player' | 'enemy'; name: string; maxHp: number; hp: number; alive: boolean;
  el: HTMLElement; hpFill: HTMLElement; hpTxt: HTMLElement; hpBar: HTMLElement; meter: HTMLElement; st: HTMLElement; floats: HTMLElement;
  statuses: { id: import('../../core/types').StatusId; turns: number }[];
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
  const st: Stage = stage;
  const elite = isEliteStage(st);
  const chapter = content.chapters.find((c) => c.id === st.chapter);
  const { members, bonds } = buildSquad(save0, content);
  const enemyDef = (id: string) => content.enemies.find((e) => e.id === id);

  // energy: campaign normally pays before navigating (paid=1); otherwise pay here
  let blocked = '';
  if (!members.length) blocked = 'Your squad is empty. Choose heroes first.';
  else if (!stageOpen(save0, st, content.chapters)) blocked = 'This stage is still locked.';
  else if (ctx.params.paid !== '1' && !ctx.adminState.infiniteEnergy) {
    let ok = true;
    try { const t = ctx.economy.startStage(ctx.getSave(), st); ctx.update(() => t.save); } catch { ok = false; }
    if (!ok) blocked = 'Not enough energy.';
  }
  if (blocked) {
    root.className = 'ef-screen ef-center';
    root.innerHTML = `<div class="ef-panel ef-col ef-gap-3 ef-center" style="padding:24px;text-align:center"><h2 class="ef-h2">Cannot start</h2><p class="ef-small ef-dim">${esc(blocked)}</p></div>`;
    root.querySelector('.ef-panel')!.appendChild(btn('Back', 'ef-btn--primary', () => nav('campaign', { chapter: String(st.chapter) })));
    return { el: root };
  }

  // ---------- engine ----------
  const seed = ctx.newSeed('battle');
  const waves = st.waves.map((w) => w.map((id) => enemyDef(id)).filter((e): e is NonNullable<typeof e> => !!e));
  let auto = ls(PREF_AUTO) !== '0';
  let uiSpeed = Number(ls(PREF_SPEED)) || 1;
  let usedManual = false;
  const b: Battle = createBattle(members, waves, { rng: mulberry32(seed), auto, godMode: ctx.adminState.godMode });
  const canSkip = () => ctx.adminState.skipBattles || stageCleared(save0, st.id) > 0;
  let skipping = false, finished = false;
  let evPtr = 0;
  let manualWaiter: ((a: 'auto' | { index: number; target?: string }) => void) | null = null;
  let resModal: { close(): void } | null = null;
  const nav = (route: 'campaign' | 'battle', p?: Record<string, string>) => { resModal?.close(); resModal = null; ctx.navigate(route, p); };
  let targetMode: { index: number; ids: string[] } | null = null;

  // ---------- DOM ----------
  const views = new Map<string, UV>();
  const queueArt = new Map<string, string>();
  const top = h('div', 'efb-top');
  const retreat = btn(icon('close', 14) + ' Retreat', 'ef-btn--sm ef-btn--ghost efb-ctl', () => confirmRetreat());
  const title = h('div', 'efb-title', `<b>${esc(st.name)}</b><small data-w>Wave 1 / ${waves.length} &middot; Turn 0</small>`);
  const speedBtn = btn('x1', 'ef-btn--sm ef-btn--secondary efb-ctl', () => { uiSpeed = nextSpeed(uiSpeed); lsSet(PREF_SPEED, String(uiSpeed)); refreshControls(); });
  const autoBtn = btn('AUTO', 'ef-btn--sm ef-btn--secondary efb-ctl', () => setAuto(!auto));
  const skipBtn = btn('Skip', 'ef-btn--sm ef-btn--gold efb-ctl', () => doSkip());
  const row1 = h('div', 'efb-top__row'); row1.append(retreat, title, speedBtn, autoBtn);
  const queue = h('div', 'efb-queue');
  const row2 = h('div', 'efb-top__row');
  row2.append(queue);
  if (bonds.length) {
    const bb = btn(`${icon('star', 12)} Bond x${bonds.length}`, 'ef-btn--sm ef-btn--ghost efb-ctl', () => {
      const body = h('div', 'ef-col ef-gap-2', bonds.map((x) => `<div class="ef-panel ef-panel--inset" style="text-align:left"><b class="ef-gold-text">${esc(x.name)}</b> <span class="ef-badge ef-badge--ok">${esc(bondLabel(x))}</span><div class="ef-small ef-dim">${esc(x.blurb)}</div></div>`).join(''));
      ctx.modal(body, { title: 'Echo Bonds', dismissable: true });
    });
    row2.append(bb);
  }
  row2.append(skipBtn);
  top.append(row1, row2);
  const field = h('div', 'efb-field');
  const enemyRow = h('div', 'efb-row efb-row--enemy');
  const mid = h('div', 'efb-mid');
  const playerRow = h('div', 'efb-row efb-row--player');
  field.append(enemyRow, mid, playerRow);
  const panel = h('div', 'efb-panel');
  root.append(top, field, panel);

  const logLines: string[] = [];
  const pushLog = (t: string) => { logLines.push(t); if (logLines.length > 4) logLines.shift(); if (!manualWaiter) renderLog(); };
  function renderLog(): void {
    panel.innerHTML = `<div class="efb-log">${logLines.map((l) => `<div>${esc(l)}</div>`).join('') || '<div>The battle begins...</div>'}</div><div class="efb-hint">${auto ? 'AUTO battle. Tap AUTO to take control.' : 'Waiting for the next turn...'}</div>`;
  }

  function refreshControls(): void {
    speedBtn.textContent = `x${uiSpeed}${ctx.adminState.speedMultiplier > 1 ? `*${ctx.adminState.speedMultiplier}` : ''}`;
    autoBtn.classList.toggle('is-on', auto); autoBtn.classList.toggle('ef-btn--primary', auto); autoBtn.classList.toggle('ef-btn--secondary', !auto);
    skipBtn.classList.toggle('ef-hidden', !canSkip() || finished);
  }
  const spd = () => effectiveSpeed(uiSpeed, ctx.adminState.speedMultiplier);
  const wait = async (ms: number): Promise<void> => { if (skipping || ms <= 0) return; await timers.sleep(ms / spd()); };

  function makeView(u: BattleUnit): UV {
    const def = u.side === 'player' ? content.heroes.find((x) => x.id === u.defId) : enemyDef(u.defId);
    const art = def ? (u.side === 'player' ? heroPortraitSVG(def.art, { size: 120, rarity: (def as { rarity?: 'common' }).rarity }) : enemyPortraitSVG(def.art, { size: 120 })) : '';
    queueArt.set(u.id, def ? (u.side === 'player' ? heroPortraitSVG(def.art, { size: 40 }) : enemyPortraitSVG(def.art, { size: 40 })) : '');
    const el = h('div', `efb-unit efb-unit--${u.side}${u.boss ? ' efb-unit--boss' : ''}`);
    el.dataset.id = u.id;
    el.style.setProperty('--el', ELEMENT_COLORS[u.element]);
    el.innerHTML = `<div class="efb-unit__art">${art}<div class="efb-unit__el">${icon(u.element, 14)}</div></div><div class="efb-unit__name">${esc(u.name)}</div>
      <div class="efb-hp"><i></i><span></span></div><div class="efb-meter"><i></i></div><div class="efb-status"></div><div class="efb-floats"></div>`;
    const v: UV = { id: u.id, side: u.side, name: u.name, maxHp: u.maxHp, hp: u.maxHp, alive: true, el, hpBar: el.querySelector('.efb-hp')!, hpFill: el.querySelector('.efb-hp i')!, hpTxt: el.querySelector('.efb-hp span')!,
      meter: el.querySelector('.efb-meter i')!, st: el.querySelector('.efb-status')!, floats: el.querySelector('.efb-floats')!, statuses: [] };
    el.addEventListener('click', () => onUnitTap(v));
    views.set(u.id, v);
    paintHp(v);
    return v;
  }
  function paintHp(v: UV): void {
    const r = Math.max(0, Math.min(1, v.hp / v.maxHp));
    v.hpFill.style.width = `${r * 100}%`;
    v.hpBar.classList.toggle('is-low', r < 0.3);
    v.hpTxt.textContent = compactNum(v.hp);
  }
  function paintStatuses(v: UV): void { v.st.innerHTML = v.statuses.map((s) => statusIconHTML(s.id, s.turns)).join(''); }
  function setAlive(v: UV, alive: boolean): void { v.alive = alive; v.el.classList.toggle('is-dead', !alive); }

  function syncAll(): void {
    for (const v of views.values()) {
      const u = getUnit(b, v.id);
      if (!u) continue;
      v.hp = u.hp; v.maxHp = u.maxHp; paintHp(v); setAlive(v, u.alive);
      v.statuses = u.statuses.map((s) => ({ id: s.id, turns: s.turns })); paintStatuses(v);
      v.meter.style.width = `${Math.min(100, u.meter)}%`;
    }
    renderQueue();
  }

  function renderQueue(): void {
    queue.innerHTML = '<span class="efb-queue__lbl">TURNS</span>';
    if (b.state !== 'running') return;
    predictQueue(b, 8).forEach((id, i) => {
      const v = views.get(id);
      const q = h('div', `efb-q ${v?.side === 'enemy' ? 'is-enemy' : ''}${i === 0 ? ' is-now' : ''}`, queueArt.get(id) ?? '');
      queue.appendChild(q);
    });
  }

  function float(v: UV | undefined, html: string, cls = ''): void {
    if (!v || skipping) return;
    const f = h('div', `efb-float ${cls}`, html);
    f.style.marginLeft = `${(v.floats.childElementCount % 3 - 1) * 16}px`;
    f.style.top = `${(v.floats.childElementCount % 3) * 10}px`;
    v.floats.appendChild(f);
    timers.timeout(() => f.remove(), 1100);
  }
  function pulse(v: UV | undefined, cls: string, ms = 380): void {
    if (!v || skipping) return;
    v.el.classList.remove(cls); void v.el.offsetWidth; v.el.classList.add(cls);
    timers.timeout(() => v.el.classList.remove(cls), ms);
  }
  function banner(html: string, cls = ''): void {
    if (skipping) return;
    const bn = h('div', `efb-banner ${cls}`, html);
    mid.appendChild(bn); timers.timeout(() => bn.remove(), 1100);
  }
  function waveSplash(text: string, sub: string, boss: boolean): void {
    if (skipping) return;
    const w = h('div', `efb-wave${boss ? ' is-boss' : ''}`, `<small>${esc(sub)}</small>${esc(text)}`);
    root.appendChild(w); timers.timeout(() => w.remove(), 1500);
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
          enemyRow.replaceChildren();
          for (const [id, v] of views) if (v.side === 'enemy') views.delete(id);
          for (const id of e.enemyIds) {
            const u = getUnit(b, id); if (!u) continue;
            const v = makeView(u); v.el.classList.add('is-entering'); enemyRow.appendChild(v.el);
          }
          const boss = e.enemyIds.some((id) => getUnit(b, id)?.boss);
          (title.querySelector('[data-w]') as HTMLElement).innerHTML = `Wave ${e.wave + 1} / ${e.totalWaves} &middot; Turn ${b.turn}`;
          waveSplash(boss ? 'BOSS' : `Wave ${e.wave + 1}`, e.wave === 0 ? st.name : `of ${e.totalWaves}`, boss);
          renderQueue();
          await wait(e.wave === 0 ? 1100 : 900);
          break;
        }
        case 'turn_start': {
          setActive(e.unitId);
          (title.querySelector('[data-w]') as HTMLElement).innerHTML = `Wave ${b.waveIndex + 1} / ${waves.length} &middot; Turn ${e.turn}`;
          await wait(160); break;
        }
        case 'turn_skipped': float(views.get(e.unitId), e.reason === 'stun' ? 'Stunned!' : 'Frozen!', 'is-txt'); pushLog(`${views.get(e.unitId)?.name} cannot act (${e.reason}).`); await wait(450); break;
        case 'skill_used': {
          const u = getUnit(b, e.unitId); const v = views.get(e.unitId);
          const sk = u?.skills[e.skillIndex];
          const ult = e.skillIndex >= 2 && !e.passive;
          banner(`${icon(u?.element ?? 'ember', 14)} ${esc(u?.name ?? '')}: ${esc(sk?.name ?? '')}`, e.passive ? 'is-pas' : ult ? 'is-ult' : '');
          pushLog(`${u?.name ?? '?'} uses ${sk?.name ?? 'a skill'}${e.passive ? ' (passive)' : ''}.`);
          if (v && !e.passive) { const c = v.side === 'player' ? 'lunge-up' : 'lunge-down'; pulse(v, c, 320); }
          await wait(e.passive ? 380 : ult ? 650 : 480); break;
        }
        case 'damage': {
          const v = views.get(e.targetId);
          if (v) { v.hp = e.hpAfter; paintHp(v); }
          if (e.blocked) float(v, 'Immune', 'is-txt');
          else {
            const adv = e.advantage === 'strong' ? '<small style="color:#ffb347">&#9650;</small>' : e.advantage === 'weak' ? '<small style="color:#7fc8ff">&#9660;</small>' : '';
            const col = e.dot ? ` style="color:${STATUS_UI[e.dot].color}"` : '';
            float(v, e.amount > 0 ? `<span${col}>${fmt(e.amount)}</span>${e.crit ? '!' : ''}${adv}` : 'Absorbed', e.crit ? 'is-crit' : e.amount > 0 ? '' : 'is-txt');
            pulse(v, 'is-hit');
            if (e.crit && !skipping) { const fl = h('div', 'efb-flash'); root.appendChild(fl); timers.timeout(() => fl.remove(), 400); }
          }
          await wait(e.crit ? 380 : e.dot ? 300 : 240); break;
        }
        case 'heal': { const v = views.get(e.targetId); if (v) { v.hp = e.hpAfter; paintHp(v); } if (e.amount > 0) float(v, `+${fmt(e.amount)}`, 'is-heal'); pulse(v, 'is-healed', 500); await wait(240); break; }
        case 'status_applied': {
          const v = views.get(e.targetId);
          if (v) { v.statuses = v.statuses.filter((s) => s.id !== e.status); v.statuses.push({ id: e.status, turns: e.turns }); paintStatuses(v); float(v, STATUS_UI[e.status].label, 'is-txt'); }
          await wait(110); break;
        }
        case 'status_resisted': float(views.get(e.targetId), 'Resist', 'is-txt'); await wait(90); break;
        case 'status_expired': case 'status_removed': { const v = views.get(e.targetId); if (v) { v.statuses = v.statuses.filter((s) => s.id !== e.status); paintStatuses(v); } break; }
        case 'meter': { const v = views.get(e.targetId); if (v) v.meter.style.width = `${Math.min(100, e.meterAfter)}%`; break; }
        case 'death': { const v = views.get(e.unitId); if (v) { v.hp = 0; paintHp(v); setAlive(v, false); v.statuses = []; paintStatuses(v); pushLog(`${v.name} falls.`); } await wait(420); break; }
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
    auto = on; lsSet(PREF_AUTO, on ? '1' : '0'); b.auto = on;
    if (!on) usedManual = usedManual || false;
    refreshControls();
    if (on && manualWaiter) manualWaiter('auto'); else if (!manualWaiter) renderLog();
  }

  function doSkip(): void {
    if (!canSkip() || finished) return;
    skipping = true; b.auto = true;
    if (manualWaiter) manualWaiter('auto');
  }

  // ---------- main loop ----------
  async function loop(): Promise<void> {
    try {
      await play(b.events.slice(evPtr)); evPtr = b.events.length; syncAll(); renderLog();
      let guard = 0;
      while (b.state === 'running' && !timers.dead && guard++ < 5000) {
        if (skipping) { b.auto = true; let g = 0; while (b.state === 'running' && g++ < 100000) stepTurn(b); break; }
        if (b.pendingId && !b.auto) {
          const u = getActiveUnit(b);
          if (!u) { b.auto = true; continue; }
          const a = await waitForPlayer(u);
          if (timers.dead) return;
          if (a === 'auto') { if (!b.auto) b.auto = true; continue; }
          usedManual = true;
          let evs: BattleEvent[];
          try { evs = performAction(b, a.index, a.target); } catch (err) { console.error(err); b.auto = true; continue; }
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
    if (r.victory) await playVictory(stars); else showDefeat(r.reason);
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
    const before = ctx.getSave();
    const first = !(st.id in before.progress.clearedStages);
    const claim: BattleClaim = { stageId: st.id, seed, squad: members.map((m) => m.inst.uid), auto: !usedManual, won: true, turns: b.turn, stars };
    let items: RewardItem[] = (first ? st.firstClear : st.repeat).items;
    let levelUps: { uid: string; to: number }[] = [];
    let after: PlayerSave = before;
    try {
      const t = ctx.economy.completeStage(before, st, claim);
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
    const finalFirst = !elite && first && chapter && st.index === Math.max(...chapter.stages.map((s) => s.index));
    const back = () => nav('campaign', { chapter: String(st.chapter) });
    const goBack = async () => {
      if (finalFirst && chapterOutros[st.chapter]) { await showDialogue(chapterOutros[st.chapter], { title: `${chapter?.name ?? ''} complete` }).done; nav('campaign'); }
      else back();
    };
    const nextSt = !elite && chapter ? chapter.stages.find((s) => s.index === st.index + 1) : undefined;
    acts.append(btn('Map', 'ef-btn--secondary', () => void goBack()), btn('Replay', 'ef-btn--secondary', () => launch(st)));
    if (nextSt && stageOpen(after, nextSt, content.chapters)) acts.append(btn('Next', 'ef-btn--primary', () => launch(nextSt)));
    body.append(acts);
    resModal = ctx.modal(body, { title: 'Victory!', dismissable: false });
  }
  const r0 = () => getResult(b);

  function showDefeat(reason?: 'wipe' | 'stalemate'): void {
    const power = squadPower(ctx.getSave(), content);
    const tone = powerTone(power, st.recommendedPower);
    const body = h('div', 'efb-res');
    body.innerHTML = `<div class="ef-body">${reason === 'stalemate' ? 'The fight dragged on too long and the Dusk swallowed the field.' : 'Your squad has fallen. The lantern flickers, but does not go out.'}</div>
      <div class="ef-panel ef-panel--inset"><div class="ef-caption">YOUR SQUAD POWER</div><b class="ef-num efc-pw--${tone}" style="font-size:20px;color:${tone === 'ok' ? 'var(--ef-ok)' : tone === 'warn' ? 'var(--ef-warn)' : '#ff7a6a'}">${fmt(power)}</b> <span class="ef-dim ef-small">/ recommended ${fmt(st.recommendedPower)}</span></div>
      <div class="ef-small ef-dim">Tip: level up heroes, equip gear, or build Echo Bonds, then try again.</div>`;
    const acts = h('div', 'ef-modal__actions');
    acts.append(btn('Back', 'ef-btn--secondary', () => nav('campaign', { chapter: String(st.chapter) })), btn('Retry', 'ef-btn--primary', () => launch(st)));
    body.append(acts);
    resModal = ctx.modal(body, { title: 'Defeat', dismissable: false });
    void wins;
  }

  function confirmRetreat(): void {
    if (finished) return;
    const body = h('div', 'ef-col ef-gap-3', `<p class="ef-body">Leave the battle? The energy spent is not refunded.</p>`);
    const acts = h('div', 'ef-modal__actions');
    let m: { close(): void } | null = null;
    acts.append(btn('Keep fighting', 'ef-btn--secondary', () => m?.close()), btn('Retreat', 'ef-btn--danger', () => { m?.close(); nav('campaign', { chapter: String(st.chapter) }); }));
    body.append(acts);
    m = ctx.modal(body, { title: 'Retreat?', dismissable: true });
  }

  for (const p of b.players) { const v = makeView(p); playerRow.appendChild(v.el); }
  refreshControls();
  renderLog();
  void loop();
  return { el: root, destroy: () => { timers.clear(); manualWaiter = null; resModal?.close(); } };
};
