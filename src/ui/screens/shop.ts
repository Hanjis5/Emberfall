// Shop: Gems (real-money packs, test mode), Gold (diamonds -> gold + gold packs), Offers (bundle, pass, daily chest).
import type { PlayerSave } from '../../core/types';
import { icon } from '../../art/icons';
import { cooldownRemaining, emberPassActive, energyPassActive, findItem, owns, shopCatalog, type ShopItem } from '../../services/catalog';
import { localOffsetMin } from '../../core/clock';
import { FREE_REFILL_ENERGY, msToFreeRefill } from '../../engine/rewards';
import { openEnergyRefill } from './shared/energyRefill';
import type { AppContext, Screen, ScreenFactory } from '../context';
import { purchaseApi } from './shared/purchaseBridge';
import { bindContent } from './shared/rewardView';
import { btn, countdown, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efp-test { display: flex; align-items: center; gap: 8px; padding: 8px 12px; margin-bottom: 10px; border-radius: 12px; background: linear-gradient(180deg, rgba(255,194,71,.25), rgba(255,194,71,.1)); border: 1.5px dashed var(--ef-warn); font-weight: 800; font-size: 13px; color: #ffe49a; }
.efp-test small { display: block; font-weight: 600; color: var(--ef-text-dim); font-size: 11px; }
.efp-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
.efp-item { position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 14px 8px 10px; text-align: center; border-radius: 16px; background: linear-gradient(180deg, rgba(40,60,100,.8), rgba(12,20,38,.9)); border: 1px solid var(--ef-line); box-shadow: var(--ef-shadow-1); cursor: pointer; overflow: hidden; }
.efp-item:active { transform: scale(.97); }
.efp-item b { font-size: 12.5px; font-family: var(--ef-font-display); color: var(--ef-gold-hi); line-height: 1.15; }
.efp-item .big { font-size: 20px; font-weight: 900; display: flex; align-items: center; gap: 4px; font-variant-numeric: tabular-nums; }
.efp-item .bonus { font-size: 11px; color: var(--ef-ok); font-weight: 800; min-height: 14px; }
.efp-badge { position: absolute; top: 10px; right: -30px; transform: rotate(40deg); width: 110px; text-align: center; background: linear-gradient(180deg, #ff6a5a, #c4261f); color: #fff; font-size: 9px; font-weight: 900; letter-spacing: .08em; padding: 2px 0; box-shadow: 0 2px 4px rgba(0,0,0,.5); }
.efp-offer { display: flex; flex-direction: column; gap: 8px; padding: 14px; margin-top: 10px; }
.efp-offer h3 { display: flex; align-items: center; gap: 8px; }
.efp-offer p { margin: 0; font-size: 13px; color: var(--ef-text-dim); }
.efp-line { display: flex; flex-wrap: wrap; gap: 6px; }
@media (orientation: landscape) {
  .efp-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
  .efp-item { padding: 10px 6px 8px; gap: 2px; }
  .efp-item .big { font-size: 17px; }
  .efp-test { margin-bottom: 6px; padding: 6px 12px; }
  .efp-offer { padding: 10px 14px; margin-top: 8px; }
}
.efp-conf { display: flex; flex-direction: column; gap: 10px; text-align: center; }
.efp-conf .big { display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 24px; font-weight: 900; color: var(--ef-gold-hi); }
`;

type Tab = 'diamonds' | 'energy' | 'gold' | 'offers';

export const shopScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('efp-css', CSS);
  bindContent(ctx.content);
  const timers = new Timers();
  const root = h('div', 'ef-screen efp');
  const api = purchaseApi(ctx, ctx.economy, () => ctx.now());
  let tab: Tab = (['diamonds', 'energy', 'gold', 'offers'] as string[]).includes(ctx.params.tab ?? '') ? (ctx.params.tab as Tab) : 'diamonds';
  let busy = false;
  let tickers: (() => void)[] = [];

  // Play billing: purchases interrupted earlier (app killed, offline) are sent to the server again; its state is adopted.
  void import('../../services/purchases').then(async (m) => {
    const out = await m.recoverPurchases(ctx.purchaseProvider, ctx.verifier, ctx.getSave());
    if (out && !timers.dead) { ctx.update(() => out); ctx.toast('A previous purchase was delivered.', 'good'); render(); }
  }).catch(() => undefined);

  // quest metric (not currency): "visit the shop"
  try { const v = ctx.economy.visitShop(ctx.getSave()); ctx.update(() => v.save); } catch { /* counting a visit is never worth an error */ }

  const items = (k: ShopItem['kind']) => shopCatalog.filter((i) => i.kind === k);
  const gainText = (it: ShopItem, s: PlayerSave): { main: string; bonus: string } => {
    const g = it.grants;
    const first = it.firstPurchaseDouble && !owns(s, it.sku);
    if (it.kind === 'diamond_pack') {
      const base = (g.diamonds ?? 0) * (first ? 2 : 1);
      return { main: fmt(base + (it.bonusDiamonds ?? 0)), bonus: first ? 'FIRST PURCHASE: 2x base!' : it.bonusDiamonds ? `+${fmt(it.bonusDiamonds)} bonus` : '' };
    }
    return { main: fmt(g.gold ?? 0), bonus: '' };
  };

  function testBanner(): HTMLElement {
    return h('div', 'efp-test', `${icon('shop', 22)}<div>Test mode &mdash; no real charge<small>Purchases are simulated for development. No money is ever taken.</small></div>`);
  }

  function render(): void {
    tickers = [];
    const s = ctx.getSave();
    const top = root.scrollTop;
    root.replaceChildren();
    const tabs = h('div', 'ef-tabs');
    for (const [k, label] of [['diamonds', 'Gems'], ['energy', 'Energy'], ['gold', 'Gold'], ['offers', 'Offers']] as [Tab, string][]) {
      const t = h('button', `ef-tabs__item${tab === k ? ' is-active' : ''}`, label); t.type = 'button';
      t.addEventListener('click', () => { tab = k; render(); }); tabs.appendChild(t);
    }
    root.appendChild(tabs);
    const wrap = h('div', 'ef-stack'); wrap.style.marginTop = '10px';
    if (api.testMode && (tab === 'diamonds' || tab === 'offers' || tab === 'energy')) wrap.appendChild(testBanner());
    if (tab === 'diamonds') {
      const grid = h('div', 'efp-grid');
      for (const it of items('diamond_pack')) grid.appendChild(tile(it, s, () => confirmReal(it)));
      wrap.appendChild(grid);
    } else if (tab === 'gold') {
      wrap.appendChild(h('div', 'ef-panel__title', 'Trade gems for gold'));
      const g1 = h('div', 'efp-grid');
      for (const it of items('convert')) g1.appendChild(convertTile(it, s));
      wrap.appendChild(g1);
      if (api.testMode) wrap.appendChild(testBanner());
      wrap.appendChild(h('div', 'ef-panel__title', 'Gold packs'));
      const g2 = h('div', 'efp-grid');
      for (const it of items('gold_pack')) g2.appendChild(tile(it, s, () => confirmReal(it)));
      wrap.appendChild(g2);
    } else if (tab === 'energy') energyTab(wrap, s);
    else offers(wrap, s);
    root.appendChild(wrap);
    root.scrollTop = top;
  }

  function tile(it: ShopItem, s: PlayerSave, onClick: () => void): HTMLElement {
    const gt = gainText(it, s);
    const isGold = it.kind === 'gold_pack';
    const el = h('div', 'efp-item ef-slide-up');
    el.innerHTML = `${it.firstPurchaseDouble && !owns(s, it.sku) ? '<span class="efp-badge">2x FIRST</span>' : ''}<div style="width:56px;height:56px">${icon(isGold ? 'gold' : 'gem', 56)}</div><div class="big">${gt.main}</div><b>${esc(it.name)}</b><div class="bonus">${esc(gt.bonus)}</div>`;
    const b = btn(it.displayPrice ?? '', 'ef-btn--primary ef-btn--sm ef-btn--block', onClick);
    el.appendChild(b); el.addEventListener('click', (e) => { if (e.target === el) onClick(); });
    return el;
  }

  function convertTile(it: ShopItem, s: PlayerSave): HTMLElement {
    const el = h('div', 'efp-item ef-slide-up');
    el.innerHTML = `<div style="width:56px;height:56px">${icon('gold', 56)}</div><div class="big">${fmt(it.grants.gold ?? 0)}</div><b>${esc(it.name)}</b><div class="bonus"></div>`;
    const cost = it.costDiamonds ?? 0;
    const b = btn(`${icon('gem', 16)} ${fmt(cost)}`, 'ef-btn--gold ef-btn--sm ef-btn--block', () => confirmConvert(it));
    if (s.currencies.diamonds < cost) b.setAttribute('disabled', '');
    el.appendChild(b);
    return el;
  }

  function offers(wrap: HTMLElement, s: PlayerSave): void {
    const now = ctx.now();
    // daily chest
    const chest = findItem('daily_chest');
    if (chest) {
      const p = h('div', 'ef-panel ef-panel--glow efp-offer');
      const wait = cooldownRemaining(s, chest.sku, now);
      p.innerHTML = `<h3 class="ef-h3">${icon('gold', 22)} ${esc(chest.name)} <span class="ef-badge ef-badge--ok">FREE</span></h3><p>${esc(chest.desc)}</p>`;
      const b = btn(wait > 0 ? `Ready in ${countdown(wait)}` : 'Claim free chest', 'ef-btn--primary ef-btn--block', () => claimFree(() => ctx.economy.claimDailyChest(ctx.getSave()), 'Daily chest opened!'));
      if (wait > 0) { b.setAttribute('disabled', ''); tickers.push(() => { const w = cooldownRemaining(ctx.getSave(), chest.sku, ctx.now()); if (w <= 0) render(); else b.textContent = `Ready in ${countdown(w)}`; }); }
      p.appendChild(b); wrap.appendChild(p);
    }
    // starter bundle
    const sb = findItem('starter_bundle');
    if (sb) {
      const got = owns(s, sb.sku);
      const p = h('div', 'ef-panel efp-offer');
      const g = sb.grants;
      p.innerHTML = `<h3 class="ef-h3">${icon('summon', 22)} ${esc(sb.name)} <span class="ef-badge ef-badge--new">ONE TIME</span></h3><p>${esc(sb.desc)}</p>
        <div class="efp-line"><span class="efx-chip">${icon('gem', 18)} ${fmt(g.diamonds ?? 0)}</span><span class="efx-chip">${icon('energy', 18)} ${fmt(g.energy ?? 0)}</span><span class="efx-chip">${icon('gold', 18)} ${fmt(g.gold ?? 0)}</span><span class="efx-chip">${icon('summon', 18)} ${g.scrollPremium ?? 0} premium</span><span class="efx-chip">${icon('summon', 18)} ${g.scrollStandard ?? 0} standard</span><span class="efx-chip">${icon('heroes', 18)} Rare hero</span></div>`;
      const b = btn(got ? 'Purchased' : sb.displayPrice ?? '', 'ef-btn--primary ef-btn--block', () => confirmReal(sb));
      if (got) b.setAttribute('disabled', '');
      p.appendChild(b); wrap.appendChild(p);
    }
    // ember pass
    const pass = findItem('ember_pass'), daily = findItem('ember_pass_daily');
    if (pass) {
      const active = emberPassActive(s, now);
      const p = h('div', 'ef-panel efp-offer');
      p.innerHTML = `<h3 class="ef-h3">${icon('ember', 22)} ${esc(pass.name)} ${active ? '<span class="ef-badge ef-badge--ok">ACTIVE</span>' : ''}</h3><p>${esc(pass.desc)}</p>`;
      if (active && daily) {
        const wait = cooldownRemaining(s, daily.sku, now);
        const b = btn(wait > 0 ? `Daily reward in ${countdown(wait)}` : 'Claim daily 80 gems + 10,000 gold', 'ef-btn--primary ef-btn--block', () => claimFree(() => ctx.economy.claimPassDaily(ctx.getSave()), 'Ember Pass reward claimed!'));
        if (wait > 0) { b.setAttribute('disabled', ''); tickers.push(() => { const w = cooldownRemaining(ctx.getSave(), daily.sku, ctx.now()); if (w <= 0) render(); else b.textContent = `Daily reward in ${countdown(w)}`; }); }
        p.appendChild(b);
      } else p.appendChild(btn(`Get ${pass.displayPrice}`, 'ef-btn--primary ef-btn--block', () => confirmReal(pass)));
      wrap.appendChild(p);
    }
  }

  function energyTab(wrap: HTMLElement, s: PlayerSave): void {
    const now = ctx.now();
    const free = msToFreeRefill(s, now, localOffsetMin());
    const p = h('div', 'ef-panel ef-panel--glow efp-offer');
    p.innerHTML = `<h3 class="ef-h3">${icon('energy', 22)} Free refills <span class="ef-badge ef-badge--ok">FREE</span></h3><p>+${FREE_REFILL_ENERGY} energy twice a day, at noon and 6 pm your time. Missed windows do not stack.</p>`;
    const b = btn(free > 0 ? `Next free refill in ${countdown(free)}` : `Claim free +${FREE_REFILL_ENERGY} energy`, 'ef-btn--primary ef-btn--block', () => claimFree(() => ctx.economy.claimFreeEnergy(ctx.getSave(), localOffsetMin()), `+${FREE_REFILL_ENERGY} energy`));
    if (free > 0) { b.setAttribute('disabled', ''); tickers.push(() => { const w = msToFreeRefill(ctx.getSave(), ctx.now(), localOffsetMin()); if (w <= 0) render(); else b.textContent = `Next free refill in ${countdown(w)}`; }); }
    p.appendChild(b); wrap.appendChild(p);
    const g = h('div', 'ef-panel efp-offer');
    g.innerHTML = `<h3 class="ef-h3">${icon('energy', 22)} Refill with gems</h3><p>The full refill gets pricier with each use today and resets daily. Energy above your cap is kept.</p>`;
    g.appendChild(btn('Open refill options', 'ef-btn--gold ef-btn--block', () => openEnergyRefill(ctx, { onDone: render })));
    wrap.appendChild(g);
    const pass = findItem('energy_pass'), daily = findItem('energy_pass_daily');
    if (pass && daily) {
      const active = energyPassActive(s, now);
      const q2 = h('div', 'ef-panel efp-offer');
      q2.innerHTML = `<h3 class="ef-h3">${icon('energy', 22)} ${esc(pass.name)} ${active ? '<span class="ef-badge ef-badge--ok">ACTIVE</span>' : ''}</h3><p>${esc(pass.desc)}</p>`;
      if (active) {
        const wait = cooldownRemaining(s, daily.sku, now);
        const c = btn(wait > 0 ? `Daily reward in ${countdown(wait)}` : 'Claim daily 60 energy + 30 gems', 'ef-btn--primary ef-btn--block', () => claimFree(() => ctx.economy.claimPassDaily(ctx.getSave(), daily.sku), 'Energy Pass reward claimed!'));
        if (wait > 0) { c.setAttribute('disabled', ''); tickers.push(() => { const w = cooldownRemaining(ctx.getSave(), daily.sku, ctx.now()); if (w <= 0) render(); else c.textContent = `Daily reward in ${countdown(w)}`; }); }
        q2.appendChild(c);
      } else q2.appendChild(btn(`Get ${pass.displayPrice}`, 'ef-btn--primary ef-btn--block', () => confirmReal(pass)));
      wrap.appendChild(q2);
    }
  }

  function claimFree(fn: () => import('../../core/economy').TxnResult, msg: string): void {
    try { const t = fn(); ctx.update(() => t.save); ctx.toast(msg, 'good'); render(); }
    catch (e) { ctx.toast(e instanceof Error ? e.message : 'Not available yet.', 'bad'); render(); }
  }

  function receiptModal(it: ShopItem, before: PlayerSave, after: PlayerSave): void {
    const dd = after.currencies.diamonds - before.currencies.diamonds, dg = after.currencies.gold - before.currencies.gold, de = after.energy.value - before.energy.value;
    const body = h('div', 'efp-conf');
    body.innerHTML = `<div class="ef-caption">RECEIPT &middot; ${esc(it.name)}</div>
      ${dd ? `<div class="big">${icon('gem', 28)} ${dd > 0 ? '+' : ''}${fmt(dd)}</div>` : ''}${dg ? `<div class="big">${icon('gold', 28)} ${dg > 0 ? '+' : ''}${fmt(dg)}</div>` : ''}${de > 0 ? `<div class="big">${icon('energy', 28)} +${fmt(de)}</div>` : ''}${after.heroes.length > before.heroes.length ? `<div class="big">${icon('heroes', 28)} New hero!</div>` : ''}
      <div class="ef-small ef-dim">${api.testMode ? 'Test mode: no real charge was made.' : 'Thank you!'}</div>`;
    let m: { close(): void } | null = null;
    body.appendChild(btn('Great', 'ef-btn--primary ef-btn--block', () => m?.close()));
    m = ctx.modal(body, { title: 'Purchase complete', dismissable: true });
  }

  function confirmReal(it: ShopItem): void {
    if (busy) return;
    const s = ctx.getSave();
    const gt = gainText(it, s);
    const body = h('div', 'efp-conf');
    body.innerHTML = `<div class="big">${it.kind === 'gold_pack' ? icon('gold', 32) : it.kind === 'diamond_pack' ? icon('gem', 32) : icon('shop', 32)} ${esc(it.name)}</div>
      <p class="ef-small ef-dim" style="margin:0">${esc(it.desc)}</p>${gt.bonus ? `<span class="ef-badge ef-badge--ok" style="align-self:center">${esc(gt.bonus)}</span>` : ''}
      <div class="ef-body">Price: <b>${esc(it.displayPrice ?? '')}</b></div>
      ${api.testMode ? '<div class="efp-test" style="margin:0;justify-content:center">Test mode &mdash; no real charge</div>' : ''}`;
    const acts = h('div', 'ef-modal__actions');
    let m: { close(): void } | null = null;
    acts.append(btn('Cancel', 'ef-btn--secondary', () => m?.close()), btn(api.testMode ? 'Buy (test)' : `Buy ${it.displayPrice}`, 'ef-btn--primary', (b) => {
      b.classList.add('is-busy'); busy = true;
      const before = ctx.getSave();
      api.buy(ctx, before, it.sku).then((t) => {
        ctx.update(() => t.save); m?.close(); receiptModal(it, before, t.save); ctx.toast(`Purchased ${it.name}`, 'good');
      }).catch((e: unknown) => { ctx.toast(e instanceof Error ? e.message : 'Purchase failed.', 'bad'); m?.close(); })
        .finally(() => { busy = false; if (!timers.dead) render(); });
    }));
    body.append(acts);
    m = ctx.modal(body, { title: 'Confirm purchase', dismissable: true });
  }

  function confirmConvert(it: ShopItem): void {
    const cost = it.costDiamonds ?? 0;
    const body = h('div', 'efp-conf');
    body.innerHTML = `<div class="big">${icon('gem', 28)} ${fmt(cost)} &rarr; ${icon('gold', 28)} ${fmt(it.grants.gold ?? 0)}</div><p class="ef-small ef-dim" style="margin:0">Spend gems to get gold. This uses only in-game currency.</p>`;
    const acts = h('div', 'ef-modal__actions');
    let m: { close(): void } | null = null;
    acts.append(btn('Cancel', 'ef-btn--secondary', () => m?.close()), btn('Trade', 'ef-btn--gold', () => {
      m?.close();
      try { const t = ctx.economy.convertDiamondsToGold(ctx.getSave(), it.sku); ctx.update(() => t.save); ctx.toast(`+${fmt(it.grants.gold ?? 0)} gold`, 'good'); }
      catch (e) { ctx.toast(e instanceof Error ? e.message : 'Trade failed.', 'bad'); }
      render();
    }));
    body.append(acts);
    m = ctx.modal(body, { title: 'Trade gems', dismissable: true });
  }

  timers.interval(() => tickers.forEach((t) => t()), 1000);
  render();
  return { el: root, destroy: () => timers.clear() };
};
