// Quests: Daily / Story / Achievements with progress bars, Claim and Claim All, daily reset countdown.
import type { PlayerSave, Quest, RewardItem } from '../../core/types';
import { icon } from '../../art/icons';
import { DAY_MS, isQuestComplete, questProgress, startOfUtcDay } from '../../engine/rewards';
import type { AppContext, Screen, ScreenFactory } from '../context';
import { bindContent, chipsHTML, tilesHTML } from './shared/rewardView';
import { mergeItems } from './shared/game';
import { btn, countdown, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efqu-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 10px 0 8px; }
.efqu-reset { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 800; color: var(--ef-text-dim); }
.efqu-reset b { color: var(--ef-gold-hi); font-variant-numeric: tabular-nums; }
.efqu-card { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 14px; background: linear-gradient(180deg, rgba(30,46,80,.75), rgba(14,22,40,.8)); border: 1px solid var(--ef-line-soft); }
.efqu-card.is-ready { border-color: var(--ef-gold); box-shadow: 0 0 16px rgba(242,193,78,.35); animation: ef-glow 2.4s ease-in-out infinite; }
.efqu-card.is-claimed { opacity: .5; }
.efqu-top { display: flex; align-items: center; gap: 10px; }
.efqu-ico { flex: none; width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: rgba(0,0,0,.45); border: 1px solid var(--ef-line-soft); color: var(--ef-gold); }
.efqu-card.is-ready .efqu-ico { background: linear-gradient(180deg, #ffe49a, #c8891e); color: #3a2205; }
.efqu-t { flex: 1; min-width: 0; } .efqu-t b { display: block; font-size: 14px; } .efqu-t small { font-size: 12px; color: var(--ef-text-dim); }
.efqu-bot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.efqu-sum { display: flex; gap: 6px; overflow-x: auto; margin-bottom: 4px; }
@media (orientation: landscape) { .efqu .ef-list { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 8px; } }
`;

type Tab = 'daily' | 'story' | 'achievement';
const TABS: [Tab, string][] = [['daily', 'Daily'], ['story', 'Story'], ['achievement', 'Achievements']];

export const questsScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('efqu-css', CSS);
  bindContent(ctx.content);
  const timers = new Timers();
  const root = h('div', 'ef-screen efqu');
  let tab: Tab = (['daily', 'story', 'achievement'] as string[]).includes(ctx.params.tab ?? '') ? (ctx.params.tab as Tab) : 'daily';
  let resetEl: HTMLElement | null = null;
  const all = ctx.content.quests;
  const claimed = (s: PlayerSave, q: Quest) => s.quests.claimed.includes(q.id);
  const ready = (s: PlayerSave, q: Quest) => isQuestComplete(s, q) && !claimed(s, q);

  const resetMs = () => startOfUtcDay(ctx.now()) + DAY_MS - ctx.now();

  function claimOne(q: Quest): RewardItem[] | null {
    try {
      const t = ctx.economy.claimQuest(ctx.getSave(), q);
      ctx.update(() => t.save);
      const r = t.txn.result as { grants?: { item: RewardItem }[] } | undefined;
      return r?.grants?.map((g) => g.item) ?? q.reward.items;
    } catch (e) {
      ctx.toast(e instanceof Error ? e.message : 'Could not claim.', 'bad');
      return null;
    }
  }

  function claimAll(list: Quest[]): void {
    const got: RewardItem[] = [];
    let n = 0;
    for (const q of list) if (ready(ctx.getSave(), q)) { const r = claimOne(q); if (r) { got.push(...r); n++; } }
    if (!n) return;
    const body = h('div', 'ef-col ef-gap-3');
    body.innerHTML = `<div class="ef-caption" style="text-align:center">${n} quest${n > 1 ? 's' : ''} claimed</div>${tilesHTML(mergeItems(got))}`;
    let m: { close(): void } | null = null;
    body.appendChild(btn('Nice', 'ef-btn--primary ef-btn--block', () => m?.close()));
    m = ctx.modal(body, { title: 'Rewards claimed', dismissable: true });
    render();
  }

  function render(): void {
    const s = ctx.getSave();
    const scrollTop = root.scrollTop;
    root.replaceChildren();
    const tabs = h('div', 'ef-tabs');
    for (const [k, label] of TABS) {
      const n = all.filter((q) => q.kind === k && ready(s, q)).length;
      const t = h('button', `ef-tabs__item${tab === k ? ' is-active' : ''}`, `${label}${n ? ` <span class="ef-badge ef-badge--count">${n}</span>` : ''}`);
      t.type = 'button'; t.addEventListener('click', () => { tab = k; render(); });
      tabs.appendChild(t);
    }
    root.appendChild(tabs);
    const list = all.filter((q) => q.kind === tab);
    const rank = (q: Quest) => (ready(s, q) ? 0 : claimed(s, q) ? 2 : 1);
    const sorted = [...list].sort((a, b) => rank(a) - rank(b) || (questProgress(s, b) / b.goal.target) - (questProgress(s, a) / a.goal.target));
    const readyList = list.filter((q) => ready(s, q));
    const head = h('div', 'efqu-head');
    resetEl = tab === 'daily' ? h('span', 'efqu-reset', `${icon('energy', 16)} Resets in <b>${countdown(resetMs())}</b>`) : h('span', 'efqu-reset', `${list.filter((q) => claimed(s, q)).length} / ${list.length} claimed`);
    head.appendChild(resetEl);
    const ca = btn(`Claim All${readyList.length ? ` (${readyList.length})` : ''}`, 'ef-btn--gold ef-btn--sm', () => claimAll(list));
    if (!readyList.length) ca.setAttribute('disabled', '');
    head.appendChild(ca);
    root.appendChild(head);
    if (readyList.length) {
      const total = mergeItems(readyList.flatMap((q) => q.reward.items));
      root.appendChild(h('div', 'efqu-sum', `<span class="ef-caption" style="align-self:center">READY</span>${chipsHTML(total)}`));
    }
    const ul = h('ul', 'ef-list');
    for (const q of sorted) {
      const p = questProgress(s, q), isReady = ready(s, q), isClaimed = claimed(s, q);
      const li = h('li', `efqu-card${isReady ? ' is-ready' : ''}${isClaimed ? ' is-claimed' : ''} ef-slide-up`);
      li.innerHTML = `<div class="efqu-top"><div class="efqu-ico">${icon(isClaimed ? 'check' : q.kind === 'achievement' ? 'star' : 'quest', 22)}</div>
        <div class="efqu-t"><b>${esc(q.title)}</b><small>${esc(q.desc)}</small></div></div>
        <div class="ef-progress ${isReady || isClaimed ? 'ef-progress--energy' : 'ef-progress--xp'}"><div class="ef-progress__fill" style="width:${(p / q.goal.target) * 100}%"></div><div class="ef-progress__label">${fmt(p)} / ${fmt(q.goal.target)}</div></div>`;
      const bot = h('div', 'efqu-bot', chipsHTML(q.reward.items));
      if (isClaimed) bot.appendChild(h('span', 'ef-badge ef-badge--ok', 'Claimed'));
      else bot.appendChild(btn('Claim', `ef-btn--sm ${isReady ? 'ef-btn--primary' : 'ef-btn--ghost'}`, (b) => {
        if (!isReady) return;
        const got = claimOne(q);
        if (got) { ctx.toast(`Claimed: ${q.title}`, 'good'); b.classList.add('ef-pop-in'); render(); }
      }));
      if (!isReady && !isClaimed) (bot.lastElementChild as HTMLElement).setAttribute('disabled', '');
      li.appendChild(bot);
      ul.appendChild(li);
    }
    root.appendChild(ul);
    root.scrollTop = scrollTop;
  }

  timers.interval(() => {
    const b = resetEl?.querySelector('b');
    if (b && tab === 'daily') { b.textContent = countdown(resetMs()); if (resetMs() > DAY_MS - 1500) render(); }
  }, 1000);
  render();
  return { el: root, destroy: () => timers.clear() };
};
