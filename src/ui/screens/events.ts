// Live events (online builds only). The server owns the schedule and the clock; every claim here is a ledgered transaction the server replays.
import type { AppContext, Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { CALENDAR, CALENDAR_DAYS, CINDERS, EV, featuredHeroId, LANTERN_MAX, cinderBalance, cinderBought, cinderStock, WHEEL_SLICES, calendarClaimedToday, lanternNextMs, lanternState, merchantBought, merchantStock, wheelOddsPct, wheelTokens, type EventInstance, type EventType } from '../../engine/events';
import { getCounter } from '../../engine/rewards';
import { BOSS_RUSH, BOSS_RUSH_STAGE_COUNT } from '../../engine/bossRush';
import { chipsHTML } from './shared/rewardView';
import { clockSkewMs, eventsView, refreshEvents, serverNow } from './shared/events';
import { btn, countdown, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efev { display: flex; flex-direction: column; gap: 8px; }
.efev__cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.efev__day { padding: 4px; border-radius: 8px; background: rgba(255,255,255,.05); border: 1px solid var(--ef-line); font-size: 10px; text-align: center; min-height: 54px; }
.efev__day b { display: block; font-size: 11px; } .efev__day.is-big { border-color: var(--ef-gold-hi); } .efev__day.is-done { opacity: .45; } .efev__day.is-next { outline: 2px solid var(--ef-gold-hi); background: rgba(244,193,80,.18); }
.efev__row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 8px; border-radius: 8px; background: rgba(255,255,255,.04); margin-bottom: 3px; font-size: 13px; }
.efev__odds { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 3px; font-size: 12px; }
.efev__odds span { display: flex; justify-content: space-between; padding: 2px 6px; background: rgba(255,255,255,.04); border-radius: 6px; }
`;
const NAMES: Record<EventType, string> = { login_calendar: '28-Day Login Calendar', weekend_double: 'Weekend Double Drops', ember_wheel: 'Ember Wheel', wandering_merchant: 'Wandering Merchant', lantern_chest: 'Lantern Chest', cinder_shop: 'Cinder Shop', featured_banner: 'Featured Ultra Banner', boss_rush: 'Boss Rush' };
const WHY: Record<string, string> = { event_rewards_off: 'Event rewards are not switched on yet.', event_closed: 'This event has closed.', already_claimed: 'Already claimed today.', not_ready: 'Not ready yet.', no_token: 'You need a wheel token.', nothing_to_collect: 'No new tokens to collect.', sold_out: 'Sold out.', not_enough_gold: 'Not enough gold.', not_enough_dust: 'Not enough Gear Dust.', shop_rewards_off: 'The Cinder Shop is not open yet.', not_enough_cinders: 'Not enough Cinders.', no_such_item: 'That item is not in this rotation.' };

export const eventsScreen: ScreenFactory = (c: AppContext): Screen => {
  injectStyles('efev-css', CSS);
  const ctx = c as ShellContext;
  const cloud = ctx.services.cloud;
  const timers = new Timers();
  const root = h('div', 'ef-screen efev');
  const find = (type: EventType): EventInstance | undefined => eventsView()?.events.find((e) => e.type === type);
  const left = (e: EventInstance) => countdown(e.end - serverNow(ctx.now()));
  const say = (m: string, tone: 'good' | 'bad' = 'good') => ctx.toast(m, tone);
  const run = (b: HTMLButtonElement, fn: () => string): void => {
    try { say(fn()); } catch (e) { const m = (e as Error).message; say(WHY[m] ?? m, 'bad'); }
    b.blur(); paint();
  };

  function paint(): void {
    root.replaceChildren(h('div', 'ef-flex', '<h1 class="ef-h1">Events</h1>'));
    if (!cloud) { root.appendChild(h('div', 'ef-panel', '<p class="ef-body">Events need an online build.</p>')); return; }
    if (!cloud.session) {
      const p = h('div', 'ef-panel', '<h3 class="ef-h3">Sign in to see events</h3><p class="ef-small ef-dim">Events run on server time. Create an online account in Settings.</p>');
      p.appendChild(btn('Open Settings', 'ef-btn--primary', () => ctx.navigate('settings'))); root.appendChild(p); return;
    }
    const v = eventsView();
    if (!v) { root.appendChild(h('div', 'ef-small ef-dim', 'Loading...')); return; }
    if (Math.abs(clockSkewMs()) > 5 * 60_000) root.appendChild(h('div', 'ef-panel', '<p class="ef-small">Your device clock is off from the server. Events use server time, so claims may be refused until it is fixed.</p>'));
    if (!v.rewardsLive) root.appendChild(h('div', 'ef-panel', '<p class="ef-small">Event rewards are coming soon. You can look around, but nothing can be claimed yet.</p>'));
    const live = v.rewardsLive;
    const save = ctx.getSave(), now = ctx.now();

    const wk = find('weekend_double');
    if (wk) root.appendChild(h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.weekend_double}</h3><p class="ef-small">Story stages pay double gold and Gear Dust until the weekend ends (${left(wk)} left). Gems and summons are never doubled.</p>`));

    const cal = find('login_calendar');
    if (cal) {
      const p = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.login_calendar}</h3><p class="ef-small ef-dim">One claim per UTC day. The calendar only moves when you claim. Days 7, 14, 21 and 28 are the big ones.</p>`);
      const done = getCounter(save, EV.calDay) % CALENDAR_DAYS, grid = h('div', 'efev__cal');
      CALENDAR.forEach((d, i) => {
        const big = (i + 1) % 7 === 0, g = d.items.find((x) => x.kind === 'diamonds');
        grid.appendChild(h('div', `efev__day${big ? ' is-big' : ''}${i < done ? ' is-done' : ''}${i === done ? ' is-next' : ''}`, `<b>Day ${i + 1}</b>${fmt(d.items.find((x) => x.kind === 'gold')?.amount ?? 0)}g${g && g.kind === 'diamonds' ? `<br>${g.amount} gems` : ''}${d.tokens ? `<br>+${d.tokens} token` : ''}`));
      });
      p.appendChild(grid);
      const today = CALENDAR[done]!;
      p.appendChild(h('div', 'ef-small', `Next: day ${done + 1} ${chipsHTML(today.items, 16)}${today.tokens ? ` +${today.tokens} wheel token` : ''}`));
      const b = btn(calendarClaimedToday(save, now) ? 'Claimed today' : `Claim day ${done + 1}`, 'ef-btn--primary', (bb) => run(bb, () => { const t = ctx.economy.claimCalendar(ctx.getSave(), cal); ctx.update(() => t.save); return `Day ${done + 1} claimed.`; }));
      if (!live || calendarClaimedToday(save, now)) b.setAttribute('disabled', '');
      p.appendChild(b); root.appendChild(p);
    }

    const wh = find('ember_wheel');
    if (wh) {
      const p = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.ember_wheel}</h3><p class="ef-small ef-dim">Free tokens only: one per daily quest you claim (up to 3 a day) and from the login calendar. No gem or money spins, ever.</p><div class="ef-small">Tokens: <b>${wheelTokens(save)}</b></div>`);
      const odds = h('div', 'efev__odds', WHEEL_SLICES.map((s) => `<span>${esc(s.label)}<b>${wheelOddsPct(s).toFixed(1)}%</b></span>`).join(''));
      const row = h('div', 'ef-flex ef-gap-2');
      const col = btn('Collect quest tokens', 'ef-btn--secondary', (bb) => run(bb, () => { const t = ctx.economy.collectWheelTokens(ctx.getSave(), wh); ctx.update(() => t.save); return `Collected ${(t.txn.result as { gained: number }).gained} token(s).`; }));
      const spin = btn('Spin (1 token)', 'ef-btn--primary', (bb) => run(bb, () => { const t = ctx.economy.spinWheel(ctx.getSave(), wh); ctx.update(() => t.save); const id = (t.txn.result as { slice: string }).slice; return `The wheel landed on: ${WHEEL_SLICES.find((s) => s.id === id)?.label ?? id}.`; }));
      if (!live) { col.setAttribute('disabled', ''); spin.setAttribute('disabled', ''); } else if (wheelTokens(save) < 1) spin.setAttribute('disabled', '');
      row.append(col, spin); p.append(row, h('div', 'ef-label', 'Odds'), odds); root.appendChild(p);
    }

    const mer = find('wandering_merchant');
    const p = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.wandering_merchant}</h3>`);
    if (mer) {
      p.appendChild(h('div', 'ef-small ef-dim', `The merchant is here for ${left(mer)}. Gold or Gear Dust only, never gems. Your stock is fixed for this visit.`));
      merchantStock(save.economyId ?? save.accountId, mer.id).forEach((it, slot) => {
        const sold = merchantBought(save, mer.id, slot), cost = [it.price.gold ? `${fmt(it.price.gold)} gold` : '', it.price.dust ? `${it.price.dust} dust` : ''].filter(Boolean).join(' ');
        const r = h('div', 'efev__row', `<span>${esc(it.label)} <span class="ef-dim">(was ${it.was.gold ? `${fmt(it.was.gold)} gold` : `${it.was.dust} dust`})</span></span>`);
        const b = btn(sold ? 'Sold' : cost, 'ef-btn--sm ef-btn--primary', (bb) => run(bb, () => { const t = ctx.economy.merchantBuy(ctx.getSave(), mer, slot); ctx.update(() => t.save); return `Bought ${it.label}.`; }));
        if (sold || !live) b.setAttribute('disabled', '');
        r.appendChild(b); p.appendChild(r);
      });
    } else {
      const next = v.upcoming.find((e) => e.type === 'wandering_merchant');
      p.appendChild(h('div', 'ef-small ef-dim', next ? `The merchant returns in ${countdown(next.start - serverNow(now))}.` : 'The merchant is away.'));
    }
    root.appendChild(p);

    const lan = find('lantern_chest');
    if (lan) {
      const st = lanternState(save, lan, serverNow(now)), wait = lanternNextMs(save, lan, serverNow(now));
      const q = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.lantern_chest}</h3><p class="ef-small ef-dim">A free chest every 4 hours, up to ${LANTERN_MAX} stored. Gold, Gear Dust and now and then a few gems.</p><div class="ef-small">Charges: <b>${st.charges}/${LANTERN_MAX}</b>${wait ? ` &middot; next in ${countdown(wait)}` : ''}</div>`);
      const b = btn('Open chest', 'ef-btn--primary', (bb) => run(bb, () => { const t = ctx.economy.claimLantern(ctx.getSave(), lan); ctx.update(() => t.save); return 'Lantern chest opened.'; }));
      if (!live || st.charges < 1) b.setAttribute('disabled', '');
      q.appendChild(b); root.appendChild(q);
    }

    // Cinder Shop: Cinders come only from event claims (no purchase, no gem conversion); spent only here. Separate switch (EVENT_SHOP_REWARDS).
    const shopOn = live && v.shopLive === true;
    const cs = find('cinder_shop');
    const sp = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.cinder_shop}</h3><p class="ef-small ef-dim">Cinders are earned from events only: ${CINDERS.calendar} per calendar claim, ${CINDERS.lantern} per Lantern Chest, ${CINDERS.wheelSpin} per wheel spin, and ${CINDERS.weekendClear} per weekend story clear (up to ${CINDERS.weekendDailyCap} a day). They cannot be bought.</p><div class="ef-small">Cinders: <b>${fmt(cinderBalance(save))}</b></div>`);
    if (!shopOn) sp.appendChild(h('div', 'ef-small', 'The Cinder Shop opens soon. No Cinders are paid until then.'));
    if (cs) {
      sp.appendChild(h('div', 'ef-small ef-dim', `This rotation ends in ${left(cs)}. Limits reset with each rotation.`));
      cinderStock(cs).forEach((it) => {
        const n = cinderBought(save, cs.id, it.id), sold = n >= it.limit;
        const r = h('div', 'efev__row', `<span>${esc(it.label)} <span class="ef-dim">(${n}/${it.limit})</span></span>`);
        const b = btn(sold ? 'Sold out' : `${it.price} Cinders`, 'ef-btn--sm ef-btn--primary', (bb) => run(bb, () => { const t = ctx.economy.cinderBuy(ctx.getSave(), cs, it.id); ctx.update(() => t.save); return `Bought ${it.label}.`; }));
        if (sold || !shopOn || cinderBalance(save) < it.price) b.setAttribute('disabled', '');
        r.appendChild(b); sp.appendChild(r);
      });
    } else {
      const next = v.upcoming.find((e) => e.type === 'cinder_shop');
      sp.appendChild(h('div', 'ef-small ef-dim', next ? `The next rotation opens in ${countdown(next.start - serverNow(now))}.` : 'No rotation is on right now.'));
    }
    root.appendChild(sp);

    // Boss Rush: its own screen (attempts, ladder, milestones, board); this card is the pointer with the countdown.
    const br = find('boss_rush'), brNext = v.upcoming.find((e) => e.type === 'boss_rush');
    if (br || brNext) {
      const bp = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.boss_rush}</h3><p class="ef-small">${br ? `On now for ${left(br)}: fight ${BOSS_RUSH_STAGE_COUNT} bosses back to back with one squad, ${BOSS_RUSH.attemptsPerDay} free attempts a day.` : `Opens in ${countdown(brNext!.start - serverNow(now))} (every other weekend).`}${v.bossRushLive ? '' : ' Rewards open soon.'}</p>`);
      bp.appendChild(btn('Open Boss Rush', 'ef-btn--sm ef-btn--primary', () => ctx.navigate('bossrush')));
      root.appendChild(bp);
    }

    // Featured Ultra banner: it lives on the Summon screen; this is only a pointer with its countdown.
    const fb = find('featured_banner');
    if (fb) {
      const hero = ctx.content.heroes.find((x) => x.id === featuredHeroId(fb));
      const fp = h('div', 'ef-panel', `<h3 class="ef-h3">${NAMES.featured_banner}</h3><p class="ef-small">${hero ? `<b>${esc(hero.name)}</b> is featured` : 'A featured Ultra hero is on'} for ${left(fb)}. Same odds and cost as the Premium banner.${v.bannerLive ? '' : ' Pulls open soon.'}</p>`);
      fp.appendChild(btn('Open Summon', 'ef-btn--sm ef-btn--primary', () => ctx.navigate('summon')));
      root.appendChild(fp);
    }
  }

  paint();
  void refreshEvents(cloud, ctx.now()).then(() => { if (!timers.dead) paint(); });
  timers.interval(() => { if (eventsView()) paint(); }, 15_000);
  return { el: root, destroy(): void { timers.clear(); } };
};
