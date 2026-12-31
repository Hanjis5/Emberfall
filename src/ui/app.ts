// App shell: top currency bar, content area with route transitions, bottom tab bar, toasts, modals,
// AppContext implementation, autosave, daily reset, error boundary.
import type { PlayerSave } from '../core/types';
import type { Session } from '../services/auth';
import type { SaveService } from '../services/save';
import type { PurchaseProvider, ReceiptVerifier } from '../services/purchases';
import type { AuthService } from '../services/auth';
import { regenEnergy, msToNextEnergy, energyCap, syncQuests } from '../engine/rewards';
import { CONFIG } from '../core/config';
import { mergeMail, unreadCount } from '../engine/mail';
import { diffProtected } from '../engine/ledgerGuard';
import { startFpsMeter } from './fpsMeter';
import { startCoach } from './coach';
import type { CloudService } from '../services/remote/cloud';
import type { TxnHistory } from '../services/history';
import { bookkeep as sharedBookkeep, dailyIdsOf } from '../engine/bookkeep';
import { isUnlocked, LOCK_HINT, routeFeature, unlockedSet } from '../engine/ftue';
import type { MailProvider } from '../services/mail';
import type { PromoProvider } from '../services/promo';
import { openEnergyRefill } from './screens/shared/energyRefill';
import { icon, type UiIcon } from '../art/icons';
import type { Clock } from '../core/clock';
import type { EconomyService } from '../core/economy';
import type { ContentPack } from '../core/content';
import type { AppContext, Route, Screen } from './context';
import { screenRegistry } from './screens/registry';
import { music, sfx } from './audio';
import { applyDailyLogin, claimableCount, esc, fmtCompact, fmtCountdown, fmtNum, h, loadUiSettings, saveUiSettings } from './util';

export interface AdminStateShape { godMode: boolean; speedMultiplier: number; infiniteEnergy: boolean; skipBattles: boolean }
/** Subset of GameServices (src/services/bootstrap.ts) that the shell needs. */
export interface Services { googleSignIn?: import('../services/googleSignIn').GoogleSignInService; contentCheck?: Promise<import('../services/content').ServerContentCheck> | null; history?: (accountId: string) => TxnHistory; cloud?: CloudService | null; mail: MailProvider; promos: PromoProvider; purchaseProvider: PurchaseProvider; verifier: ReceiptVerifier; clock: Clock; auth: AuthService; saves: SaveService; economy: EconomyService; content: ContentPack; newSeed(kind: string): number; bindSave(getSave: () => PlayerSave | null): void }

/** AppContext plus shell-only capabilities used by settings/admin/login flows. */
export interface ShellContext extends AppContext {
  services: Services;
  setSession(s: Session): void;
  replaceSave(s: PlayerSave): void;
  saveNow(): Promise<void>;
  logout(): Promise<void>;
  /** Tear the shell down without touching auth (after account deletion). */
  leave(): void;
  currentRoute(): Route;
}

export interface ShellOptions {
  root: HTMLElement;
  session: Session;
  save: PlayerSave;
  services: Services;
  adminState: AdminStateShape;
  /** Called after logout / account deletion so the caller can show the login screen. */
  onExit: () => void;
}

const TABS: { route: Route; label: string; icon: UiIcon }[] = [
  { route: 'hearth', label: 'Camp', icon: 'camp' },
  { route: 'heroes', label: 'Heroes', icon: 'heroes' },
  { route: 'campaign', label: 'Realm', icon: 'map' },
  { route: 'summon', label: 'Summon', icon: 'summon' },
  { route: 'shop', label: 'Shop', icon: 'shop' },
];
const ADMIN_ON = typeof __ADMIN_BUILD__ !== 'undefined' && __ADMIN_BUILD__;
const IMMERSIVE: Route[] = ['battle', 'squad'];
const TAB_FOR: Partial<Record<Route, Route>> = { quests: 'hearth', battle: 'campaign', squad: 'heroes', inbox: 'hearth', arena: 'hearth', events: 'hearth', bossrush: 'hearth' };

