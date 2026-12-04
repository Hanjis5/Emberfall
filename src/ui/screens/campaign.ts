// Campaign: Dusk Map -> chapter detail (10 stages + elite) -> stage sheet -> story -> battle.
import type { Chapter, EnemyDef, PlayerSave, Stage } from '../../core/types';
import { thumbUrl } from '../../art/sprites';
const thumbImg = (side: 'player' | 'enemy', id: string): string => `<img src="${thumbUrl(side, id)}" alt="" draggable="false" decoding="async">`;
import { icon } from '../../art/icons';
import { accountLevel, energyCap, regenEnergy, stageXp } from '../../engine/rewards';
import { DIFFICULTY_LABEL, parseStageId, variantStage, type Difficulty } from '../../engine/modes';
import { inTutorial } from '../../engine/ftue';
import { openEnergyRefill } from './shared/energyRefill';
import { chapterIntros, chapterOutros } from '../../data/story/dialogue';
import type { AppContext, Screen, ScreenFactory } from '../context';
import {
  bondLabel, buildSquad, enemyGetter, chapterProgress, chaptersLit, eliteStage, isEliteStage, powerTone, squadPower, stageCleared, stageOpen,
  bossStageOf, chapterUnlocked, mergeItems,
} from './shared/game';
import { showDialogue } from './shared/dialogue';
import { bindContent, chipsHTML, tilesHTML } from './shared/rewardView';
import { btn, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efc-map { background: #0b1020 center / cover no-repeat; aspect-ratio: auto; height: 100%; }
.efc-head { padding: 8px 14px 26px; }
.efc-pin { transform: translate(-50%, -50%); }
.efc-pin::before { content: ''; position: absolute; left: 50%; top: -9px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: var(--ef-ember); box-shadow: 0 0 0 3px rgba(0,0,0,.6), 0 0 14px 4px rgba(255,138,61,.7); }
.efc-pin.is-locked::before { background: #667; box-shadow: 0 0 0 3px rgba(0,0,0,.6); }
.efc-pin.is-cleared::before { background: var(--ef-gold-hi); }
.efc-pin { margin-top: 18px; }
.efc-chapter { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 12px; padding: 8px 12px 8px 12px; overflow: hidden; }
.efc-side { display: flex; flex-direction: column; gap: 8px; overflow-y: auto; min-height: 0; }
.efc-main { overflow-y: auto; min-height: 0; padding-right: 4px; }
.efc-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.efc-top { margin-bottom: 0; }
.efc-hero { margin-bottom: 0; }
.efc-sec { margin: 8px 0 6px; }
.efc-sheet { max-height: 88dvh; overflow-y: auto; }

.efc { padding: 0 !important; }
.efc .ef-row__sub .ef-icon, .efc .ef-pill .ef-icon, .efc-note .ef-icon { display: inline-block; vertical-align: -2px; }
.efc-map { position: relative; width: 100%; aspect-ratio: 390 / 640; overflow: hidden; }
.efc-map > svg { position: absolute; inset: 0; }
.efc-map .ef-map-node { transition: transform var(--ef-t) var(--ef-ease-bounce); }
.efc-map .ef-map-node:active { transform: scale(.94); }
.efc-head { position: absolute; z-index: 3; top: 0; left: 0; right: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 26px; background: linear-gradient(180deg, rgba(5,8,16,.92), rgba(5,8,16,0)); pointer-events: none; }
.efc-head h1 { margin: 0; font-family: var(--ef-font-display); font-size: 24px; color: var(--ef-gold-hi); text-shadow: 0 2px 0 #000, 0 0 18px rgba(255,138,61,.55); }
.efc-power { pointer-events: auto; display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: rgba(0,0,0,.6); border: 1px solid var(--ef-line); font-size: 12px; font-weight: 800; color: var(--ef-gold-hi); }
.efc-power small { color: var(--ef-text-dim); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; font-size: 9.5px; }
.efc-pin { position: absolute; z-index: 2; transform: translate(-50%, 28px); display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 3px 10px; max-width: 150px; border-radius: 10px; border: 1px solid var(--ef-line); background: rgba(5,8,16,.78); color: var(--ef-text); cursor: pointer; text-align: center; backdrop-filter: blur(3px); }
.efc-pin b { font-family: var(--ef-font-display); font-size: 12px; line-height: 1.15; }
.efc-pin small { font-size: 10px; color: var(--ef-text-dim); font-weight: 700; }
.efc-pin.is-current { border-color: var(--ef-ember); box-shadow: 0 0 14px rgba(255,138,61,.55); } .efc-pin.is-current b { color: var(--ef-ember-hot); }
.efc-pin.is-cleared b { color: var(--ef-gold-hi); }
.efc-pin.is-locked { opacity: .65; border-color: rgba(255,255,255,.12); }
.efc-legend { padding: 10px 12px 16px; display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }

.efc-chapter { padding: 12px 12px 24px; }
.efc-top { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.efc-top .ef-btn { flex: none; }
.efc-hero { position: relative; overflow: hidden; margin-bottom: 12px; }
.efc-hero p { margin: 4px 0 8px; font-size: 13px; line-height: 1.4; color: var(--ef-text-dim); }
.efc-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 8px; }
.efc-row { cursor: pointer; }
.efc-row .ef-row__icon { position: relative; width: 46px; height: 46px; font-family: var(--ef-font-display); font-weight: 800; font-size: 20px; color: var(--ef-gold-hi); background: radial-gradient(circle at 50% 30%, #2a3a5c, #0b1020); border-color: var(--ef-line); }
.efc-row.is-done .ef-row__icon { color: #3a1d05; background: linear-gradient(180deg, #fff1b8, #f2b13a 60%, #a85a12); }
.efc-row--boss { border-color: rgba(226,72,59,.8); background: linear-gradient(180deg, rgba(90,24,28,.7), rgba(24,10,18,.85)); box-shadow: 0 0 16px rgba(226,72,59,.3), inset 0 0 0 1px rgba(0,0,0,.4); }
.efc-row--boss .ef-row__icon { border-color: var(--ef-danger); box-shadow: 0 0 12px rgba(226,72,59,.55); color: #ffb3a8; }
.efc-row--elite { border-color: rgba(165,107,255,.8); background: linear-gradient(180deg, rgba(50,24,90,.65), rgba(14,8,30,.85)); box-shadow: 0 0 16px rgba(165,107,255,.3); }
.efc-row--elite .ef-row__icon { padding: 0; overflow: hidden; border-color: #a56bff; }
.efc-row--elite .ef-row__icon svg { width: 100%; height: 100%; }
.efc-pw--ok { color: var(--ef-ok); } .efc-pw--warn { color: var(--ef-warn); } .efc-pw--bad { color: #ff7a6a; }
.efc-stars { display: inline-flex; gap: 1px; } .efc-stars .ef-star { width: 16px; height: 16px; display: inline-grid; }
.efc-sec { display: flex; align-items: center; gap: 8px; margin: 16px 0 8px; }
.efc-sheet { text-align: left; display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 8px 16px; align-items: start; }
.efc-sheet--flow { display: flex; flex-direction: column; }
.efc-actions .ef-btn:not(.efc-fight) { padding-block: 6px; font-size: 12px; white-space: nowrap; }


.efc-col--r { gap: 6px; }
.efc-fight { white-space: nowrap; padding-block: 10px; font-size: 14px; }
.efc-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.efc-sheet__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.efc-story { font-style: italic; font-size: 13px; color: #e8dcc0; line-height: 1.45; padding: 8px 10px; border-left: 3px solid var(--ef-ember); background: rgba(0,0,0,.3); border-radius: 0 8px 8px 0; }
.efc-waves { display: flex; flex-direction: row; flex-wrap: wrap; gap: 10px 18px; }
.efc-wave { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.efc-wave > span.ef-caption { width: auto; }
.efc-wave .ef-thumb, .efc-wave > * :not(span) { max-height: 46px; }
.efc-wave > span.ef-caption { width: 52px; flex: none; }
.efc-en { position: relative; width: 44px; height: 50px; border-radius: 10px; overflow: hidden; background: #0b0710; border: 1.5px solid var(--ef-line-soft); flex: none; }
.efc-en img, .efc-sq img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 0; display: block; } .efc-en--boss { border-color: var(--ef-danger); box-shadow: 0 0 10px rgba(226,72,59,.6); }
.efc-cmp { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.efc-cmp > div { padding: 6px 10px; display: flex; flex-direction: column; gap: 0; line-height: 1.15; border-radius: 10px; background: rgba(0,0,0,.4); border: 1px solid var(--ef-line-soft); }
.efc-cmp b { display: block; font-size: 17px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.efc-bonds { display: flex; flex-wrap: wrap; gap: 4px; }
.efc-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.efc-actions .ef-btn--primary { grid-column: 1 / -1; }
.efc-diff { flex: none; } .efc-diffnote { line-height: 1.3; }
.efc-note { font-size: 12px; color: var(--ef-text-dim); text-align: center; }
.efc-squad { display: flex; gap: 6px; align-items: center; }
.efc-sq { position: relative; width: 38px; height: 44px; border-radius: 8px; overflow: hidden; border: 1.5px solid var(--ef-line); background: #0b0710; }
.efc-row .ef-row__icon { overflow: hidden; } .efc-row .ef-row__icon img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 0; }
`;

// Pin positions (fractions of the painted map) for chapters 1-6.
const mapNodes = [
  { chapter: 1, xPct: 0.24, yPct: 0.62 }, { chapter: 2, xPct: 0.27, yPct: 0.2 }, { chapter: 3, xPct: 0.52, yPct: 0.72 },
  { chapter: 4, xPct: 0.6, yPct: 0.22 }, { chapter: 5, xPct: 0.76, yPct: 0.26 }, { chapter: 6, xPct: 0.9, yPct: 0.4 },
];

const seenKey = (acct: string, ch: number) => `emberfall:b:intro:${acct}:${ch}`;
const wasSeen = (acct: string, ch: number): boolean => { try { return localStorage.getItem(seenKey(acct, ch)) === '1'; } catch { return false; } };
const markSeen = (acct: string, ch: number): void => { try { localStorage.setItem(seenKey(acct, ch), '1'); } catch { /* ignore */ } };

const starsHTML = (n: number): string => `<span class="efc-stars">${[1, 2, 3].map((i) => `<span class="ef-star${i <= n ? ' is-on' : ''}">${icon('star', 16)}</span>`).join('')}</span>`;

export const campaignScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('efc-css', CSS);
  const timers = new Timers();
  const content = ctx.content;
  const chapters = content.chapters;
  const getEnemy = enemyGetter(content);
  bindContent(content);
  const root = h('div', 'ef-screen ef-screen--bleed efc');
  let view: { kind: 'map' } | { kind: 'chapter'; ch: number } = { kind: 'map' };
  let diff: Difficulty = (['hard', 'nightmare'] as const).find((d) => d === ctx.params.diff) ?? 'normal';
  let sheet: { close(): void } | null = null;
  let dlg: ReturnType<typeof showDialogue> | null = null;

  const save = (): PlayerSave => ctx.getSave();
  const energyNow = () => regenEnergy(save().energy, ctx.now(), energyCap(save())).value;
  const closeSheet = () => { sheet?.close(); sheet = null; };

  // ---------- map ----------
  function renderMap(): void {
    closeSheet();
    root.className = 'ef-screen ef-screen--bleed efc';
    root.replaceChildren();
    const s = save();
    const lit = chaptersLit(s, chapters);
    const power = squadPower(s, content);
    const map = h('div', 'efc-map');
    map.style.backgroundImage = `url(${import.meta.env.BASE_URL}art/bg/map.jpg)`;
    const head = h('div', 'efc-head', `<h1>Dusk Map</h1><span class="efc-power"><small>Squad</small>${icon('striker', 16)}${fmt(power)}</span>`);
    map.appendChild(head);
    for (const n of mapNodes) {
      const c = chapters.find((x) => x.id === n.chapter);
      if (!c) continue;
      const unlocked = chapterUnlocked(s, c.id);
      const p = chapterProgress(s, c);
      const state = p.cleared === p.total || c.id <= lit ? 'is-cleared' : unlocked ? 'is-current' : 'is-locked';
      const pin = h('button', `efc-pin ${state}`, `<b>${esc(c.name)}</b><small>${unlocked ? `${p.cleared}/${p.total} stages` : 'Locked'}</small>`);
      pin.type = 'button';
      pin.style.left = `${n.xPct * 100}%`; pin.style.top = `${n.yPct * 100}%`;
      pin.addEventListener('click', () => openChapter(c.id));
      map.appendChild(pin);
    }
    map.addEventListener('click', (e) => {
      const g = (e.target as Element).closest('.ef-map-node') as SVGElement | null;
      if (g) openChapter(Number(g.getAttribute('data-chapter')));
    });
    root.appendChild(map);
    // scroll so the current chapter is centred
  }

  async function openChapter(chId: number, openStageId?: string): Promise<void> {
    const c = chapters.find((x) => x.id === chId);
    if (!c) return;
    if (!chapterUnlocked(save(), chId)) {
      ctx.toast(`Chapter ${chId} is locked. Clear the boss of Chapter ${chId - 1} first.`, 'bad');
      return;
    }
    view = { kind: 'chapter', ch: chId };
    renderChapter(c);
    if (!wasSeen(save().accountId, chId) && chapterIntros[chId]) {
      markSeen(save().accountId, chId);
      dlg = showDialogue(chapterIntros[chId], { title: `Chapter ${chId}: ${c.name}` });
      await dlg.done; dlg = null;
    }
    if (openStageId) {
      const st = openStageId.startsWith('elite_') ? eliteStage(chId, content) : c.stages.find((x) => x.id === parseStageId(openStageId).baseId);
      if (st) openStageSheet(diff === 'normal' || openStageId.startsWith('elite_') ? st : variantStage(st, diff), c);
    }
  }

  // ---------- chapter ----------
  function renderChapter(c: Chapter): void {
    closeSheet();
    root.className = 'ef-screen efc efc-chapter';
    root.replaceChildren();
    root.scrollTop = 0;
    const s = save();
    const p = chapterProgress(s, c);
    const power = squadPower(s, content);
    const top = h('div', 'efc-top');
    top.appendChild(btn(icon('chevron', 18).replace('<svg', '<svg style="transform:rotate(180deg)"') + ' Map', 'ef-btn--sm ef-btn--ghost', () => { view = { kind: 'map' }; renderMap(); }));
    top.appendChild(h('div', 'ef-grow ef-caption', `CHAPTER ${c.id} OF ${chapters.length}`));
    const energy = ctx.adminState.infiniteEnergy ? '∞' : String(energyNow());
    top.appendChild(h('span', 'efc-power', `${icon('energy', 16)}${energy}`));
    const side = h('div', 'efc-side'), main = h('div', 'efc-main');
    root.append(side, main);
    side.appendChild(top);

    const hero = h('div', 'ef-panel ef-panel--glow efc-hero');
    hero.innerHTML = `<h2 class="ef-h1">${esc(c.name)}</h2><p>${esc(c.blurb)}</p>
      <div class="ef-progress ef-progress--xp"><div class="ef-progress__fill" style="width:${(p.stars / p.maxStars) * 100}%"></div><div class="ef-progress__label">${p.stars} / ${p.maxStars} stars</div></div>
      <div class="efc-meta"><span class="ef-pill">${p.cleared}/${p.total} cleared</span><span class="ef-pill">Your power ${fmt(power)}</span></div>`;
    const outro = chapterOutros[c.id];
    if (outro && stageCleared(s, bossStageOf(c).id) > 0) {
      const b = btn('Replay story', 'ef-btn--sm ef-btn--ghost', () => { dlg = showDialogue([...(chapterIntros[c.id] ?? []), ...outro], { title: c.name }); });
      b.style.marginTop = '8px';
      hero.appendChild(b);
    }
    side.appendChild(hero);

    if (inTutorial(s)) diff = 'normal';
    else {
      const seg = h('div', 'ef-tabs efc-diff');
      for (const d of ['normal', 'hard', 'nightmare'] as const) {
        const b = h('button', `ef-tabs__item${diff === d ? ' is-active' : ''}`, DIFFICULTY_LABEL[d]);
        b.type = 'button'; b.dataset.diff = d;
        b.addEventListener('click', () => { diff = d; renderChapter(c); });
        seg.appendChild(b);
      }
      side.appendChild(seg);
      if (diff !== 'normal') side.appendChild(h('div', 'ef-caption efc-diffnote', diff === 'hard' ? 'Tougher foes, better drops: gear, shards and gear dust. Clear a normal stage to unlock its Hard version.' : 'The hardest foes and the best drops. Clear a stage on Hard to unlock its Nightmare version.'));
    }

    const list = h('ul', 'ef-list efc-list');
    for (const st of [...c.stages].sort((a, b) => a.index - b.index)) list.appendChild(stageRow(diff === 'normal' ? st : variantStage(st, diff), c, power));
    main.appendChild(list);

    if (diff === 'normal') {
      main.appendChild(h('div', 'efc-sec', `<h3 class="ef-h3">Elite Challenge</h3><span class="ef-badge ef-badge--warn">Optional</span>`));
      const el = eliteStage(c.id, content);
      if (el) { const l2 = h('ul', 'ef-list efc-list'); l2.appendChild(stageRow(el, c, power)); main.appendChild(l2); }
    }
  }

  function stageRow(st: Stage, c: Chapter, power: number): HTMLElement {
    const s = save();
    const open = stageOpen(s, st, chapters);
    const stars = stageCleared(s, st.id);
    const elite = isEliteStage(st);
    const boss = !elite && st.index === 10;
    const tone = powerTone(power, st.recommendedPower);
    const li = h('li', `ef-row efc-row${boss ? ' efc-row--boss' : ''}${elite ? ' efc-row--elite' : ''}${stars ? ' is-done' : ''}${open ? '' : ' is-locked'}`);
    li.dataset.stage = st.id;
    const eid = st.waves[st.waves.length - 1]?.[0];
    const en = eid ? getEnemy(eid) : undefined;
    const iconHTML = elite && en ? thumbImg('enemy', en.id) : open ? (boss ? icon('ember', 26) : String(st.index)) : icon('lock', 22);
    const sub = elite && !open
      ? 'Defeat the chapter boss to unlock'
      : `${icon('energy', 12)} ${ctx.adminState.infiniteEnergy ? '∞' : st.energy} &nbsp;<span class="efc-pw--${tone}">Rec. ${fmt(st.recommendedPower)}</span>`;
    li.innerHTML = `<div class="ef-row__icon">${iconHTML}</div>
      <div class="ef-row__body"><div class="ef-row__title">${boss ? '<span class="ef-badge ef-badge--count" style="margin-right:6px">BOSS</span>' : ''}${esc(st.name)}</div><div class="ef-row__sub">${sub}</div></div>
      <div class="ef-row__end">${open ? starsHTML(stars) : ''}</div>`;
    li.addEventListener('click', () => {
      if (!open) { ctx.toast(elite ? 'Defeat the chapter boss to unlock this elite.' : diff !== 'normal' ? `Clear this stage on ${diff === 'hard' ? 'Normal' : 'Hard'} first.` : 'Clear the previous stage first.', 'bad'); return; }
      openStageSheet(st, c);
    });
    return li;
  }

  // ---------- stage sheet ----------
  function enemyThumb(e: EnemyDef): string {
    return `<div class="efc-en${e.boss ? ' efc-en--boss' : ''}" title="${esc(e.name)}">${thumbImg('enemy', e.id)}</div>`;
  }

  function openStageSheet(st: Stage, c: Chapter): void {
    closeSheet();
    const s = save();
    const elite = isEliteStage(st);
    const stars = stageCleared(s, st.id);
    const { members, bonds } = buildSquad(s, content);
    const power = squadPower(s, content);
    const tone = powerTone(power, st.recommendedPower);
    const infinite = ctx.adminState.infiniteEnergy;
    const body = h('div', 'efc-sheet');
    const waves = st.waves.map((w, i) => `<div class="efc-wave"><span class="ef-caption">WAVE ${i + 1}</span>${w.map((id) => getEnemy(id)).filter((e): e is EnemyDef => !!e).map(enemyThumb).join('')}</div>`).join('');
    const reward = stars ? st.repeat : st.firstClear;
    const squadHTML = members.length
      ? `<div class="efc-squad">${members.map((m) => `<div class="efc-sq" title="${esc(m.def.name)}">${thumbImg('player', m.def.id)}</div>`).join('')}</div>`
      : `<span class="ef-small" style="color:var(--ef-warn)">No squad set. Build one in Heroes.</span>`;
    body.innerHTML = `<div class="efc-col efc-col--l">
      <div class="efc-sheet__head"><div>${starsHTML(stars)}</div><span class="ef-pill">${icon('energy', 14)} ${infinite ? '∞' : st.energy} energy</span></div>
      ${st.story?.[0] ? `<div class="efc-story">${esc(st.story[0])}</div>` : ''}
      <div><div class="ef-label" style="margin-bottom:6px">Enemies</div><div class="efc-waves">${waves}</div></div></div><div class="efc-col efc-col--r">
      <div class="efc-cmp"><div><span class="ef-caption">RECOMMENDED</span><b>${fmt(st.recommendedPower)}</b></div><div><span class="ef-caption">YOUR SQUAD</span><b class="efc-pw--${tone}">${fmt(power)}</b></div></div>
      <div class="ef-flex ef-gap-3" style="align-items:center;justify-content:space-between">${squadHTML}</div>
      ${bonds.length ? `<div class="efc-bonds">${bonds.map((b) => `<span class="ef-badge ef-badge--ok" title="${esc(b.blurb)}">Echo Bond: ${esc(b.name)} ${bondLabel(b)}</span>`).join('')}</div>` : ''}
      <div><div class="ef-label" style="margin-bottom:6px">${stars ? 'Repeat rewards' : 'First-clear rewards'}${stars ? '' : ' <span class="ef-badge ef-badge--new">NEW</span>'}</div>${chipsHTML(reward.items)}<div class="ef-caption" style="margin-top:4px">+${fmt(stageXp(st))} XP to every squad hero</div></div></div>`;
    const acts = h('div', 'efc-actions');
    const canPay = (n: number) => infinite || energyNow() >= st.energy * n;
    const fight = btn(`Fight${infinite ? '' : ` (${st.energy} energy)`}`, 'ef-btn--primary ef-btn--block efc-fight', () => void startFight(st, c));
    if (!members.length) fight.setAttribute('disabled', '');
    acts.appendChild(fight);
    const sweeps: [number, string][] = [[1, 'Sweep x1'], [5, 'Sweep x5']];
    for (const [n, label] of sweeps) {
      const b = btn(label, 'ef-btn--secondary', () => (canPay(n) ? doSweep(st, c, n) : openEnergyRefill(ctx, { reason: 'Not enough energy to sweep.', onDone: () => { closeSheet(); renderChapter(c); } })));
      if (stars < 3) b.setAttribute('disabled', '');
      acts.appendChild(b);
    }
    const right = body.querySelector('.efc-col--r') as HTMLElement;
    right.appendChild(acts);
    if (stars < 3) right.appendChild(h('div', 'efc-note', 'Earn 3 stars (no hero falls) to unlock instant sweeping.'));
    else if (!canPay(1)) right.appendChild(h('div', 'efc-note', 'Not enough energy. Tap Sweep to refill.'));
    sheet = ctx.modal(body, { title: elite || st.id.includes(':') ? st.name : `${c.id}-${st.index} ${st.name}`, dismissable: true });
  }

  async function startFight(st: Stage, c: Chapter): Promise<void> {
    const s = save();
    if (!buildSquad(s, content).members.length) { ctx.toast('Your squad is empty. Pick heroes first.', 'bad'); return; }
    if (!ctx.adminState.infiniteEnergy && energyNow() < st.energy) { openEnergyRefill(ctx, { reason: `This stage needs ${st.energy} energy.` }); return; }
    closeSheet();
    if (st.story?.length && !stageCleared(s, st.id)) {
      dlg = showDialogue(st.story.length > 1 ? st.story.slice(1) : st.story, { title: st.name });
      await dlg.done; dlg = null;
      if (timers.dead) return;
    }
    let ok = true;
    if (!ctx.adminState.infiniteEnergy) {
      try {
        const before = accountLevel(save()).level;
        const t = ctx.economy.startStage(save(), st); ctx.update(() => t.save);
        const after = accountLevel(t.save).level;
        if (after > before) ctx.toast(`Account level ${after}! Energy cap up, +${20 * (after - before)} energy`, 'good');
      } catch { ok = false; }
    }
    if (!ok) { ctx.toast('Not enough energy.', 'bad'); renderChapter(c); return; }
    ctx.navigate('battle', { stageId: st.id, paid: '1', chapter: String(c.id), diff });
  }

  function doSweep(st: Stage, c: Chapter, n: number): void {
    let items: import('../../core/types').RewardItem[] = [];
    try {
      const before = save();
      const t = ctx.economy.sweepStage(before, st, n);
      ctx.update(() => t.save);
      const r = t.txn.result as { items?: import('../../core/types').RewardItem[]; grants?: { item: import('../../core/types').RewardItem }[] } | undefined;
      items = mergeItems(r?.items ?? r?.grants?.map((g) => g.item) ?? st.repeat.items.map((i) => ('amount' in i ? { ...i, amount: i.amount * n } : i)));
    } catch (e) {
      ctx.toast(e instanceof Error ? e.message : 'Sweep unavailable.', 'bad');
      return;
    }
    renderChapter(c); // repaints (and closes any open sheet) before the result modal is opened, otherwise it would be closed at once
    const body = h('div', 'efc-sheet efc-sheet--flow');
    body.innerHTML = `<div class="ef-caption" style="text-align:center">${n} ${n === 1 ? 'run' : 'runs'} swept, +${fmt(stageXp(st) * n)} XP per hero</div>${tilesHTML(items)}`;
    body.appendChild(btn('Collect', 'ef-btn--primary ef-btn--block', () => { m.close(); renderChapter(c); }));
    const m = ctx.modal(body, { title: 'Sweep Complete', dismissable: true });
    sheet = m;
  }

  // ---------- boot ----------
  const pc = Number(ctx.params.chapter ?? 0);
  if (ctx.params.stage || ctx.params.stageId) {
    const sid = ctx.params.stage ?? ctx.params.stageId!;
    const m = /^c(\d+)s/.exec(sid) ?? /^elite_(\d+)/.exec(sid);
    if (m) void openChapter(Number(m[1]), sid); else renderMap();
  } else if (pc >= 1 && pc <= chapters.length && chapterUnlocked(save(), pc)) { view = { kind: 'chapter', ch: pc }; renderChapter(chapters[pc - 1]); }
  else renderMap();
  void view;

  return { el: root, destroy: () => { timers.clear(); sheet?.close(); dlg?.close(); } };
};
