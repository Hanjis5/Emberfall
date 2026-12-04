// Trials: gear dungeons (five sets, five tiers) and the daily boss. Both open after Chapter 2.
import type { EnemyDef, PlayerSave, RewardItem, Stage } from '../../core/types';
import { thumbUrl } from '../../art/sprites';
import { icon } from '../../art/icons';
import { accountLevel, dailyReset, getCounter, ITEM, stageXp } from '../../engine/rewards';
import { SET_BONUS } from '../../engine/stats';
import {
  BOSS_ROTATION, BOSS_TIERS, bossStageId, BOSS_TRIAL, BOSS_PAID_KEY, bossAttemptCost, bossAttemptsLeft, bossOfDay, DUNGEON_TIERS, dungeonStage, dungeonUnlocked, GEAR_DUNGEONS, trialsUnlocked,
} from '../../engine/modes';
import type { AppContext, Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { paintBossBoard } from './bossBoard';
import { buildSquad, enemyGetter, mergeItems, powerTone, squadPower, stageCleared } from './shared/game';
import { openEnergyRefill } from './shared/energyRefill';
import { bindContent, chipsHTML, tilesHTML } from './shared/rewardView';
import { sfx } from '../audio';
import { btn, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.eftr { padding: 8px 12px 14px; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; }
.eftr-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.eftr-top h1 { margin: 0; font-size: 20px; flex: 1; min-width: 80px; }
.eftr-chip { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 999px; background: rgba(0,0,0,.55); border: 1px solid var(--ef-line); font-size: 12px; font-weight: 800; color: var(--ef-gold-hi); }
.eftr-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 8px; }
.eftr-card { display: flex; flex-direction: column; gap: 6px; }
.eftr-card h3 { margin: 0; font-size: 15px; text-align: left; }
.eftr-card p { margin: 0; font-size: 12px; color: var(--ef-text-dim); line-height: 1.3; }
.eftr-bonus { font-size: 11px; color: var(--ef-gold-hi); font-weight: 700; }
.eftr-tiers { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; }
.eftr-tier { min-height: 40px; border-radius: 10px; border: 1.5px solid var(--ef-line); background: rgba(8,14,28,.8); color: var(--ef-text); font-weight: 800; font-size: 13px; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.1; cursor: pointer; }
.eftr-tier small { font-size: 9.5px; color: var(--ef-text-dim); font-weight: 700; }
.eftr-tier.is-done { border-color: var(--ef-gold-hi); color: var(--ef-gold-hi); }
.eftr-tier.is-locked { opacity: .5; }
.eftr-ladder { display: flex; flex-direction: column; gap: 4px; }
.eftr-rung { display: grid; grid-template-columns: 74px 70px minmax(0, 1fr) 22px; gap: 6px; align-items: center; padding: 4px 8px; border-radius: 10px; background: rgba(0,0,0,.35); border: 1px solid var(--ef-line-soft); font-size: 12px; }
.eftr-rung.is-paid { border-color: var(--ef-ok); background: rgba(40,110,60,.25); }
.eftr-rung b { color: var(--ef-gold-hi); } .eftr-rung .ef-num { font-variant-numeric: tabular-nums; color: var(--ef-text-dim); }
.eftr-locked { text-align: center; padding: 24px 12px; }
.eftr-sheet { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 8px 16px; text-align: left; align-items: start; max-height: 88dvh; overflow-y: auto; }
.eftr-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.eftr-en { width: 44px; height: 50px; border-radius: 10px; overflow: hidden; background: #0b0710; border: 1.5px solid var(--ef-line-soft); }
.eftr-boss { display: flex; flex-direction: column; gap: 8px; }
.eftr-bosscard { display: grid; grid-template-columns: 56px minmax(0, 1fr) minmax(170px, 230px); align-items: center; gap: 10px; padding: 8px 12px; }
.eftr-bossimg { width: 56px; height: 64px; border-radius: 10px; overflow: hidden; border: 2px solid var(--ef-danger); background: #0b0710; box-shadow: 0 0 14px rgba(226,72,59,.4); }
.eftr-bossimg img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 0; }
.eftr-bossinfo { display: flex; flex-direction: column; gap: 2px; min-width: 0; text-align: left; }
.eftr-bossinfo .ef-h3 { margin: 0; }
.eftr-en--boss { border-color: var(--ef-danger); }
.eftr-en img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 0; display: block; }
.eftr-waves { display: flex; flex-wrap: wrap; gap: 8px 14px; } .eftr-wave { display: flex; align-items: center; gap: 4px; }
.eftr-cmp { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.eftr-cmp > div { padding: 6px 10px; border-radius: 10px; background: rgba(0,0,0,.4); border: 1px solid var(--ef-line-soft); display: flex; flex-direction: column; line-height: 1.15; }
.eftr-cmp b { font-size: 17px; font-variant-numeric: tabular-nums; }
.eftr-pw--ok { color: var(--ef-ok); } .eftr-pw--warn { color: var(--ef-warn); } .eftr-pw--bad { color: #ff7a6a; }
.eftr-acts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .eftr-acts .ef-btn--primary { grid-column: 1 / -1; }
.eftr-dmg { font-size: 30px; font-weight: 800; color: var(--ef-gold-hi); font-variant-numeric: tabular-nums; text-align: center; }
@media (max-width: 700px) { .eftr-sheet { grid-template-columns: 1fr; } .eftr-bosscard { grid-template-columns: 56px minmax(0, 1fr); } .eftr-go { grid-column: 1 / -1; } }
`;

const thumb = (side: 'player' | 'enemy', id: string) => `<img src="${thumbUrl(side, id)}" alt="" draggable="false" decoding="async">`;
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];
const setName = (set: string) => set.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const bonusText = (set: string): string => {
  const b = SET_BONUS[set]; if (!b) return '';
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return `${setName(set)}: 2 pieces +${pct(b.two)} ${b.label}, 4 pieces +${pct(b.two + b.four)} ${b.label}`;
};

export const trialsScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('eftr-css', CSS);
  bindContent(ctx.content);
  const timers = new Timers();
  const root = h('div', 'ef-screen eftr');
  const content = ctx.content;
  const getEnemy = enemyGetter(content);
  const save = (): PlayerSave => ctx.getSave();
  const hasBoard = !!(ctx as ShellContext).services.cloud;
  let tab: 'dungeons' | 'boss' | 'leaderboard' = ctx.params.tab === 'boss' ? 'boss' : ctx.params.tab === 'leaderboard' && hasBoard ? 'leaderboard' : 'dungeons';
  let sheet: { close(): void } | null = null;
  const closeSheet = () => { sheet?.close(); sheet = null; };
  const energyNow = () => save().energy.value;

  function paint(): void {
    closeSheet();
    root.replaceChildren();
    const s = save();
    const top = h('div', 'eftr-top');
    top.innerHTML = `<h1 class="ef-h1">Trials</h1><span class="eftr-chip" title="Gear Dust enhances gear in the hero screen">${icon('weapon', 14)} Gear Dust ${fmt(getCounter(s, ITEM.dust))}</span><span class="eftr-chip">${icon('energy', 14)} ${energyNow()}</span>`;
    root.appendChild(top);
    if (!trialsUnlocked(s)) {
      const p = h('div', 'ef-panel eftr-locked', `<h2 class="ef-h2">Trials are locked</h2><p class="ef-body">Defeat the boss of Chapter 2 to open the gear dungeons and the daily boss.</p>`);
      p.appendChild(btn('To the Map', 'ef-btn--primary', () => ctx.navigate('campaign')));
      root.appendChild(p);
      return;
    }
    const tabs = h('div', 'ef-tabs');
    for (const [k, label] of [['dungeons', 'Gear Dungeons'], ['boss', 'Daily Boss'], ...(hasBoard ? [['leaderboard', 'Leaderboard'] as const] : [])] as const) {
      const b = h('button', `ef-tabs__item${tab === k ? ' is-active' : ''}`, label); b.type = 'button';
      b.addEventListener('click', () => { tab = k; paint(); });
      tabs.appendChild(b);
    }
    root.appendChild(tabs);
    if (tab === 'dungeons') paintDungeons(s); else if (tab === 'boss') paintBoss(s); else paintBossBoard(ctx, root);
  }

  // ---------------------------------------------------------------- dungeons
  function paintDungeons(s: PlayerSave): void {
    root.appendChild(h('p', 'ef-small ef-dim', 'Every run drops a piece of the dungeon\'s gear set plus Gear Dust. Wear two pieces of a set for a bonus, four for a bigger one. Spend dust and gold on gear in the hero screen.'));
    const grid = h('div', 'eftr-grid');
    for (const d of GEAR_DUNGEONS) {
      const card = h('div', 'ef-panel eftr-card');
      card.innerHTML = `<h3 class="ef-h3">${esc(d.name)}</h3><p>${esc(d.blurb)}</p><div class="eftr-bonus">${esc(bonusText(d.set))}</div>`;
      const tiers = h('div', 'eftr-tiers');
      for (let t = 1; t <= DUNGEON_TIERS; t++) {
        const st = dungeonStage(d.set, t)!;
        const open = dungeonUnlocked(s, d.set, t), stars = stageCleared(s, st.id);
        const b = h('button', `eftr-tier${stars ? ' is-done' : ''}${open ? '' : ' is-locked'}`, open ? `${ROMAN[t - 1]}<small>${icon('energy', 10)} ${st.energy}</small>` : icon('lock', 16)); b.type = 'button';
        b.dataset.tier = `${d.set}:${t}`;
        b.addEventListener('click', () => { if (!open) ctx.toast(t === 1 ? 'Clear Chapter 2 first.' : `Clear tier ${ROMAN[t - 2]} first.`, 'bad'); else openSheet(st); });
        tiers.appendChild(b);
      }
      card.appendChild(tiers);
      grid.appendChild(card);
    }
    root.appendChild(grid);
  }

  const enemyThumb = (e: EnemyDef) => `<div class="eftr-en${e.boss ? ' eftr-en--boss' : ''}" title="${esc(e.name)}">${thumb('enemy', e.id)}</div>`;

  function openSheet(st: Stage): void {
    closeSheet();
    const s = save();
    const { members } = buildSquad(s, content);
    const power = squadPower(s, content), tone = powerTone(power, st.recommendedPower);
    const stars = stageCleared(s, st.id);
    const infinite = ctx.adminState.infiniteEnergy;
    const body = h('div', 'eftr-sheet');
    const waves = st.waves.map((w, i) => `<div class="eftr-wave"><span class="ef-caption">W${i + 1}</span>${w.map((id) => getEnemy(id)).filter((e): e is EnemyDef => !!e).map(enemyThumb).join('')}</div>`).join('');
    const reward = stars ? st.repeat : st.firstClear;
    body.innerHTML = `<div class="eftr-col"><div class="ef-flex" style="justify-content:space-between"><span class="ef-pill">${icon('energy', 14)} ${infinite ? '∞' : st.energy} energy</span><span class="ef-caption">${stars ? 'Cleared' : 'First clear'}</span></div>
      ${st.story?.[0] ? `<div class="ef-small ef-dim">${esc(st.story[0])}</div>` : ''}
      <div><div class="ef-label" style="margin-bottom:6px">Enemies</div><div class="eftr-waves">${waves}</div></div></div>
      <div class="eftr-col"><div class="eftr-cmp"><div><span class="ef-caption">RECOMMENDED</span><b>${fmt(st.recommendedPower)}</b></div><div><span class="ef-caption">YOUR SQUAD</span><b class="eftr-pw--${tone}">${fmt(power)}</b></div></div>
      <div><div class="ef-label" style="margin-bottom:6px">${stars ? 'Drops every run' : 'First-clear rewards'}</div>${chipsHTML(reward.items)}<div class="ef-caption" style="margin-top:4px">+${fmt(stageXp(st))} XP to every squad hero</div></div></div>`;
    const acts = h('div', 'eftr-acts');
    const canPay = (n: number) => infinite || energyNow() >= st.energy * n;
    const fight = btn(`Fight${infinite ? '' : ` (${st.energy} energy)`}`, 'ef-btn--primary ef-btn--block', () => fightStage(st));
    if (!members.length) fight.setAttribute('disabled', '');
    acts.appendChild(fight);
    for (const [n, label] of [[1, 'Sweep x1'], [5, 'Sweep x5']] as const) {
      const b = btn(label, 'ef-btn--secondary', () => (canPay(n) ? sweep(st, n) : openEnergyRefill(ctx, { reason: 'Not enough energy to sweep.', onDone: paint })));
      if (stars < 3) b.setAttribute('disabled', '');
      acts.appendChild(b);
    }
    (body.querySelector('.eftr-col:last-child') as HTMLElement).appendChild(acts);
    if (stars < 3) body.querySelector('.eftr-col:last-child')!.appendChild(h('div', 'ef-caption', 'Earn 3 stars (no hero falls) to unlock instant sweeping.'));
    sheet = ctx.modal(body, { title: st.name, dismissable: true });
  }

  function fightStage(st: Stage): void {
    const s = save();
    if (!buildSquad(s, content).members.length) { ctx.toast('Your squad is empty. Pick heroes first.', 'bad'); return; }
    if (!ctx.adminState.infiniteEnergy && energyNow() < st.energy) { openEnergyRefill(ctx, { reason: `This dungeon needs ${st.energy} energy.` }); return; }
    closeSheet();
    if (!ctx.adminState.infiniteEnergy) {
      try {
        const before = accountLevel(s).level;
        const t = ctx.economy.startStage(s, st); ctx.update(() => t.save);
        const after = accountLevel(t.save).level;
        if (after > before) ctx.toast(`Account level ${after}! Energy cap up, +${20 * (after - before)} energy`, 'good');
      } catch { ctx.toast('Not enough energy.', 'bad'); paint(); return; }
    }
    ctx.navigate('battle', { stageId: st.id, paid: '1', chapter: String(st.chapter) });
  }

  function sweep(st: Stage, n: number): void {
    let items: RewardItem[] = [];
    try {
      const t = ctx.economy.sweepStage(save(), st, n); ctx.update(() => t.save);
      const r = t.txn.result as { grants?: { item: RewardItem }[] } | undefined;
      items = mergeItems(r?.grants?.map((g) => g.item) ?? []);
    } catch (e) { ctx.toast(e instanceof Error ? e.message : 'Sweep unavailable.', 'bad'); return; }
    paint();
    const body = h('div', 'ef-col ef-gap-3');
    body.innerHTML = `<div class="ef-caption" style="text-align:center">${n} ${n === 1 ? 'run' : 'runs'} swept, +${fmt(stageXp(st) * n)} XP per hero</div>${tilesHTML(items)}`;
    body.appendChild(btn('Collect', 'ef-btn--primary ef-btn--block', () => { m.close(); paint(); }));
    const m = ctx.modal(body, { title: 'Sweep Complete', dismissable: true });
    sheet = m; sfx('claim');
  }

  // ---------------------------------------------------------------- daily boss
  function paintBoss(s0: PlayerSave): void {
    const now = ctx.now();
    const s = dailyReset(s0, now);
    const boss = content.enemies.find((e) => e.id === bossOfDay(now));
    const left = bossAttemptsLeft(s), cost = bossAttemptCost(s), paid = getCounter(s, BOSS_PAID_KEY);
    const wrap = h('div', 'eftr-boss');
    const card = h('div', 'ef-panel eftr-bosscard');
    const go = btn(left <= 0 ? 'Come back tomorrow' : cost === 0 ? 'Challenge (free)' : `Challenge (${cost} energy)`, 'ef-btn--primary ef-btn--block eftr-go', () => void attempt());
    if (left <= 0) go.setAttribute('disabled', '');
    card.innerHTML = `<div class="eftr-bossimg">${boss ? thumb('enemy', boss.id) : ''}</div><div class="eftr-bossinfo"><div class="ef-caption">TODAY'S BOSS</div><h3 class="ef-h3">${esc(boss?.name ?? 'The Dusk')}</h3>
      <div class="ef-small ef-dim">${left} of ${BOSS_TRIAL.maxAttempts} attempts left today &middot; first free, then ${BOSS_TRIAL.extraAttemptEnergy} energy &middot; play it live or use Auto</div></div>`;
    card.appendChild(go);
    const ladder = h('div', 'ef-panel eftr-ladder');
    ladder.appendChild(h('div', 'ef-label', 'Reward tiers (damage dealt in one attempt)'));
    BOSS_TIERS.forEach((t, i) => {
      const r = h('div', `eftr-rung${i < paid ? ' is-paid' : ''}`, `<b>${esc(t.name)}</b><span class="ef-num">${fmt(t.damage)}+</span>${chipsHTML(t.reward, 18)}<span>${i < paid ? icon('check', 16) : ''}</span>`);
      ladder.appendChild(r);
    });
    ladder.appendChild(h('div', 'ef-caption', 'Each tier pays once a day. A better attempt only pays the tiers you have not collected yet.'));
    wrap.append(card, ladder);
    root.appendChild(wrap);
  }

  let starting = false;
  async function attempt(): Promise<void> {
    if (starting) return;
    starting = true;
    try { await attemptInner(); } finally { starting = false; }
  }
  async function attemptInner(): Promise<void> {
    const s = save();
    if (!buildSquad(s, content).members.length) { ctx.toast('Your squad is empty. Pick heroes first.', 'bad'); return; }
    if (!ctx.adminState.infiniteEnergy && bossAttemptCost(dailyReset(s, ctx.now())) > energyNow()) { openEnergyRefill(ctx, { reason: 'Not enough energy for another attempt.' }); return; }
    let bossId: string;
    try {
      const t = ctx.economy.bossStart(s); ctx.update(() => t.save);
      bossId = (t.txn.result as { bossId: string }).bossId;
    } catch (e) { ctx.toast(e instanceof Error ? e.message : 'The boss is not here.', 'bad'); return; }
    // Signed in: the server issues this attempt's seed so the score can be replayed and verified. Offline or refused: a normal
    // local run with a local seed, which never goes on the leaderboard.
    const params: Record<string, string> = { stageId: bossStageId(bossId), paid: '1' };
    const cloud = (ctx as ShellContext).services.cloud;
    if (cloud?.session) {
      try { params.lbSeed = String((await cloud.bossStart(save(), buildSquad(save(), content).members.map((m) => m.inst.uid))).seed); }
      catch (e) { ctx.toast((e as { code?: string }).code === 'no_attempts_left' ? 'No leaderboard attempts left today. This run will not be ranked.' : 'Offline: this run will not be ranked.', 'info'); }
    }
    ctx.navigate('battle', params);
  }

  paint();
  return { el: root, destroy: () => { timers.clear(); closeSheet(); } };
};