export function mountShell(opts: ShellOptions): { destroy(): void } {
  const { root, services } = opts;
  let session = opts.session;
  let save = opts.save;
  let route: Route = 'hearth';
  let params: Record<string, string> = {};
  let screen: Screen | null = null;
  let destroyed = false;
  let navToken = 0;
  const now = () => services.clock.now();
  const quests = services.content.quests;
  const DAILY_IDS = dailyIdsOf(quests);

  // ----- bookkeeping
  services.bindSave(() => save);
  const bookkeep = (s: PlayerSave): PlayerSave => sharedBookkeep(s, now(), quests);
  save = bookkeep(applyDailyLogin(save, now(), DAILY_IDS));

  // Debounced autosave (service-layer SaveService does the actual write).
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const writeSave = async () => {
    saveTimer = null;
    try { await services.saves.save(save.accountId, save); } catch (e) { toast(`Autosave failed: ${(e as Error).message ?? e}`, 'bad'); }
  };
  const autosaver = {
    schedule() { if (saveTimer) clearTimeout(saveTimer); saveTimer = setTimeout(() => void writeSave(), 1500); },
    async flush() { if (saveTimer) { clearTimeout(saveTimer); await writeSave(); } },
    cancel() { if (saveTimer) clearTimeout(saveTimer); saveTimer = null; },
  };
  autosaver.schedule();

  // ----- DOM skeleton
  root.innerHTML = '';
  const app = h('div', 'ef-app');
  const topbar = h('header', 'ef-topbar');
  const content = h('main', 'ef-content');
  const tabbar = h('nav', 'ef-tabbar');
  const toastHost = h('div', 'ef-toast-host');
  app.append(topbar, content, tabbar);
  root.append(app, toastHost);
  const stopFps = CONFIG.testBuild ? startFpsMeter(root) : null;
  tabbar.setAttribute('aria-label', 'Main navigation');

  // ----- top bar
  topbar.innerHTML =
    `<div class="ef-currency" data-cur="gold" title="Gold"><span class="ef-currency__icon">${icon('gold', 26)}</span><span class="ef-currency__value" data-v="gold"></span><button class="ef-currency__plus" data-go="shop" aria-label="Get gold">+</button></div>` +
    `<div class="ef-currency ef-currency--gem" data-cur="gem" title="Gems"><span class="ef-currency__icon">${icon('gem', 26)}</span><span class="ef-currency__value" data-v="gem"></span><button class="ef-currency__plus" data-go="shop" aria-label="Get gems">+</button></div>` +
    `<div class="ef-currency ef-currency--energy" data-cur="energy" title="Energy"><span class="ef-currency__icon">${icon('energy', 26)}</span><span class="ef-currency__value" data-v="energy"></span><span class="ef-currency__sub" data-v="regen"></span><button class="ef-currency__plus" data-refill aria-label="Refill energy">+</button></div>` +
    `<div class="ef-topbar__tools"></div>`;
  const tools = topbar.querySelector<HTMLElement>('.ef-topbar__tools')!;
  const q = <T extends HTMLElement>(sel: string) => topbar.querySelector<T>(sel)!;
  const vGold = q('[data-v=gold]'), vGem = q('[data-v=gem]'), vEnergy = q('[data-v=energy]'), vRegen = q('[data-v=regen]');
  q('[data-cur=energy]').addEventListener('click', () => openEnergyRefill(ctx));
  topbar.querySelectorAll<HTMLElement>('[data-go]').forEach((b) => b.addEventListener('click', () => ctx.navigate(b.dataset.go as Route)));

  const toolBtn = (ic: UiIcon, label: string, r: Route, cls = '') => {
    const b = h('button', `ef-topbar__btn ${cls}`, icon(ic, 22));
    b.type = 'button'; b.setAttribute('aria-label', label); b.title = label;
    b.addEventListener('click', () => ctx.navigate(r));
    return b;
  };
  const settingsBtn = toolBtn('settings', 'Settings', 'settings');
  const mailBtn = toolBtn('mail', 'Inbox', 'inbox');
  const mailBadge = h('span', 'ef-topbar__badge ef-hidden');
  mailBtn.append(mailBadge);
  const cloud = services.cloud ?? null;
  const cloudPill = h('button', 'ef-cloudpill ef-hidden'); cloudPill.type = 'button';
  cloudPill.addEventListener('click', () => ctx.navigate('settings'));
  tools.append(...(cloud ? [cloudPill] : []), mailBtn, settingsBtn);
  // Role is re-checked by src/admin in every cheat call; this is only visibility.
  if (ADMIN_ON && session.role === 'admin') tools.prepend(toolBtn('admin', 'Admin panel', 'admin', 'ef-topbar__btn--admin'));

  let lastCur = '';
  function renderTopbar(): void {
    const cap = energyCap(save);
    const e = regenEnergy(save.energy, now(), cap);
    vGold.textContent = fmtCompact(save.currencies.gold);
    vGem.textContent = fmtCompact(save.currencies.diamonds);
    const over = e.value > cap;
    vEnergy.textContent = `${opts.adminState.infiniteEnergy && session.role === 'admin' ? '∞' : e.value}/${cap}`;
    vEnergy.classList.toggle('is-over', over);
    const eCur = q('[data-cur=energy]');
    eCur.classList.toggle('is-over', over);
    eCur.title = over ? `Energy (${e.value}/${cap} — bonus overflow; regen paused until below ${cap})` : `Energy (${e.value}/${cap})`;
    const unread = unreadCount(save, now());
    mailBadge.textContent = unread > 9 ? '9+' : String(unread);
    mailBadge.classList.toggle('ef-hidden', unread === 0);
    mailBtn.classList.toggle('ef-hidden', !isUnlocked(save, 'inbox'));
    vRegen.textContent = over ? 'OVER' : e.value >= cap ? '' : fmtCountdown(msToNextEnergy(save.energy, now(), cap));
    const sig = `${save.currencies.gold}|${save.currencies.diamonds}`;
    if (sig !== lastCur) {
      if (lastCur) for (const el of [vGold, vGem]) { el.classList.remove('ef-pop-in'); void el.offsetWidth; el.classList.add('ef-pop-in'); }
      lastCur = sig;
    }
  }

  // ----- tab bar
  function renderTabbar(): void {
    const activeRoute = TAB_FOR[route] ?? route;
    const claim = claimableCount(save, quests);
    tabbar.innerHTML = '';
    for (const t of TABS) {
      const feat = routeFeature(t.route), locked = feat !== null && !isUnlocked(save, feat);
      const b = h('button', `ef-tab${t.route === activeRoute ? ' is-active' : ''}${locked ? ' is-locked' : ''}`);
      b.type = 'button'; b.dataset.coachTab = t.route;
      b.innerHTML = `<span class="ef-tab__icon">${icon(t.icon, 28)}</span><span class="ef-tab__label">${t.label}</span>` +
        (t.route === 'hearth' && claim > 0 && isUnlocked(save, 'quests') ? '<span class="ef-tab__dot"></span>' : '') + (locked ? `<span class="ef-tab__lock">${icon('lock', 14)}</span>` : '');
      if (t.route === activeRoute) b.setAttribute('aria-current', 'page');
      b.addEventListener('click', () => { if (route !== t.route) ctx.navigate(t.route); });
      tabbar.append(b);
    }
  }

  function chrome(): void {
    const immersive = IMMERSIVE.includes(route);
    topbar.classList.toggle('ef-hidden', immersive);
    tabbar.classList.toggle('ef-hidden', immersive);
    renderTopbar();
    renderTabbar();
  }

  // ----- toast / modal
  function toast(message: string, kind: 'info' | 'good' | 'bad' = 'info'): void {
    const t = h('div', `ef-toast${kind === 'good' ? ' ef-toast--ok' : kind === 'bad' ? ' ef-toast--err' : ''}`);
    t.setAttribute('role', 'status');
    t.textContent = message;
    toastHost.append(t);
    while (toastHost.children.length > 3) toastHost.firstElementChild?.remove();
    setTimeout(() => {
      t.style.transition = 'opacity .3s, transform .3s'; t.style.opacity = '0'; t.style.transform = 'translateY(-8px)';
      setTimeout(() => t.remove(), 320);
    }, 2600);
  }

  const modalStack: HTMLElement[] = [];
  function modal(contentEl: HTMLElement, o: { title?: string; dismissable?: boolean } = {}): { close(): void } {
    if (o.title && /claimed/i.test(o.title)) sfx('claim');
    const dismissable = o.dismissable !== false;
    const back = h('div', 'ef-modal-backdrop ef-fade-in');
    const box = h('div', 'ef-modal ef-pop-in');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    if (o.title) box.append(h('h2', 'ef-modal__title', esc(o.title)));
    const body = h('div', 'ef-modal__body');
    body.append(contentEl);
    box.append(body);
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      const i = modalStack.indexOf(back); if (i >= 0) modalStack.splice(i, 1);
      back.style.transition = 'opacity .16s'; back.style.opacity = '0';
      setTimeout(() => back.remove(), 170);
    };
    if (dismissable) {
      const x = h('button', 'ef-modal__close', icon('close', 16));
      x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.addEventListener('click', close);
      box.append(x);
      back.addEventListener('pointerdown', (ev) => { if (ev.target === back) close(); });
    }
    back.append(box);
    modalStack.push(back);
    document.body.append(back);
    return { close };
  }
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && modalStack.length) modalStack[modalStack.length - 1].querySelector<HTMLButtonElement>('.ef-modal__close')?.click();
  };
  document.addEventListener('keydown', onKey);

  // ----- routing
  function errorScreen(err: unknown): Screen {
    console.error(err);
    const el = h('div', 'ef-screen ef-error');
    el.innerHTML = `<div class="ef-panel ef-panel--glow ef-error__card ef-pop-in"><div class="ef-error__moth">${icon('summon', 48)}</div>` +
      `<h2 class="ef-h2">The lantern flickered</h2><p class="ef-small ef-dim">Something went wrong drawing this page. Your progress is safe.</p>` +
      `<pre class="ef-error__msg">${esc(String((err as Error)?.message ?? err)).slice(0, 240)}</pre>` +
      `<div class="ef-flex ef-gap-2"><button class="ef-btn ef-btn--primary ef-grow" data-act="home">Back to Camp</button><button class="ef-btn ef-btn--secondary ef-grow" data-act="reload">Reload</button></div></div>`;
    el.querySelector('[data-act=home]')!.addEventListener('click', () => ctx.navigate('hearth'));
    el.querySelector('[data-act=reload]')!.addEventListener('click', () => { void autosaver.flush().finally(() => location.reload()); });
    return { el };
  }

  function mountRoute(): void {
    const token = ++navToken;
    try { screen?.destroy?.(); } catch (e) { console.error(e); }
    content.innerHTML = '';
    let s: Screen;
    try { s = screenRegistry[route](ctx); } catch (e) { s = errorScreen(e); }
    if (token !== navToken) return;
    screen = s;
    let el = s.el;
    if (!el.classList.contains('ef-screen') && !el.classList.contains('ef-screen--bleed')) {
      const wrap = h('div', route === 'battle' || route === 'squad' ? 'ef-screen ef-screen--bleed' : 'ef-screen');
      wrap.append(el); el = wrap;
    }
    el.classList.add('ef-route-in');
    content.append(el);
    if (route !== 'battle') music(route === 'campaign' ? 'map' : 'camp');
    chrome();
  }

  const pendingToasts: string[] = [];
  function navigate(r: Route, p: Record<string, string> = {}): void {
    if (destroyed) return;
    if (r === 'admin' && !ADMIN_ON) r = 'hearth';
    const feat = routeFeature(r);
    if (feat && !isUnlocked(save, feat)) { toast(LOCK_HINT[feat]); return; }
    route = r; params = p;
    if (r === 'inbox') void syncMail();
    mountRoute();
    if (r !== 'battle' && pendingToasts.length) { const q = pendingToasts.splice(0); window.setTimeout(() => q.forEach((m) => toast(m, 'good')), 500); }
  }

  // ----- cloud save (online builds only): push on stage clear / summon / boss result and on app close; never blocks play
  const CLOUD_KINDS = new Set(['stage_clear', 'summon', 'sweep', 'boss_settle', 'calendar_claim', 'wheel_collect', 'wheel_spin', 'merchant_buy', 'lantern_claim', 'cinder_buy', 'featured_summon', 'bossrush_claim']);
  let cloudDirty = false, cloudTimer: ReturnType<typeof setTimeout> | null = null;
  const CLOUD_TEXT: Record<string, string> = { saved: 'Saved', saving: 'Saving', offline: 'Offline', error: 'Not saved', idle: 'Saved' };
  function renderCloud(): void {
    const on = !!cloud?.session;
    cloudPill.classList.toggle('ef-hidden', !on);
    if (!on) return;
    const st = cloudDirty && cloud!.status === 'saved' ? 'saving' : cloud!.status;
    cloudPill.textContent = CLOUD_TEXT[st] ?? 'Saved';
    cloudPill.dataset.state = st;
    cloudPill.title = st === 'offline' ? 'Offline: your progress is safe on this device and will upload when the connection returns.' : 'Cloud save';
  }
  async function pushCloud(keepalive = false): Promise<void> {
    if (!cloud?.session || !cloudDirty) return;
    cloudDirty = false;
    const r = await cloud.push(save, { keepalive });
    if (destroyed) return;
    if (r.kind === 'offline' || r.kind === 'error') cloudDirty = true;
    if (r.kind === 'remote_won') {
      ctx.replaceSave(r.save);
      toast('Another device had played further, so its progress was loaded.', 'info');
    } else if (r.kind === 'corrected') {
      ctx.replaceSave(r.save);
      toast('Your save did not match the server\'s record, so the server\'s version was loaded.', 'bad');
    }
    renderCloud();
  }
  function scheduleCloud(delay = 2500): void {
    if (!cloud?.session) return;
    cloudDirty = true; renderCloud();
    if (cloudTimer) clearTimeout(cloudTimer);
    cloudTimer = setTimeout(() => { cloudTimer = null; void pushCloud(); }, delay);
  }
  const unCloud = cloud?.onChange(renderCloud);
  // Online builds: the server replays with its own content pack. An app too old for it is told to update (once, at start).
  void services.contentCheck?.then((c) => { if (!destroyed && c.kind === 'update_required') toast(c.message, 'bad'); });
  const cloudRetry = cloud ? setInterval(() => { if (cloudDirty && !cloudTimer) void pushCloud(); }, 60_000) : null;
  const onOnline = () => { if (cloudDirty) void pushCloud(); };
  window.addEventListener('online', onOnline);
  renderCloud();
  // Opening the app with a cloud session: take the cloud save if another device got further, else upload ours.
  async function syncDown(): Promise<void> {
    if (!cloud?.session) return;
    try {
      const c = await cloud.pull();
      if (destroyed || !c) return;
      const remote = cloud.fromCloud(c.save, save.accountId);
      if (remote.rngNonce > save.rngNonce || (remote.rngNonce === save.rngNonce && diffProtected(remote, save).length)) { ctx.replaceSave(remote); toast('Loaded your newer cloud save.', 'good'); }
      else if (save.rngNonce > remote.rngNonce || (await cloud.outbox()).length) scheduleCloud(500);
      else { cloudDirty = false; renderCloud(); }
    } catch { cloudDirty = true; renderCloud(); }
  }

  // ----- context
  const ctx: ShellContext = {
    get session() { return session; },
    get params() { return params; },
    services,
    adminState: opts.adminState,
    clock: services.clock,
    content: services.content,
    economy: services.economy,
    saves: services.saves,
    purchaseProvider: services.purchaseProvider,
    verifier: services.verifier,
    newSeed: (k) => services.newSeed(k),
    now,
    getSave: () => save,
    update(fn) {
      const had = new Set(unlockedSet(save));
      const nonceBefore = save.rngNonce;
      try { save = bookkeep(fn(save)); } catch (e) { toast(`Update failed: ${(e as Error).message}`, 'bad'); console.error(e); return; }
      for (const f of unlockedSet(save)) if (!had.has(f) && save.flags.ftue && !save.flags.ftue.skipped) { sfx('unlock'); const msg = `${f === 'quests' ? 'Daily Quests' : f[0]!.toUpperCase() + f.slice(1)} unlocked!`; if (route === 'battle') pendingToasts.push(msg); else toast(msg, 'good'); }
      autosaver.schedule();
      if (save.rngNonce !== nonceBefore) void services.history?.(save.accountId).append(save.ledger.filter((t) => t.nonce >= nonceBefore));   // the complete history, from the first txn
      if (save.rngNonce !== nonceBefore && cloud?.session) {
        const added = save.ledger.filter((t) => t.nonce >= nonceBefore);
        void cloud.noteTxns(added);                                     // the server replays these; everything else just waits for the next push
        if (added.some((t) => CLOUD_KINDS.has(t.kind))) scheduleCloud(); else { cloudDirty = true; renderCloud(); }
      }
      chrome();
    },
    navigate,
    toast,
    modal,
    setSession(s) { session = s; },
    replaceSave(s) { save = bookkeep(applyDailyLogin(s, now(), DAILY_IDS)); autosaver.schedule(); mountRoute(); },
    async saveNow() { autosaver.cancel(); await services.saves.save(save.accountId, save); },
    async logout() { await this.saveNow().catch(() => undefined); await pushCloud().catch(() => undefined); await services.auth.logout(); exit(); },
    leave: () => exit(),
    currentRoute: () => route,
  };

  // ----- mail delivery (provider only fetches; claiming goes through the economy)
  async function syncMail(): Promise<void> {
    try {
      const msgs = await services.mail.fetch(save.accountId, now());
      if (destroyed) return;
      const next = mergeMail(save, msgs, now());
      if (next !== save) { save = bookkeep(next); autosaver.schedule(); chrome(); if (route === 'inbox') mountRoute(); }
    } catch (e) { console.warn('mail sync failed', e); }
  }
  void syncMail();
  void syncDown();
  const mailTimer = setInterval(() => void syncMail(), 5 * 60_000);

  // ----- timers & lifecycle
  const secondTimer = setInterval(renderTopbar, 1000);
  const minuteTimer = setInterval(() => {
    const next = applyDailyLogin(save, now(), DAILY_IDS);
    if (next !== save) { save = bookkeep(next); autosaver.schedule(); chrome(); if (route === 'hearth' || route === 'quests') mountRoute(); }
  }, 60_000);
  const flush = () => { void pushCloud(true); void autosaver.flush(); };
  const onVis = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', flush);
  const onErr = (ev: ErrorEvent | PromiseRejectionEvent) => {
    const e = 'reason' in ev ? ev.reason : ev.error;
    console.error(e);
    toast(`Unexpected error: ${(e as Error)?.message ?? 'unknown'}`, 'bad');
  };
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onErr);

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    clearInterval(secondTimer); clearInterval(minuteTimer); clearInterval(mailTimer); if (cloudRetry) clearInterval(cloudRetry); if (cloudTimer) clearTimeout(cloudTimer); unCloud?.(); window.removeEventListener('online', onOnline); stopFps?.(); stopCoach?.();
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('error', onErr);
    window.removeEventListener('unhandledrejection', onErr);
    try { screen?.destroy?.(); } catch { /* ignore */ }
    modalStack.splice(0).forEach((m) => m.remove());
    autosaver.cancel();
    root.innerHTML = '';
  }
  function exit(): void { destroy(); opts.onExit(); }

  saveUiSettings(loadUiSettings());
  const stopCoach = (save.flags.ftue ? !save.flags.ftue.skipped && (save.flags.ftue.step !== 'done' || !save.progress.clearedStages['c1s2']) : !!save.progress.clearedStages['c1s1'] && !save.progress.clearedStages['c1s2']) ? startCoach({ getSave: () => save, getRoute: () => route, skip: () => { try { const r = services.economy.skipTutorial(save); ctx.update(() => r.save); toast('Tutorial skipped. Everything is unlocked.'); } catch { /* already skipped */ } } }) : null;
  navigate('hearth');
  return { destroy };
}
