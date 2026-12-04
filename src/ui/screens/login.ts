// Title / login screen (shown before the shell exists) + first-run starter squad & intro dialogue.
import type { PlayerSave } from '../../core/types';
import { AuthError, type Session } from '../../services/auth';
import { newSave } from '../../engine/rewards';
import { hashSeed, mulberry32 } from '../../core/rng';
import { prologue } from '../../data/story';
import { sfx } from '../audio';
import { heroCardHTML } from '../../art/frames';
import type { Services } from '../app';
import { button, esc, h, pickStarterSquad, validateCredentials } from '../util';

export interface LoginOptions {
  root: HTMLElement;
  services: Services;
  onDone(session: Session, save: PlayerSave): void;
  notice?: string;
}

const ADMIN_HINT = (() => {
  try { return !!(import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ADMIN_BOOTSTRAP_PASSWORD; } catch { return false; }
})();

export function lanternSceneSVG(): string {
  let stars = '';
  for (let i = 0; i < 38; i++) {
    const x = (i * 97 + 31) % 390, y = (i * 61 + 17) % 360, r = 0.6 + ((i * 7) % 10) / 10;
    stars += `<circle cx="${x}" cy="${y}" r="${r}" fill="#ffe9b8" class="ef-twinkle" style="animation-delay:${(i % 9) * 0.37}s"/>`;
  }
  let embers = '';
  for (let i = 0; i < 9; i++) embers += `<circle cx="${150 + i * 11}" cy="${450 - (i % 3) * 8}" r="${1.6 + (i % 3) * 0.6}" fill="#ffb347" class="ef-ember" style="--dx:${(i - 4) * 9}px;--dy:-${120 + i * 14}px;animation-delay:${i * 0.55}s"/>`;
  return `<svg class="ef-scene" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <radialGradient id="lg-glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ffd27a" stop-opacity=".95"/><stop offset=".35" stop-color="#ff8a3d" stop-opacity=".45"/><stop offset="1" stop-color="#ff5a1f" stop-opacity="0"/></radialGradient>
    <linearGradient id="lg-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050913"/><stop offset=".55" stop-color="#10223d"/><stop offset="1" stop-color="#2a2a3c"/></linearGradient>
    <linearGradient id="lg-hill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1a2a"/><stop offset="1" stop-color="#05080f"/></linearGradient>
  </defs>
  <rect width="390" height="844" fill="url(#lg-sky)"/>
  ${stars}
  <path d="M0 560C60 520 110 540 170 505C240 465 300 520 390 480V844H0Z" fill="#0b1626" opacity=".9"/>
  <path d="M0 640C80 600 130 630 200 600C270 570 330 620 390 590V844H0Z" fill="url(#lg-hill)"/>
  <g transform="translate(195 120)"><g class="ef-swing" style="transform-origin:0 0;transform-box:view-box">
    <path d="M0 0V150" stroke="#0b0710" stroke-width="3"/>
    <circle cx="0" cy="250" r="140" fill="url(#lg-glow)" class="ef-glow-pulse"/>
    <path d="M-20 160H20L26 172H-26Z" fill="#3a2c1a" stroke="#0b0710" stroke-width="3" stroke-linejoin="round"/>
    <path d="M-8 150A8 8 0 0 1 8 150" fill="none" stroke="#0b0710" stroke-width="3"/>
    <path d="M-26 172H26L36 262C36 282 20 292 0 292C-20 292 -36 282 -36 262Z" fill="#ffb347" fill-opacity=".28" stroke="#0b0710" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M0 196C14 222 24 232 24 250C24 266 13 274 0 274C-13 274 -24 266 -24 250C-24 232 -10 224 0 196Z" fill="#ff8a3d" class="ef-flame-sway"/>
    <path d="M0 224C8 238 13 244 13 254C13 263 7 268 0 268C-7 268 -13 263 -13 254C-13 244 -5 240 0 224Z" fill="#fff0a0" class="ef-flame-sway ef-flame-sway--b"/>
    <path d="M-30 292H30L26 304H-26Z" fill="#3a2c1a" stroke="#0b0710" stroke-width="3" stroke-linejoin="round"/>
    <path d="M-16 176L-20 285M0 176V285M16 176L20 285" stroke="#0b0710" stroke-width="2" opacity=".55"/>
  </g></g>
  <g class="ef-flutter" transform="translate(262 402)"><ellipse cx="-9" cy="-2" rx="11" ry="6" fill="#c8e6ff" opacity=".85" transform="rotate(-24 -9 -2)"/><ellipse cx="9" cy="-2" rx="11" ry="6" fill="#c8e6ff" opacity=".85" transform="rotate(24 9 -2)"/><ellipse cx="0" cy="2" rx="3" ry="7" fill="#2a2338" stroke="#0b0710" stroke-width="1.5"/><circle cx="-1.6" cy="-3" r="1" fill="#ffe08a"/><circle cx="1.6" cy="-3" r="1" fill="#ffe08a"/></g>
  ${embers}
  </svg>`;
}

function field(label: string, type: string, name: string, ac: string, ph = ''): HTMLLabelElement {
  const l = h('label', 'ef-field');
  l.innerHTML = `<span class="ef-label">${label}</span><input class="ef-input" type="${type}" name="${name}" autocomplete="${ac}" placeholder="${ph}" autocapitalize="none" spellcheck="false"/>`;
  return l;
}

export function mountLogin(opts: LoginOptions): void {
  const { root, services } = opts;
  root.innerHTML = '';
  const wrap = h('div', 'ef-login');
  const scene = h('div', 'ef-login__scene', lanternSceneSVG());
  const ui = h('div', 'ef-login__ui');
  wrap.append(scene, ui);
  root.append(wrap);

  const title = (compact: boolean) =>
    `<div class="ef-login__head ${compact ? 'is-compact' : ''}"><div class="ef-login__kicker">The Lantern-Bearer's Tale</div><h1 class="ef-display ef-login__title">Emberfall<br/>Chronicles</h1></div>`;

  const showMenu = (notice = opts.notice) => {
    ui.innerHTML = title(false);
    const card = h('div', 'ef-login__menu ef-slide-up');
    if (notice) card.append(h('div', 'ef-form-note', esc(notice)));
    card.append(
      button('Create account', 'ef-btn--primary ef-btn--lg ef-btn--block', () => showForm('register')),
      button('Log in', 'ef-btn--secondary ef-btn--block', () => showForm('login')),
      button('Play as guest', 'ef-btn--ghost ef-btn--block', (b) => void run(b, () => services.auth.loginAsGuest())),
    );
    card.append(h('p', 'ef-caption ef-login__fine', 'Guests can upgrade to a full account later in Settings. Progress is stored on this device.'));
    if (ADMIN_HINT) card.append(h('p', 'ef-caption ef-login__fine', 'Admin login enabled for this build: use the username "admin".'));
    ui.append(card);
  };

  const showForm = (mode: 'register' | 'login') => {
    ui.innerHTML = title(true);
    const card = h('form', 'ef-panel ef-login__form ef-slide-up');
    card.noValidate = true;
    card.append(h('h2', 'ef-panel__title', mode === 'register' ? 'Create your account' : 'Welcome back'));
    const u = field('Username', 'text', 'username', 'username', '3-20 letters, digits, _');
    const p = field('Password', 'password', 'password', mode === 'register' ? 'new-password' : 'current-password', mode === 'register' ? '8+ chars, a letter and a digit' : '');
    const c = field('Confirm password', 'password', 'confirm', 'new-password');
    card.append(u, p);
    if (mode === 'register') card.append(c);
    const err = h('div', 'ef-form-error'); err.setAttribute('role', 'alert');
    card.append(err);
    const submit = button(mode === 'register' ? 'Begin the journey' : 'Log in', 'ef-btn--primary ef-btn--block', () => card.requestSubmit());
    submit.type = 'submit';
    const back = button('Back', 'ef-btn--ghost ef-btn--sm', () => showMenu());
    const backRow = h('div', 'ef-center'); backRow.append(back);
    card.append(submit, backRow);
    const val = (el: HTMLElement) => el.querySelector('input')!.value;
    card.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = val(u).trim(), pw = val(p);
      const bad = mode === 'register'
        ? validateCredentials(name, pw, val(c))
        : (!name ? 'Enter your username.' : !pw ? 'Enter your password.' : null);
      if (bad) { err.textContent = bad; card.classList.remove('ef-shake'); void card.offsetWidth; card.classList.add('ef-shake'); return; }
      err.textContent = '';
      void run(submit, () => (mode === 'register' ? services.auth.register(name, pw) : services.auth.login(name, pw)), err, card);
    });
    ui.append(card);
    u.querySelector('input')!.focus();
  };

  async function run(btn: HTMLButtonElement, act: () => Promise<Session>, err?: HTMLElement, card?: HTMLElement): Promise<void> {
    btn.classList.add('is-busy');
    try {
      const session = await act();
      const existing = await services.saves.load(session.accountId).catch(() => null);
      if (existing) { opts.onDone(session, existing); return; }
      await firstRun(session);
    } catch (e) {
      btn.classList.remove('is-busy');
      const msg = e instanceof AuthError
        ? (e.code === 'locked' && e.retryAfterMs ? `Too many attempts. Try again in ${Math.ceil(e.retryAfterMs / 1000)}s.` : e.message)
        : `Something went wrong: ${(e as Error).message}`;
      if (err) { err.textContent = msg; card?.classList.remove('ef-shake'); void card?.offsetWidth; card?.classList.add('ef-shake'); }
      else showMenu(msg);
    }
  }

  async function firstRun(session: Session): Promise<void> {
    const ids = pickStarterSquad(services.content.heroes, mulberry32(hashSeed(session.accountId, 'starter')));
    let save = newSave(session.accountId, session.username, services.clock.now(), ids);
    await services.saves.save(session.accountId, save);
    const lines = prologue;
    let i = 0;
    const stage = h('div', 'ef-intro ef-fade-in');
    ui.innerHTML = '';
    ui.append(stage);
    const renderLine = () => {
      if (i >= lines.length) return renderSquad();
      stage.innerHTML = `<div class="ef-intro__moth ef-bob">${mothSVG()}</div><div class="ef-panel ef-panel--glow ef-intro__bubble ef-pop-in"><div class="ef-label ef-gold-text">${i === 0 ? 'Prologue' : 'Wick the lantern-moth'}</div><p class="ef-intro__text">${esc(lines[i])}</p><div class="ef-caption">Tap to continue</div></div>`;
      const t0 = performance.now();
      stage.onclick = () => { if (performance.now() - t0 < 350) return; i++; renderLine(); };
      const skip = button('Skip', 'ef-btn--ghost ef-btn--sm ef-intro__skip', () => { i = lines.length; renderLine(); });
      skip.addEventListener('click', (e) => e.stopPropagation());
      stage.append(skip);
    };
    const renderName = () => {
      stage.onclick = null;
      stage.innerHTML = `<div class="ef-intro__moth ef-bob">${mothSVG()}</div><div class="ef-panel ef-panel--glow ef-intro__bubble ef-pop-in"><div class="ef-label ef-gold-text">Wick the lantern-moth</div><p class="ef-intro__text">What shall the lanterns call you, Lantern-Bearer?</p><input class="ef-input" data-name maxlength="16" autocomplete="off" autocapitalize="words" spellcheck="false" placeholder="Your name" value="${session.guest ? 'Mira' : esc(session.username.slice(0, 16))}" style="width:100%;min-height:44px;margin-top:6px;border-radius:10px;background:#0d1628;color:#fff;border:1px solid var(--ef-line);padding:0 12px;font-size:16px"/><div class="ef-caption" data-nerr style="min-height:16px;color:var(--ef-warn)"></div></div>`;
      const input = stage.querySelector<HTMLInputElement>('[data-name]')!;
      const go = () => {
        const name = input.value.trim().replace(/\s+/g, ' ');
        if (name.length < 2 || !/^[\p{L}\p{N} '_-]+$/u.test(name)) { stage.querySelector('[data-nerr]')!.textContent = 'Use 2 to 16 letters or numbers.'; return; }
        save = { ...save, displayName: name };
        void services.saves.save(session.accountId, save).then(() => { i = 0; renderLine(); });
      };
      stage.append(button('Continue', 'ef-btn--primary ef-btn--block', go));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      input.focus(); input.select();
    };
    const renderSquad = () => {
      stage.onclick = null;
      const cards = save.squad.map((uid) => save.heroes.find((x) => x.uid === uid)!).map((inst) => {
        const d = services.content.heroes.find((x) => x.id === inst.defId)!;
        return `<div class="ef-intro__hero ef-pop-in">${heroCardHTML(d, { width: 82, level: inst.level, stars: inst.stars })}<div class="ef-caption">${d.role}</div></div>`;
      });
      stage.innerHTML = `<h2 class="ef-h1 ef-center" style="text-align:center">Your first echoes answer</h2><p class="ef-small ef-dim" style="text-align:center">Four champions hear your lantern. You can change the squad any time in Heroes.</p><div class="ef-intro__squad"></div>`;
      const row = stage.querySelector<HTMLElement>('.ef-intro__squad')!;
      const go = button('Light the lantern', 'ef-btn--primary ef-btn--lg ef-btn--block', () => opts.onDone(session, save));
      go.style.visibility = 'hidden';
      stage.append(go);
      let n = 0;
      const deal = () => {
        if (!row.isConnected) return;
        if (n < cards.length) { row.insertAdjacentHTML('beforeend', cards[n]!); n++; sfx('claim'); window.setTimeout(deal, 650); }
        else go.style.visibility = '';
      };
      deal();
    };
    renderName();
  }

  showMenu();
}

export function mothSVG(): string {
  return `<svg viewBox="0 0 80 64" width="84" height="68" aria-hidden="true"><defs><radialGradient id="mg"><stop offset="0" stop-color="#ffe9a0" stop-opacity=".8"/><stop offset="1" stop-color="#ffe9a0" stop-opacity="0"/></radialGradient></defs><circle cx="40" cy="34" r="30" fill="url(#mg)"/><g class="ef-flutter"><ellipse cx="22" cy="28" rx="19" ry="11" fill="#cfe8ff" stroke="#0b0710" stroke-width="2" transform="rotate(-22 22 28)"/><ellipse cx="58" cy="28" rx="19" ry="11" fill="#cfe8ff" stroke="#0b0710" stroke-width="2" transform="rotate(22 58 28)"/><ellipse cx="26" cy="40" rx="11" ry="7" fill="#9cc4ee" stroke="#0b0710" stroke-width="2" transform="rotate(16 26 40)"/><ellipse cx="54" cy="40" rx="11" ry="7" fill="#9cc4ee" stroke="#0b0710" stroke-width="2" transform="rotate(-16 54 40)"/></g><ellipse cx="40" cy="36" rx="6" ry="14" fill="#2a2338" stroke="#0b0710" stroke-width="2.4"/><circle cx="37" cy="26" r="1.8" fill="#ffe08a"/><circle cx="43" cy="26" r="1.8" fill="#ffe08a"/><path d="M37 22C34 14 30 12 28 10M43 22C46 14 50 12 52 10" stroke="#0b0710" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`;
}
