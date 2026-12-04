// Lantern Rift: summon (x1 / x10, premium + standard, and the Featured Ultra banner in online builds), reveal sequence, pity, drop rates, history.
import type { HeroDef, PlayerSave, Rarity } from '../../core/types';
import { summonRiftSVG, summonRevealClass } from '../../art/scenes';
import { heroCardHTML, RARITY_LABEL } from '../../art/frames';
import { icon } from '../../art/icons';
import { ITEM, getCounter } from '../../engine/rewards';
import { PITY, SUMMON_COST, SUMMON_RATES, SHARDS_BY_RARITY, type SummonTier } from '../../engine/summon';
import { FEATURED_WIN_CHANCE, featuredHeroId, featuredPity, type EventInstance } from '../../engine/events';
import type { AppContext, Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { eventsView, refreshEvents, serverNow } from './shared/events';
import { oddsDoc } from './shared/purchaseBridge';
import { sfx } from '../audio';
import { bindContent } from './shared/rewardView';
import { btn, countdown, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efs { padding: 0 !important; }
.efs-scene { position: relative; height: 300px; overflow: hidden; }
.efs-scene > svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.efs-scene::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 90px; background: linear-gradient(180deg, transparent, var(--ef-bg-1)); }
.efs-tabs { position: absolute; z-index: 3; top: 10px; left: 12px; right: 12px; }
.efs-odds { position: absolute; z-index: 3; right: 12px; bottom: 12px; }
.efs-body { padding: 0 12px 20px; margin-top: 4px; position: relative; z-index: 2; display: flex; flex-direction: column; gap: 10px; }
.efs-pity { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.efs-pity .ef-caption { display: flex; justify-content: space-between; margin-bottom: 3px; }
.efs-bal { display: flex; flex-wrap: wrap; gap: 4px 10px; justify-content: space-between; font-size: 12px; font-weight: 800; color: var(--ef-gold-hi); }
.efs-bal span { white-space: nowrap; display: inline-flex; align-items: center; gap: 4px; }
.efs-pulls { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.efs-pull { flex-direction: column; height: auto !important; padding: 8px 6px !important; gap: 2px !important; }
.efs-pull small { font-size: 11px; font-weight: 800; display: inline-flex; align-items: center; gap: 4px; opacity: .9; }
.efs-hist { display: grid; grid-template-columns: repeat(10, 1fr); gap: 4px; }
.efs-dot { aspect-ratio: 1; border-radius: 6px; border: 2px solid var(--c); background: color-mix(in srgb, var(--c) 30%, #000); }
.efs-ov { position: fixed; inset: 0; z-index: 110; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 16px 10px calc(16px + var(--ef-safe-bottom)); background: radial-gradient(circle at 50% 40%, #2b1659, #070411 75%); animation: ef-fade .3s both; overflow: hidden; }
.efs-ov h2 { margin: 0; z-index: 3; }
.efs-grid { display: grid; gap: 24px 8px; justify-items: center; z-index: 3; perspective: 900px; width: 100%; max-width: 400px; }
.efs-grid.is-one { grid-template-columns: 1fr; margin-bottom: 14px; } .efs-grid.is-ten { grid-template-columns: repeat(5, 1fr); margin-bottom: 22px; }
.efs-flip { position: relative; transform-style: preserve-3d; transition: transform .6s var(--ef-ease); cursor: pointer; }
.efs-flip.is-up { transform: rotateY(180deg); }
.efs-face, .efs-back { backface-visibility: hidden; -webkit-backface-visibility: hidden; }
.efs-face { position: absolute; inset: 0; transform: rotateY(180deg); }
.efs-back { width: 100%; height: 100%; border-radius: 10px; border: 2px solid var(--ef-gold-lo); background: radial-gradient(circle at 50% 45%, #5a2ea8, #170b36 70%); display: grid; place-items: center; box-shadow: 0 0 14px rgba(160,110,255,.5); }
.efs-back svg { width: 46%; opacity: .9; animation: ef-glow 2s ease-in-out infinite; }
.efs-tag { position: absolute; z-index: 9; left: 50%; bottom: -17px; transform: translateX(-50%); white-space: nowrap; font-size: 9px !important; padding: 1px 5px !important; letter-spacing: 0 !important; }
.efs-grid.is-ten > :nth-child(5n+1) .efs-tag { left: 0; transform: none; } .efs-grid.is-ten > :nth-child(5n) .efs-tag { left: auto; right: 0; transform: none; }
.efs-actions { display: flex; gap: 10px; z-index: 3; }
.efs-burst { position: absolute; inset: -20%; z-index: 1; pointer-events: none; background: conic-gradient(from var(--ef-ang), #ff5f6d, #ffc371, #fff17a, #5fffa8, #5fd4ff, #b58bff, #ff5f6d); -webkit-mask: radial-gradient(circle, #000 0%, transparent 62%); mask: radial-gradient(circle, #000 0%, transparent 62%); animation: efs-burst 2.2s ease-out both, ef-ang 3s linear infinite; }
.efs-ov.is-ultra { animation: ef-fade .3s both, ef-shake .5s .1s; }
.efs-summary { position: relative; z-index: 3; text-align: center; font-size: 12px; color: var(--ef-text-dim); min-height: 18px; }
.efs-odds-t { text-align: left; width: 100%; border-collapse: collapse; font-size: 13px; }
.efs-odds-t td { padding: 4px 6px; border-bottom: 1px solid var(--ef-line-soft); } .efs-odds-t td:last-child { text-align: right; font-weight: 800; }
.efs-modal-note { text-align: left; font-size: 12px; color: var(--ef-text-dim); margin: 6px 0 0; padding-left: 16px; }
@media (orientation: landscape) {
  .efs { display: grid; grid-template-columns: minmax(0, 1fr) 320px; grid-template-rows: minmax(0, 1fr); height: 100%; overflow: hidden; }
  .efs-scene { height: 100%; }
  .efs-scene::after { height: 0; }
  .efs-tabs { right: 12px; }
  .efs-body { padding: 8px 12px; margin: 0; overflow-y: auto; min-height: 0; gap: 8px; }
  .efs-ov { gap: 8px; padding: 8px 10px; }
  .efs-grid { max-width: none; gap: 16px 6px; }
  .efs-grid.is-ten { grid-template-columns: repeat(10, auto); }
  .efs-grid.is-ten > :nth-child(5n+1) .efs-tag, .efs-grid.is-ten > :nth-child(5n) .efs-tag { left: 50%; right: auto; transform: translateX(-50%); }
  .efs-ov h2 { font-size: 20px; }
}
@keyframes efs-burst { 0% { opacity: 0; transform: scale(.1); } 30% { opacity: 1; } 100% { opacity: 0; transform: scale(1.4); } }
`;

const HIST_N = 20;
const histKey = (a: string) => `emberfall:b:summon-hist:${a}`;
interface Hist { defId: string; rarity: Rarity; at: number }
const loadHist = (a: string): Hist[] => { try { return JSON.parse(localStorage.getItem(histKey(a)) ?? '[]') as Hist[]; } catch { return []; } };
const saveHist = (a: string, v: Hist[]): void => { try { localStorage.setItem(histKey(a), JSON.stringify(v.slice(0, HIST_N))); } catch { /* ignore */ } };

export interface Pull { def: HeroDef; rarity: Rarity; isNew: boolean; shards: number }

/** Accepts the shapes economy.summon may return in txn.result (array, {results}, {pulls}). */
export function normalizePulls(result: unknown, heroes: HeroDef[]): Pull[] {
  const arr: unknown[] = Array.isArray(result) ? result : (result as { results?: unknown[]; pulls?: unknown[] } | undefined)?.results ?? (result as { pulls?: unknown[] } | undefined)?.pulls ?? [];
  const out: Pull[] = [];
  for (const r of arr as Record<string, unknown>[]) {
    const def = (r.def as HeroDef | undefined) ?? heroes.find((x) => x.id === (r.defId ?? r.heroId ?? r.id));
    if (!def) continue;
    const rarity = (r.rarity as Rarity | undefined) ?? def.rarity;
    const isNew = r.isNew !== undefined ? !!r.isNew : !(Number(r.shards ?? 0) > 0);
    out.push({ def, rarity, isNew, shards: Number(r.shards ?? r.duplicateShards ?? (isNew ? 0 : SHARDS_BY_RARITY[rarity])) });
  }
  return out;
}

export function showOddsModal(ctx: AppContext): void {
  const doc = oddsDoc();
  const body = h('div', 'ef-col ef-gap-3');
  for (const t of doc.tiers) {
    body.appendChild(h('div', 'ef-panel ef-panel--inset', `<h3 class="ef-h3" style="margin-bottom:6px;text-align:left">${esc(t.name)}</h3>
      <table class="efs-odds-t">${t.rows.map((r) => `<tr><td class="ef-text-${r.rarity}">${esc(r.label)}</td><td>${esc(r.pct)}</td></tr>`).join('')}</table>
      <ul class="efs-modal-note">${t.pity.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`));
  }
  if (doc.notes.length) body.appendChild(h('ul', 'efs-modal-note', doc.notes.map((n) => `<li>${esc(n)}</li>`).join('')));
  ctx.modal(body, { title: 'Drop rates', dismissable: true });
}

export const summonScreen: ScreenFactory = (ctx: AppContext): Screen => {
  injectStyles('efs-css', CSS);
  bindContent(ctx.content);
  const timers = new Timers();
  const root = h('div', 'ef-screen ef-screen--bleed efs');
  let tab: SummonTier | 'featured' = 'premium';
  /** The featured banner costs and rolls exactly like the premium one; only the Ultra hero choice and its own pity differ. */
  const tierOf = (): SummonTier => (tab === 'featured' ? 'premium' : tab);
  // Online builds only: the banner comes from the server's event list (services.cloud exists only when VITE_ONLINE=1).
  const cloud = (ctx as ShellContext).services?.cloud;
  const featured = (): EventInstance | null => {
    if (!cloud) return null;
    const t = serverNow(ctx.now());
    return eventsView()?.events.find((e) => e.type === 'featured_banner' && t >= e.start && t < e.end) ?? null;
  };
  let overlay: HTMLElement | null = null;
  let busy = false;
  const heroes = ctx.content.heroes;

  const counts = (s: PlayerSave) => ({ premium: getCounter(s, ITEM.scrollPremium), standard: getCounter(s, ITEM.scrollStandard) });

  function render(): void {
    const s = ctx.getSave();
    const sc = counts(s);
    const fb = featured();
    if (tab === 'featured' && !fb) tab = 'premium';
    const tier = tierOf();
    const p = PITY[tier];
    root.replaceChildren();
    const scene = h('div', 'efs-scene', summonRiftSVG());
    const tabs = h('div', 'ef-tabs efs-tabs');
    const tabList: [SummonTier | 'featured', string][] = [...(fb ? [['featured', 'Featured'] as [SummonTier | 'featured', string]] : []), ['premium', 'Premium'], ['standard', 'Standard']];
    for (const [k, label] of tabList) {
      const t = h('button', `ef-tabs__item${tab === k ? ' is-active' : ''}`, label);
      t.type = 'button'; t.addEventListener('click', () => { tab = k; render(); });
      tabs.appendChild(t);
    }
    scene.appendChild(tabs);
    scene.appendChild(btn(`${icon('quest', 16)} Drop rates`, 'ef-btn--gold ef-btn--sm efs-odds', () => showOddsModal(ctx)));
    root.appendChild(scene);

    const body = h('div', 'efs-body');
    body.innerHTML = `<div class="ef-panel"><div class="efs-bal"><span>${icon('gem', 18)} ${fmt(s.currencies.diamonds)}</span><span>${icon('gold', 18)} ${fmt(s.currencies.gold)}</span><span>${tier === 'premium' ? 'Premium' : 'Standard'} scrolls: ${fmt(sc[tier])}</span></div></div>
      ${tab === 'featured' && fb ? featuredHTML(s, fb) : tier === 'standard'
        ? `<div class="ef-panel efs-pity"><div class="ef-caption" style="grid-column:1/-1;text-align:center">Gold summons: mostly Common and Uncommon heroes, a small chance of Rare. No pity, no Ultra Rare.</div></div>`
        : `<div class="ef-panel efs-pity"><div><div class="ef-caption"><span>RARE+ PITY</span><b>${s.summon.pityRare}/${p.rare}</b></div><div class="ef-progress ef-progress--xp ef-progress--thin"><div class="ef-progress__fill" style="width:${Math.min(100, (s.summon.pityRare / p.rare) * 100)}%"></div></div></div>
      <div><div class="ef-caption"><span>ULTRA PITY</span><b>${s.summon.pityUltra}/${p.ultra}</b></div><div class="ef-progress ef-progress--thin"><div class="ef-progress__fill" style="width:${Math.min(100, (s.summon.pityUltra / p.ultra) * 100)}%"></div></div></div>
      <div class="ef-caption" style="grid-column:1/-1;text-align:center">${s.summon.pityUltra + 1 >= p.softStart ? 'Soft pity active: Ultra Rare odds are rising!' : `Soft pity from pull ${p.softStart}. Every 10-pull guarantees a Rare or better.`}</div></div>`}`;
    const pulls = h('div', 'efs-pulls');
    for (const n of [1, 10] as const) {
      const pay = payFor(s, n);
      const b = btn('', `${tier === 'premium' ? 'ef-btn--primary' : 'ef-btn--gold'} efs-pull`, () => requestPull(n));
      if (tab === 'featured' && !eventsView()?.bannerLive) b.setAttribute('disabled', '');      // the banner is shown, but pulls wait for the server's FEATURED_BANNER switch
      b.innerHTML = `<span>Summon x${n}</span><small>${pay.mode === 'scroll' ? `${icon('summon', 14)} ${n} scroll${n > 1 ? 's' : ''}` : tier === 'premium' ? `${icon('gem', 14)} ${fmt(SUMMON_COST.premium.diamonds * n)}` : `${icon('gold', 14)} ${fmt(SUMMON_COST.standard.gold * n)}`}</small>`;
      pulls.appendChild(b);
    }
    body.appendChild(pulls);
    body.appendChild(btn('View drop rates', 'ef-btn--ghost ef-btn--block ef-btn--sm', () => showOddsModal(ctx)));
    const hist = loadHist(s.accountId);
    const hp = h('div', 'ef-panel');
    hp.innerHTML = `<h3 class="ef-panel__title">Last ${HIST_N} pulls</h3>${hist.length ? `<div class="efs-hist">${hist.slice(0, HIST_N).map((x) => `<div class="efs-dot" style="--c:var(--ef-${x.rarity})" title="${esc(heroes.find((d) => d.id === x.defId)?.name ?? x.defId)} (${RARITY_LABEL[x.rarity]})"></div>`).join('')}</div>` : '<div class="ef-small ef-dim">No pulls yet. Reach into the Rift.</div>'}`;
    if (hist.length) hp.appendChild(btn('Details', 'ef-btn--ghost ef-btn--sm', () => showHistory(hist)));
    body.appendChild(hp);
    root.appendChild(body);
  }

  /** Featured banner panel: the hero, the countdown, the odds (the premium banner's) and the 50/50 + guarantee rule, and its own pity. */
  function featuredHTML(s: PlayerSave, fb: EventInstance): string {
    const hero = heroes.find((x) => x.id === featuredHeroId(fb)), fp = featuredPity(s), p = PITY.premium, r = SUMMON_RATES.premium;
    const name = esc(hero?.name ?? 'the featured hero'), pct = (x: number) => `${+(x * 100).toFixed(2)}%`;
    return `<div class="ef-panel"><h3 class="ef-panel__title">Featured Ultra: <span class="ef-text-ultra_rare">${name}</span></h3>
      <div class="ef-small ef-dim">Ends in ${countdown(fb.end - serverNow(ctx.now()))}.${eventsView()?.bannerLive ? '' : ' Featured pulls open soon.'}</div>
      <div class="ef-small">Odds are the Premium banner's: Ultra Rare ${pct(r.ultra_rare)}, Rare ${pct(r.rare)}, Uncommon ${pct(r.uncommon)}, Common ${pct(r.common)}. Soft pity from pull ${p.softStart}, an Ultra Rare guaranteed by pull ${p.ultra}; every 10-pull guarantees a Rare or better. Cost is the same: ${fmt(SUMMON_COST.premium.diamonds)} gems or 1 Premium Scroll per pull.</div>
      <div class="ef-small">When you pull an Ultra Rare here, there is a ${pct(FEATURED_WIN_CHANCE)} chance it is ${name}. If it is not, your next Ultra Rare on a featured banner is guaranteed to be the featured hero.</div>
      <div class="ef-small ef-dim">Featured pity is separate from the Premium banner's and carries over to the next featured banner.</div></div>
      <div class="ef-panel efs-pity"><div><div class="ef-caption"><span>RARE+ PITY</span><b>${fp.pityRare}/${p.rare}</b></div><div class="ef-progress ef-progress--xp ef-progress--thin"><div class="ef-progress__fill" style="width:${Math.min(100, (fp.pityRare / p.rare) * 100)}%"></div></div></div>
      <div><div class="ef-caption"><span>ULTRA PITY</span><b>${fp.pityUltra}/${p.ultra}</b></div><div class="ef-progress ef-progress--thin"><div class="ef-progress__fill" style="width:${Math.min(100, (fp.pityUltra / p.ultra) * 100)}%"></div></div></div>
      <div class="ef-caption" style="grid-column:1/-1;text-align:center">${fp.guaranteed ? `Guaranteed: your next Ultra Rare here is ${name}.` : '50/50: your next Ultra Rare here has a 50% chance to be the featured hero.'}</div></div>`;
  }

  function payFor(s: PlayerSave, n: 1 | 10): { mode: 'scroll' | 'currency'; ok: boolean } {
    const tier = tierOf();
    const have = counts(s)[tier];
    if (have >= n) return { mode: 'scroll', ok: true };
    const ok = tier === 'premium' ? s.currencies.diamonds >= SUMMON_COST.premium.diamonds * n : s.currencies.gold >= SUMMON_COST.standard.gold * n;
    return { mode: 'currency', ok };
  }

  function showHistory(hist: Hist[]): void {
    const b = h('ul', 'ef-list', hist.map((x) => { const d = heroes.find((y) => y.id === x.defId); return `<li class="ef-row" style="min-height:44px"><div class="ef-row__body"><div class="ef-row__title ef-text-${x.rarity}">${esc(d?.name ?? x.defId)}</div></div><div class="ef-row__end"><span class="ef-badge ef-badge--${x.rarity}">${RARITY_LABEL[x.rarity]}</span></div></li>`; }).join(''));
    ctx.modal(b, { title: 'Pull history', dismissable: true });
  }

  function requestPull(n: 1 | 10): void {
    if (busy) return;
    const s = ctx.getSave(), tier = tierOf();
    if (tab === 'featured' && !eventsView()?.bannerLive) { ctx.toast('Featured pulls are not open yet.', 'bad'); return; }
    const pay = payFor(s, n);
    if (!pay.ok) { ctx.toast(tier === 'premium' ? 'Not enough gems or scrolls. Visit the Shop.' : 'Not enough gold or scrolls.', 'bad'); return; }
    const costTxt = pay.mode === 'scroll' ? `${n} ${tier} scroll${n > 1 ? 's' : ''}` : tier === 'premium' ? `${fmt(SUMMON_COST.premium.diamonds * n)} gems` : `${fmt(SUMMON_COST.standard.gold * n)} gold`;
    const body = h('div', 'ef-col ef-gap-3');
    body.innerHTML = `<p class="ef-body">Summon x${n} from the ${tab === 'featured' ? 'Featured' : tier === 'premium' ? 'Premium' : 'Standard'} Rift for <b class="ef-gold-text">${costTxt}</b>?</p>
      <p class="ef-small ef-dim">${n === 10 ? 'Guarantees at least one Rare or better. ' : ''}Duplicates turn into shards.</p>`;
    const link = btn('See drop rates and pity rules', 'ef-btn--ghost ef-btn--sm ef-btn--block', () => showOddsModal(ctx));
    const acts = h('div', 'ef-modal__actions');
    let m: { close(): void } | null = null;
    acts.append(btn('Cancel', 'ef-btn--secondary', () => m?.close()), btn('Summon', 'ef-btn--primary', () => { m?.close(); void doPull(n, pay.mode); }));
    body.append(link, acts);
    m = ctx.modal(body, { title: 'Confirm summon', dismissable: true });
  }

  async function doPull(n: 1 | 10, mode: 'scroll' | 'currency'): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const fb = tab === 'featured' ? featured() : null;
      if (tab === 'featured' && !fb) throw new Error('The featured banner has ended.');
      const t = fb ? ctx.economy.featuredSummon(ctx.getSave(), fb, featuredHeroId(fb) ?? '', n, mode) : ctx.economy.summon(ctx.getSave(), tierOf(), n, mode);
      const pulls = normalizePulls(t.txn.result, heroes);
      ctx.update(() => t.save);
      const hist = [...pulls.map((p) => ({ defId: p.def.id, rarity: p.rarity, at: ctx.now() })).reverse(), ...loadHist(t.save.accountId)];
      saveHist(t.save.accountId, hist);
      await reveal(pulls);
    } catch (e) {
      ctx.toast(e instanceof Error ? e.message : 'Summon failed.', 'bad');
    } finally { busy = false; if (!timers.dead) render(); }
  }

  function reveal(pulls: Pull[]): Promise<void> {
    return new Promise((resolve) => {
      const ov = h('div', 'efs-ov'); overlay = ov;
      const one = pulls.length === 1;
      const w = one ? Math.min(190, Math.max(110, Math.round(innerHeight * 0.4))) : Math.max(58, Math.min(86, Math.floor((innerWidth - 40) / 10) - 6));
      const title = h('h2', 'ef-h1', 'The Rift answers...');
      const grid = h('div', `efs-grid ${one ? 'is-one' : 'is-ten'}`);
      const summary = h('div', 'efs-summary');
      const flips: { el: HTMLElement; p: Pull; up: boolean }[] = [];
      let skipped = false;
      pulls.forEach((p) => {
        const cell = h('div', 'efs-flip');
        cell.style.width = `${w}px`; cell.style.height = `${w * 1.4}px`;
        cell.innerHTML = `<div class="efs-back">${icon('summon', 48)}</div><div class="efs-face ${summonRevealClass(p.rarity)}">${heroCardHTML(p.def, { width: w, stars: 1, hideName: !one && false })}<span class="efs-tag ef-badge ${p.isNew ? 'ef-badge--new' : 'ef-badge--ok'}">${p.isNew ? 'NEW' : `+${p.shards} shards`}</span></div>`;
        const f = { el: cell, p, up: false };
        cell.addEventListener('click', () => flip(f));
        flips.push(f); grid.appendChild(cell);
      });
      const acts = h('div', 'efs-actions');
      const skip = btn('Skip all', 'ef-btn--secondary', () => { skipped = true; flips.forEach((f) => flip(f, true)); });
      const done = btn('Continue', 'ef-btn--primary ef-hidden', () => { ov.remove(); overlay = null; resolve(); });
      acts.append(skip, done);
      ov.append(title, grid, summary, acts);
      document.body.appendChild(ov); sfx('summon');
      function flip(f: { el: HTMLElement; p: Pull; up: boolean }, instant = false): void {
        if (f.up) return;
        f.up = true; f.el.classList.add('is-up');
        if (!instant) sfx(f.p.rarity === 'ultra_rare' ? 'flipUltra' : f.p.rarity === 'rare' ? 'flipRare' : 'summon');
        if (f.p.rarity === 'ultra_rare' && !instant) { const bu = h('div', 'efs-burst'); ov.appendChild(bu); ov.classList.add('is-ultra'); timers.timeout(() => bu.remove(), 2300); }
        else if (f.p.rarity === 'ultra_rare' && !ov.querySelector('.efs-burst')) { const bu = h('div', 'efs-burst'); ov.appendChild(bu); timers.timeout(() => bu.remove(), 2300); }
        if (flips.every((x) => x.up)) {
          title.textContent = pulls.length === 1 ? pulls[0].def.name : 'Echoes bound!';
          const newN = pulls.filter((p) => p.isNew).length, sh = pulls.reduce((a, p) => a + p.shards, 0);
          summary.textContent = `${newN} new hero${newN === 1 ? '' : 'es'}${sh ? `, +${fmt(sh)} shards from duplicates` : ''}`;
          skip.classList.add('ef-hidden'); done.classList.remove('ef-hidden');
        }
      }
      (async () => {
        await timers.sleep(700);
        for (const f of flips) {
          if (skipped || timers.dead) return;
          flip(f);
          await timers.sleep(f.p.rarity === 'ultra_rare' ? 1700 : f.p.rarity === 'rare' ? 800 : 480);
        }
      })();
    });
  }

  render();
  if (cloud) void refreshEvents(cloud, ctx.now()).then(() => { if (!timers.dead) render(); });
  return { el: root, destroy: () => { timers.clear(); overlay?.remove(); } };
};
