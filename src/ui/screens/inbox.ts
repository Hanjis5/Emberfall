// Player inbox: messages with optional free rewards. Claiming goes only through EconomyService.claimMail/claimAllMail.
import type { MailMsg } from '../../core/types';
import type { AppContext, Screen, ScreenFactory } from '../context';
import { getMail, hasReward, markRead, mailStatus, type MailStatus } from '../../engine/mail';
import { bindContent, chipsHTML, tilesHTML } from './shared/rewardView';
import { btn, countdown, esc, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efm { display: flex; flex-direction: column; gap: 8px; padding: 10px 14px 16px; min-height: 0; }
.efm-head { display: flex; align-items: center; gap: 10px; }
.efm-head h1 { margin: 0; font-size: 20px; flex: 1; }
.efm-list { display: flex; flex-direction: column; gap: 8px; }
.efm-msg { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; padding: 10px 12px; border-radius: 14px; background: linear-gradient(180deg, rgba(34,48,84,.9), rgba(14,20,40,.92)); border: 1px solid var(--ef-line); }
.efm-msg.is-new { border-color: #ffd25a; box-shadow: 0 0 0 1px rgba(255,210,90,.35); }
.efm-msg.is-done { opacity: .62; }
.efm-title { font-weight: 800; font-size: 14px; color: var(--ef-gold-hi); display: flex; align-items: center; gap: 6px; }
.efm-body { grid-column: 1; font-size: 12.5px; line-height: 1.35; color: var(--ef-text-dim); }
.efm-meta { grid-column: 1; font-size: 10.5px; color: var(--ef-text-faint); }
.efm-act { grid-column: 2; grid-row: 1 / span 3; display: flex; flex-direction: column; align-items: flex-end; justify-content: center; gap: 6px; min-width: 96px; }
.efm-state { font-size: 11px; font-weight: 800; color: #8fe3a0; }
.efm-state.is-exp { color: #ff9a8f; }
.efm-empty { padding: 40px 16px; text-align: center; color: var(--ef-text-dim); }
.efm-rew { grid-column: 1; }
@media (max-height: 420px) { .efm-msg { padding: 7px 10px; } }
`;

const STATE_LABEL: Record<MailStatus, string> = { claimable: '', unread: '', claimed: 'Claimed', read: 'Read', expired: 'Expired' };

export const inboxScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('efm-css', CSS);
  bindContent(ctx.content);
  const timers = new Timers();
  const root = h('div', 'ef-screen efm');
  const opened = new Set<string>();

  const sorted = (): MailMsg[] => {
    const s = ctx.getSave(), now = ctx.now();
    const rank = (m: MailMsg) => { const st = mailStatus(s, m, now); return st === 'claimable' || st === 'unread' ? 0 : st === 'claimed' || st === 'read' ? 1 : 2; };
    return [...getMail(s).inbox].sort((a, b) => rank(a) - rank(b) || b.sentAt - a.sentAt);
  };

  function claim(id: string | null): void {
    try {
      const before = ctx.getSave();
      const t = id ? ctx.economy.claimMail(before, id) : ctx.economy.claimAllMail(before);
      ctx.update(() => t.save);
      const r = t.txn.result as { grants?: { item: import('../../core/types').RewardItem }[] };
      const items = (r.grants ?? []).map((g) => g.item);
      showReward(items);
    } catch (e) { ctx.toast(e instanceof Error ? e.message : 'Could not claim.', 'bad'); }
    paint();
  }
  function showReward(items: import('../../core/types').RewardItem[]): void {
    if (!items.length) return;
    const body = h('div', 'efc-sheet efc-sheet--flow');
    body.innerHTML = `<div class="ef-caption" style="text-align:center">Added to your account</div>${tilesHTML(items)}`;
    let m: { close(): void } | null = null;
    body.append(btn('Great', 'ef-btn--primary ef-btn--block', () => m?.close()));
    m = ctx.modal(body, { title: 'Reward claimed', dismissable: true });
  }

  function paint(): void {
    const s = ctx.getSave(), now = ctx.now();
    const list = sorted();
    const claimable = list.filter((m) => mailStatus(s, m, now) === 'claimable').length;
    const top = root.scrollTop;
    root.replaceChildren();
    const head = h('div', 'efm-head');
    head.append(h('h1', 'ef-h1', 'Inbox'));
    const all = btn(`Claim all${claimable ? ` (${claimable})` : ''}`, 'ef-btn--primary ef-btn--sm', () => claim(null));
    if (!claimable) all.setAttribute('disabled', '');
    head.append(all);
    root.append(head);
    if (!list.length) { root.append(h('div', 'efm-empty', 'No mail right now. Gifts, daily rewards and promo code rewards arrive here.')); return; }
    const box = h('div', 'efm-list');
    for (const m of list) {
      const st = mailStatus(s, m, now);
      const done = st === 'claimed' || st === 'read' || st === 'expired';
      const card = h('div', `efm-msg${!done ? ' is-new' : ' is-done'}`);
      const left = hasReward(m) && m.reward ? `<div class="efm-rew">${chipsHTML(m.reward.items)}</div>` : '';
      const exp = m.expiresAt !== undefined && st !== 'expired' && !done ? ` &middot; expires in ${m.expiresAt - now > 2 * 86_400_000 ? `${Math.ceil((m.expiresAt - now) / 86_400_000)} days` : countdown(m.expiresAt - now)}` : '';
      card.innerHTML = `<div class="efm-title">${esc(m.title)}</div><div class="efm-body">${esc(m.body)}</div>${left}<div class="efm-meta">${new Date(m.sentAt).toISOString().slice(0, 10)}${exp}</div>`;
      const act = h('div', 'efm-act');
      if (st === 'claimable') act.append(btn('Claim', 'ef-btn--primary ef-btn--sm ef-btn--block', () => claim(m.id)));
      else if (STATE_LABEL[st]) act.append(h('div', `efm-state${st === 'expired' ? ' is-exp' : ''}`, STATE_LABEL[st]));
      card.append(act);
      box.append(card);
    }
    root.append(box);
    root.scrollTop = top;
  }

  // Reading info-only mail clears its badge; reward mail stays until claimed.
  ctx.update((s) => markRead(s, ctx.now()));
  for (const m of getMail(ctx.getSave()).inbox) opened.add(m.id);
  paint();
  timers.interval(paint, 30_000);
  return { el: root, destroy: () => timers.clear() };
};
