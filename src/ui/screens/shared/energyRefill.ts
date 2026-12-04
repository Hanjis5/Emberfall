// Energy refill pop-up: free window, gem refills (price rises per full refill today), link to the gem shop.
import type { AppContext } from '../../context';
import type { ShellContext } from '../../app';
import { icon } from '../../../art/icons';
import { localOffsetMin } from '../../../core/clock';
import {
  REFILL_FULL_ENERGY, REFILL_SMALL_ENERGY, REFILL_SMALL_PRICE, ENERGY_REFILLS_KEY, FREE_REFILL_ENERGY,
  accountLevel, dailyReset, energyCap, fullRefillPrice, getCounter, msToFreeRefill, msToNextEnergy, regenEnergy,
} from '../../../engine/rewards';
import { btn, countdown, esc, fmt, h, injectStyles } from './ui';

const CSS = `
.efr { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.efr-head { display: flex; align-items: center; gap: 10px; justify-content: center; }
.efr-head .big { font-size: 28px; font-weight: 900; font-variant-numeric: tabular-nums; color: #ffe0a0; }
.efr-head .big.is-over { color: #9bf0b0; }
.efr-sub { text-align: center; font-size: 12px; color: var(--ef-text-dim); }
.efr-opts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.efr-opt { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 6px; border-radius: 14px; background: rgba(0,0,0,.35); border: 1px solid var(--ef-line); }
.efr-opt b { font-size: 15px; display: flex; align-items: center; gap: 4px; }
.efr-opt small { font-size: 11px; color: var(--ef-text-dim); }
.efr-link { align-self: center; font-size: 12px; color: var(--ef-gold-hi); text-decoration: underline; background: none; border: 0; cursor: pointer; }
@media (max-height: 420px) { .efr { gap: 6px; } .efr-head .big { font-size: 22px; } .efr-opt { padding: 6px 4px; } }
`;

/** Signed in: the server's stored zone (it replays the claim with it). Offline play: the device's. */
const tzFor = (ctx: AppContext): number => (ctx as ShellContext).services?.cloud?.session?.tzOffsetMin ?? localOffsetMin();

export function openEnergyRefill(ctx: AppContext, opts: { reason?: string; onDone?: () => void } = {}): void {
  injectStyles('efr-css', CSS);
  const body = h('div', 'efr');
  let m: { close(): void } | null = null;
  let timer = 0;

  function paint(): void {
    const save = ctx.getSave();
    const now = ctx.now();
    const cap = energyCap(save);
    const e = regenEnergy(save.energy, now, cap);
    const lvl = accountLevel(save);
    const gems = save.currencies.diamonds;
    const refills = getCounter(dailyReset(save, now), ENERGY_REFILLS_KEY);
    const fullPrice = fullRefillPrice(refills);
    const free = msToFreeRefill(save, now, tzFor(ctx));
    const next = e.value >= cap ? '' : `Next +1 in ${countdown(msToNextEnergy(save.energy, now, cap))}`;
    body.innerHTML = `${opts.reason ? `<div class="efr-sub" style="color:var(--ef-warn)">${esc(opts.reason)}</div>` : ''}
      <div class="efr-head">${icon('energy', 34)}<span class="big${e.value > cap ? ' is-over' : ''}" data-e>${e.value}/${cap}</span></div>
      <div class="efr-sub">${e.value > cap ? 'Over the cap: kept until you spend it. ' : ''}${next}${next ? ' &middot; ' : ''}1 energy every 3 minutes &middot; Account Lv ${lvl.level}${lvl.nextAt === null ? '' : ` (cap +1 per level, next at ${fmt(lvl.nextAt - lvl.spent)} more energy spent)`}</div>`;
    const opts2 = h('div', 'efr-opts');
    const mk = (title: string, sub: string, price: number, run: () => void): HTMLElement => {
      const o = h('div', 'efr-opt');
      o.innerHTML = `<b>${icon('energy', 20)} +${title}</b><small>${esc(sub)}</small>`;
      const short = gems < price;
      o.append(btn(short ? `Need ${fmt(price - gems)} more` : `${icon('gem', 16)} ${fmt(price)}`, short ? 'ef-btn--secondary ef-btn--sm ef-btn--block' : 'ef-btn--gold ef-btn--sm ef-btn--block', () => (short ? goShop() : run())));
      return o;
    };
    opts2.append(
      mk(String(REFILL_FULL_ENERGY), `Full refill #${refills + 1} today`, fullPrice, () => buy('full')),
      mk(String(REFILL_SMALL_ENERGY), 'Small top-up', REFILL_SMALL_PRICE, () => buy('small')),
    );
    body.append(opts2);
    if (gems < REFILL_SMALL_PRICE) body.append(h('div', 'efr-sub', 'Not enough gems for a refill.'));
    const freeBtn = btn(free > 0 ? `Free refill in ${countdown(free)}` : `Claim free +${FREE_REFILL_ENERGY} energy`, free > 0 ? 'ef-btn--secondary ef-btn--block' : 'ef-btn--primary ef-btn--block', () => claimFree());
    if (free > 0) freeBtn.setAttribute('disabled', '');
    body.append(freeBtn);
    const link = h('button', 'efr-link', 'Get gems in the shop'); link.type = 'button';
    link.addEventListener('click', goShop);
    body.append(link);
  }

  function goShop(): void { m?.close(); ctx.navigate('shop', { tab: 'diamonds' }); }
  function buy(pack: 'full' | 'small'): void {
    try {
      const t = ctx.economy.buyEnergy(ctx.getSave(), pack);
      ctx.update(() => t.save);
      ctx.toast(`+${pack === 'full' ? REFILL_FULL_ENERGY : REFILL_SMALL_ENERGY} energy`, 'good');
      m?.close(); clearInterval(timer);
      opts.onDone?.();
      return;
    } catch (err) { ctx.toast(err instanceof Error ? err.message : 'Refill failed.', 'bad'); }
    paint();
  }
  function claimFree(): void {
    try {
      const t = ctx.economy.claimFreeEnergy(ctx.getSave(), tzFor(ctx));
      ctx.update(() => t.save);
      ctx.toast(`+${FREE_REFILL_ENERGY} free energy`, 'good');
      m?.close(); clearInterval(timer);
      opts.onDone?.();
      return;
    } catch (err) { ctx.toast(err instanceof Error ? err.message : 'Not ready yet.', 'bad'); }
    paint();
  }

  paint();
  m = ctx.modal(body, { title: 'Refill energy', dismissable: true });
  timer = window.setInterval(() => { if (!body.isConnected) { clearInterval(timer); return; } paint(); }, 1000);
}
