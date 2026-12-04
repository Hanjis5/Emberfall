// Daily Boss leaderboard tab (online builds). Scores are computed by the server; this view only displays them.
import type { AppContext } from '../context';
import type { ShellContext } from '../app';
import type { BossBoard } from '../../services/remote/cloud';
import { displayNameProblem, NAME_PROBLEM_TEXT } from '../../core/displayName';
import { LB_TIERS } from '../../engine/leaderboard';
import { chipsHTML } from './shared/rewardView';
import { btn, esc, fmt, h, injectStyles } from './shared/ui';
import { cloudError } from './cloudPanel';

const CSS = `
.efbb { display: flex; flex-direction: column; gap: 8px; }
.efbb__head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.efbb__list { display: grid; gap: 3px; max-height: 190px; overflow-y: auto; padding-right: 4px; }
.efbb__row { display: grid; grid-template-columns: 38px minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 4px 8px; border-radius: 8px; background: rgba(255,255,255,.04); font-size: 13px; }
.efbb__row.is-you { background: rgba(244,193,80,.18); outline: 1px solid var(--ef-gold-hi); }
.efbb__row b { color: var(--ef-gold-hi); font-variant-numeric: tabular-nums; }
.efbb__row .ef-num { font-variant-numeric: tabular-nums; }
.efbb__tiers { display: grid; gap: 2px; font-size: 12px; }
.efbb__tier { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 6px; align-items: center; }
.efbb__name { display: flex; gap: 6px; align-items: flex-end; }
.efbb__name .ef-field { flex: 1; margin: 0; }
`;

export function paintBossBoard(c: AppContext, root: HTMLElement): void {
  injectStyles('efbb-css', CSS);
  const ctx = c as ShellContext;
  const cloud = ctx.services.cloud!;
  const wrap = h('div', 'efbb');
  root.appendChild(wrap);

  if (!cloud.session) {
    wrap.appendChild(h('div', 'ef-panel', '<h3 class="ef-h3">Daily Boss leaderboard</h3><p class="ef-small ef-dim">Create an online account in Settings to post your score and win daily rank rewards. Your progress stays on this device either way.</p>'));
    const p = wrap.firstElementChild as HTMLElement;
    p.appendChild(btn('Open Settings', 'ef-btn--primary', () => ctx.navigate('settings')));
    return;
  }

  const board = h('div', 'ef-panel');
  board.innerHTML = '<div class="ef-small ef-dim">Loading the board...</div>';
  const tiers = h('div', 'ef-panel');
  const fillTiers = (rewards: boolean): void => {
    tiers.replaceChildren();
    if (!rewards) { tiers.appendChild(h('div', 'ef-small ef-dim', 'Daily rank rewards are coming soon. Rankings are live now.')); return; }
    tiers.appendChild(h('div', 'ef-label', 'Daily rank rewards, sent to your inbox the next day'));
    const tl = h('div', 'efbb__tiers');
    for (const t of LB_TIERS) tl.appendChild(h('div', 'efbb__tier', `<b>${esc(t.label)}</b>${chipsHTML(t.reward, 16)}`));
    tiers.append(tl);
  };
  fillTiers(false);
  tiers.appendChild(h('div', 'ef-caption', 'Scores are the server\'s own replay of your saved squad on today\'s boss, so they are the same for everyone and cannot be edited. Resets at midnight UTC.'));
  wrap.append(board, tiers);

  const nameBox = () => {
    const box = h('div', 'efbb__name');
    box.innerHTML = '<label class="ef-field"><span class="ef-label">Pick a leaderboard name</span><input class="ef-input" type="text" maxlength="16" placeholder="3-16 letters or numbers" autocapitalize="none" spellcheck="false"/></label>';
    const input = box.querySelector('input')!;
    const err = h('div', 'ef-form-error');
    box.appendChild(btn('Save', 'ef-btn--secondary', async (b) => {
      const name = input.value.trim(), prob = displayNameProblem(name);
      if (prob) { err.textContent = NAME_PROBLEM_TEXT[prob]; return; }
      b.classList.add('is-busy');
      try { await cloud.setDisplayName(name); ctx.navigate('trials', { tab: 'leaderboard' }); } catch (e) { err.textContent = cloudError(e); b.classList.remove('is-busy'); }
    }));
    return [box, err];
  };

  const render = (b: BossBoard): void => {
    fillTiers(b.rewards);
    tiers.appendChild(h('div', 'ef-caption', 'Scores are the server\'s own replay of your saved squad on today\'s boss, so they are the same for everyone and cannot be edited. Resets at midnight UTC.'));
    board.replaceChildren();
    const left = Math.max(0, b.resetsAt - ctx.now());
    const hrs = Math.floor(left / 3_600_000), mins = Math.floor((left % 3_600_000) / 60_000);
    board.appendChild(h('div', 'efbb__head', `<h3 class="ef-h3">Today's board</h3><span class="ef-small ef-dim">${b.total} player${b.total === 1 ? '' : 's'} &middot; resets in ${hrs}h ${mins}m</span>`));
    if (!cloud.session?.displayName) board.append(...nameBox());
    if (!b.top.length) board.appendChild(h('p', 'ef-small ef-dim', 'No scores yet today. Challenge the boss while signed in and yours will be first.'));
    const list = h('div', 'efbb__list');
    for (const r of b.top) list.appendChild(h('div', `efbb__row${r.you ? ' is-you' : ''}`, `<b>#${r.rank}</b><span>${esc(r.name)}${r.you ? ' (you)' : ''}</span><span class="ef-num">${fmt(r.damage)}</span>`));
    board.appendChild(list);
    if (b.me && !b.top.some((r) => r.you)) board.appendChild(h('div', 'efbb__row is-you', `<b>#${b.me.rank}</b><span>${esc(b.me.name ?? 'You')} (you)</span><span class="ef-num">${fmt(b.me.damage)}</span>`));
    else if (!b.me && b.total) board.appendChild(h('p', 'ef-small ef-dim', 'You have no score today yet.'));
  };

  cloud.bossBoard().then(render).catch((e) => { board.innerHTML = `<div class="ef-small ef-dim">${esc(cloudError(e))}</div>`; });
}
