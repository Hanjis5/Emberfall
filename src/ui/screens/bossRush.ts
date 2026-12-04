// Boss Rush (online builds only). The server owns the window, the attempts and every result: it locks the squad from its own
// ledger state, replays the run and records it. This screen shows the window countdown, attempts left, the ladder, milestone
// rewards (claimed through the economy as ledgered `bossrush_claim` transactions) and the window board.
import type { AppContext, Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import type { BossRushFinish, BossRushView } from '../../services/remote/cloud';
import { BOSS_RUSH, BOSS_RUSH_MILESTONES, BOSS_RUSH_STAGES } from '../../engine/bossRush';
import { chipsHTML } from './shared/rewardView';
import { buildSquad } from './shared/game';
import { cloudError } from './cloudPanel';
import { btn, countdown, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efbr { display: flex; flex-direction: column; gap: 8px; }
.efbr__head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.efbr__stat { font-size: 12px; color: var(--ef-text-dim); } .efbr__stat b { color: var(--ef-gold-hi); font-size: 15px; }
.efbr__cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; align-items: start; }
@media (max-width: 700px) { .efbr__cols { grid-template-columns: 1fr; } }
.efbr__row { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 4px 8px; border-radius: 8px; background: rgba(255,255,255,.04); margin-bottom: 3px; font-size: 13px; }
.efbr__row.is-done { background: rgba(88,197,106,.16); } .efbr__row.is-you { background: rgba(244,193,80,.18); outline: 1px solid var(--ef-gold-hi); }
.efbr__row b { color: var(--ef-gold-hi); }
`;
const WHY: Record<string, string> = { event_rewards_off: 'Boss Rush rewards are not switched on yet.', event_closed: 'This Boss Rush has closed.', already_claimed: 'Already claimed this weekend.', boss_rush_locked: 'Boss Rush opens after Chapter 2.', no_such_milestone: 'Unknown milestone.' };
const name = (ctx: ShellContext, id: string): string => ctx.content.enemies.find((e) => e.id === id)?.name.split(',')[0] ?? id;

export const bossRushScreen: ScreenFactory = (c: AppContext): Screen => {
  injectStyles('efbr-css', CSS);
  const ctx = c as ShellContext;
  const cloud = ctx.services.cloud;
  const timers = new Timers();
  const root = h('div', 'ef-screen efbr');
  let view: BossRushView | null = null, last: BossRushFinish | null = null, offset = 0, busy = false;

  async function load(): Promise<void> {
    if (!cloud?.session) return;
    try { view = await cloud.bossRush(); offset = view.now - ctx.now(); } catch (e) { root.replaceChildren(h('div', 'ef-panel', `<p class="ef-small">${esc(cloudError(e))}</p>`)); return; }
    if (!timers.dead) paint();
  }

  async function runOnce(b: HTMLButtonElement): Promise<void> {
    if (busy) return; busy = true; b.classList.add('is-busy');
    try {
      const squad = buildSquad(ctx.getSave(), ctx.content).members.map((m) => m.inst.uid);
      if (!squad.length) { ctx.toast('Your squad is empty.', 'bad'); return; }
      const st = await cloud!.bossRushStart(ctx.getSave(), squad);
      last = await cloud!.bossRushFinish(st.seed);                  // the server replays the locked run and decides
      ctx.toast(`Cleared ${last.result.stagesCleared} of ${BOSS_RUSH_STAGES.length} stages. Score ${fmt(last.result.score)}${last.improved ? ' (new best)' : ''}.`);
    } catch (e) {
      const code = (e as { code?: string }).code;
      ctx.toast(code === 'no_attempts_left' ? 'No attempts left today. They reset at midnight UTC.' : code === 'event_closing' ? 'The Boss Rush is about to close. No new runs.' : cloudError(e), 'bad');
    } finally { busy = false; b.classList.remove('is-busy'); await load(); }
  }

  function claim(b: HTMLButtonElement, stages: number): void {
    const e = view?.event; if (!e) return;
    try { const t = ctx.economy.claimBossRushMilestone(ctx.getSave(), e, stages); ctx.update(() => t.save); ctx.toast(`Milestone ${stages} claimed.`); void load(); }
    catch (err) { const m = (err as Error).message; ctx.toast(WHY[m] ?? m, 'bad'); }
    b.blur();
  }

  function paint(): void {
    root.replaceChildren(h('div', 'ef-flex', '<h1 class="ef-h1">Boss Rush</h1>'));
    root.firstElementChild!.appendChild(btn('Events', 'ef-btn--ghost ef-btn--sm', () => ctx.navigate('events')));
    if (!cloud) { root.appendChild(h('div', 'ef-panel', '<p class="ef-body">Boss Rush needs an online build.</p>')); return; }
    if (!cloud.session) { const p = h('div', 'ef-panel', '<p class="ef-small">Sign in to play Boss Rush. It runs on server time.</p>'); p.appendChild(btn('Open Settings', 'ef-btn--primary', () => ctx.navigate('settings'))); root.appendChild(p); return; }
    const v = view;
    if (!v) { root.appendChild(h('div', 'ef-small ef-dim', 'Loading...')); return; }
    const now = ctx.now() + offset;
    root.appendChild(h('div', 'ef-panel', `<p class="ef-small">Fight ${BOSS_RUSH_STAGES.length} bosses back to back with one squad. Health, fallen heroes and cooldowns carry over: nothing heals between stages. Score = stages cleared x 1,000 plus a speed bonus. ${v.attemptsPerDay} free attempts a day (UTC); attempts cannot be bought.</p>`));
    if (!v.rewardsLive) root.appendChild(h('div', 'ef-panel', '<p class="ef-small">Boss Rush rewards are coming soon. You can play and rank now; milestones cannot be claimed yet.</p>'));
    if (!v.unlocked) root.appendChild(h('div', 'ef-panel', '<p class="ef-small">Boss Rush opens after you clear Chapter 2.</p>'));
    const e = v.event;
    if (!e) {
      root.appendChild(h('div', 'ef-panel', `<p class="ef-small">${v.next ? `The next Boss Rush opens in <b>${countdown(v.next.start - now)}</b> (Friday 00:00 UTC, every other weekend).` : 'No Boss Rush is scheduled.'}</p>`));
      return;
    }
    const head = h('div', 'ef-panel efbr__head', `<span class="efbr__stat">Ends in <b>${countdown(e.end - now)}</b></span><span class="efbr__stat">Attempts left today <b>${v.attemptsLeft ?? 0}/${v.attemptsPerDay}</b></span><span class="efbr__stat">Best <b>${v.best ? `${v.best.stages} stages, ${fmt(v.best.score)}` : '-'}</b>${v.best ? ` (#${v.best.rank} of ${v.total ?? 0})` : ''}</span>`);
    const go = btn('Start run', 'ef-btn--primary', (b) => void runOnce(b));
    if (!v.unlocked || !(v.attemptsLeft ?? 0) || (v.startsCloseAt !== undefined && now >= v.startsCloseAt)) go.setAttribute('disabled', '');
    head.appendChild(go); root.appendChild(head);

    const cols = h('div', 'efbr__cols');
    const ladder = h('div', 'ef-panel', '<h3 class="ef-h3">Stages</h3>');
    const done = last && last.event === e.id ? last.result.stagesCleared : v.best?.stages ?? 0;
    BOSS_RUSH_STAGES.forEach((st, i) => ladder.appendChild(h('div', `efbr__row${i < done ? ' is-done' : ''}`, `<b>${i + 1}</b><span>${esc(name(ctx, st.bossId))}</span><span class="ef-small ef-dim">Lv ${st.level}</span>`)));
    if (last && last.event === e.id) ladder.appendChild(h('div', 'ef-small', `Last run: ${last.result.stagesCleared} stages in ${last.result.turnsToClear} turns, score ${fmt(last.result.score)}.`));
    const ms = h('div', 'ef-panel', '<h3 class="ef-h3">Milestones (once per weekend)</h3>');
    for (const m of v.milestones ?? BOSS_RUSH_MILESTONES.map((x) => ({ ...x, reached: false, claimed: false }))) {
      const r = h('div', `efbr__row${m.claimed ? ' is-done' : ''}`, `<b>${m.stages}</b><span>${chipsHTML(m.reward, 14)}${m.cinders && v.event?.cinders ? ` +${m.cinders} Cinders` : ''}</span>`);
      const b = btn(m.claimed ? 'Claimed' : m.reached ? 'Claim' : `Clear ${m.stages}`, 'ef-btn--sm ef-btn--primary', (bb) => claim(bb, m.stages));
      if (m.claimed || !m.reached || !v.rewardsLive) b.setAttribute('disabled', '');
      r.appendChild(b); ms.appendChild(r);
    }
    cols.append(ladder, ms); root.appendChild(cols);

    const board = h('div', 'ef-panel', `<h3 class="ef-h3">This weekend's board</h3><p class="ef-small ef-dim">Placement rewards arrive in your inbox when the weekend ends${v.rewardsLive ? '' : ' (once rewards are on)'}. Scores are the server's own replay.</p>`);
    for (const r of (v.top ?? []).slice(0, 20)) board.appendChild(h('div', `efbr__row${r.you ? ' is-you' : ''}`, `<b>#${r.rank}</b><span>${esc(r.name)}${r.you ? ' (you)' : ''} <span class="ef-dim">${r.stages} stages</span></span><span>${fmt(r.score)}</span>`));
    if (!(v.top ?? []).length) board.appendChild(h('p', 'ef-small ef-dim', 'No runs yet this weekend.'));
    for (const t of v.tiers) board.appendChild(h('div', 'ef-small', `<b>${esc(t.label)}</b> ${chipsHTML(t.reward, 14)}`));
    root.appendChild(board);
    root.appendChild(h('div', 'ef-caption', `A run started in the last ${BOSS_RUSH.seedTtlMs / 60_000} minutes of the weekend is not allowed, so every run finishes inside its window.`));
  }

  paint();
  void load();
  timers.interval(() => { if (view) paint(); }, 15_000);
  return { el: root, destroy(): void { timers.clear(); } };
};
