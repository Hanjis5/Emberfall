// Settings: account, guest upgrade, password, audio/motion, save export/import, logout, delete.
import type { Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { AuthError } from '../../services/auth';
import { PROMO_MESSAGES, PromoError } from '../../services/promo';
import { button, esc, h, loadUiSettings, saveUiSettings, validateCredentials } from '../util';
import { applyVolumes, music, sfx } from '../audio';
import { getGraphics, setGraphics, type Gfx } from '../graphics';
import { buildCloudPanel } from './cloudPanel';

const errText = (e: unknown): string => (e instanceof AuthError ? e.message : (e as Error)?.message ?? String(e));

function input(label: string, type: string, ac: string, ph = ''): HTMLLabelElement {
  const l = h('label', 'ef-field');
  l.innerHTML = `<span class="ef-label">${label}</span><input class="ef-input" type="${type}" autocomplete="${ac}" placeholder="${ph}" autocapitalize="none" spellcheck="false"/>`;
  return l;
}
const val = (l: HTMLElement) => l.querySelector('input')!.value;

export const settingsScreen: ScreenFactory = (c): Screen => {
  const ctx = c as ShellContext;
  const { auth } = ctx.services;
  const saves = ctx.saves;
  const session = ctx.session;
  const save = ctx.getSave();
  const el = h('div', 'ef-screen ef-settings ef-stack');
  const ui = loadUiSettings();

  const panel = (title: string) => { const p = h('section', 'ef-panel ef-stack'); p.append(h('h2', 'ef-panel__title', esc(title))); el.append(p); return p; };
  const msg = () => { const m = h('div', 'ef-form-error'); m.setAttribute('role', 'status'); return m; };
  const fail = (m: HTMLElement, text: string) => { m.className = 'ef-form-error'; m.textContent = text; };
  const good = (m: HTMLElement, text: string) => { m.className = 'ef-form-ok'; m.textContent = text; };

  el.append(h('h1', 'ef-h1', 'Settings'));

  // account
  const acc = panel('Account');
  acc.append(h('div', 'ef-row', `<div class="ef-row__icon">${session.guest ? '?' : esc(session.username[0]?.toUpperCase() ?? '?')}</div><div class="ef-row__body"><div class="ef-row__title">${esc(session.username)}</div><div class="ef-row__sub">${session.guest ? 'Guest account (this device only)' : 'Registered account'}${session.role === 'admin' ? ' - admin' : ''}</div></div><div class="ef-row__end"><span class="ef-badge ${session.guest ? 'ef-badge--warn' : 'ef-badge--ok'}">${session.guest ? 'Guest' : 'Saved'}</span></div>`));
  acc.append(h('div', 'ef-caption', `Hero collection: ${save.heroes.length} owned. `));
  acc.append(h('div', 'ef-row', `<div class="ef-row__body"><div class="ef-row__sub">Account ID</div><div class="ef-small ef-num" style="word-break:break-all;user-select:all">${esc(session.accountId)}</div></div>`));
  acc.append(h('div', 'ef-row is-locked', `<div class="ef-row__body"><div class="ef-row__title">Link Google Play Games</div><div class="ef-row__sub">Coming soon: sign in on any device</div></div><div class="ef-row__end"><button class="ef-btn ef-btn--sm" disabled>Link</button></div>`));

  const rd = panel('Redeem code');
  rd.append(h('p', 'ef-small ef-dim', 'Have a promo code? Rewards are delivered to your inbox.'));
  const codeField = input('Code', 'text', 'off', 'ENTER-CODE');
  codeField.querySelector('input')!.setAttribute('autocapitalize', 'characters');
  const rm = msg();
  const redeem = button('Redeem', 'ef-btn--primary ef-btn--block', async (b) => {
    const code = val(codeField).trim();
    if (!code) return fail(rm, PROMO_MESSAGES.empty);
    b.classList.add('is-busy');
    try {
      const grant = await ctx.services.promos.lookup(code, session.accountId, ctx.now());
      const t = ctx.economy.redeemPromo(ctx.getSave(), grant);
      ctx.update(() => t.save);
      await ctx.services.promos.confirm(grant.id);
      codeField.querySelector('input')!.value = '';
      good(rm, 'Code accepted! Your reward is waiting in the inbox.');
      rm.append(' ', button('Open inbox', 'ef-btn--sm ef-btn--secondary', () => ctx.navigate('inbox')));
    } catch (e) {
      if (e instanceof PromoError) fail(rm, e.message);
      else if ((e as { code?: string }).code === 'promo_used') fail(rm, PROMO_MESSAGES.used);
      else fail(rm, errText(e));
    } finally { b.classList.remove('is-busy'); }
  });
  rd.append(codeField, rm, redeem);

  const cloud = ctx.services.cloud;
  if (cloud) buildCloudPanel(ctx, cloud, panel('Online account & cloud save'));

  if (session.guest) {
    const up = panel('Upgrade guest to account');
    up.append(h('p', 'ef-small ef-dim', 'Keep your progress and log in from this device later. Your save stays attached.'));
    const u = input('Username', 'text', 'username'), p = input('Password', 'password', 'new-password', '8+ chars, a letter and a digit'), p2 = input('Confirm password', 'password', 'new-password');
    const m = msg();
    up.append(u, p, p2, m, button('Create account', 'ef-btn--primary ef-btn--block', async (b) => {
      const name = val(u).trim();
      const bad = validateCredentials(name, val(p), val(p2));
      if (bad) return fail(m, bad);
      b.classList.add('is-busy');
      try {
        const s = await auth.upgradeGuest(name, val(p));
        ctx.setSession(s);
        ctx.update((sv) => ({ ...sv, displayName: s.username }));
        ctx.toast('Account created. Welcome, ' + s.username + '!', 'good');
        ctx.navigate('settings');
      } catch (e) { b.classList.remove('is-busy'); fail(m, errText(e)); }
    }));
  } else {
    const pw = panel('Change password');
    const o = input('Current password', 'password', 'current-password'), n = input('New password', 'password', 'new-password'), n2 = input('Confirm new password', 'password', 'new-password');
    const m = msg();
    pw.append(o, n, n2, m, button('Change password', 'ef-btn--secondary ef-btn--block', async (b) => {
      if (!val(o)) return fail(m, 'Enter your current password.');
      const bad = validateCredentials(session.username, val(n), val(n2));
      if (bad && !bad.startsWith('Username')) return fail(m, bad);
      b.classList.add('is-busy');
      try { await auth.changePassword(val(o), val(n)); good(m, 'Password changed.'); [o, n, n2].forEach((l) => (l.querySelector('input')!.value = '')); }
      catch (e) { fail(m, errText(e)); }
      b.classList.remove('is-busy');
    }));
  }

  // audio & display
  const disp = panel('Sound & display');
  const slider = (label: string, key: 'music' | 'sfx', onSet: () => void): HTMLElement => {
    const l = h('label', 'ef-field');
    l.innerHTML = `<span class="ef-label">${label} <b class="ef-num" data-v>${ui[key]}</b></span><input class="ef-range" type="range" min="0" max="100" value="${ui[key]}"/>`;
    l.querySelector('input')!.addEventListener('input', (e) => {
      ui[key] = Number((e.target as HTMLInputElement).value); l.querySelector('[data-v]')!.textContent = String(ui[key]); saveUiSettings(ui); applyVolumes(); onSet();
    });
    return l;
  };
  const vol = slider('Music volume', 'music', () => music('camp'));
  const sfxVol = slider('Sound effects volume', 'sfx', () => sfx('hit'));
  const tog = h('label', 'ef-toggle');
  tog.innerHTML = `<span><b>Reduce motion</b><br/><span class="ef-caption">Turns off looping animations and transitions.</span></span><input type="checkbox" ${ui.reducedMotion ? 'checked' : ''}/><i></i>`;
  tog.querySelector('input')!.addEventListener('change', (e) => { ui.reducedMotion = (e.target as HTMLInputElement).checked; saveUiSettings(ui); });
  const gfx = h('label', 'ef-field');
  const gcur = getGraphics();
  gfx.innerHTML = `<span class="ef-label">Graphics <span class="ef-caption">(battle effects; Low is fastest)</span></span><select style="width:100%;min-height:40px;border-radius:10px;background:#0d1628;color:#fff;border:1px solid var(--ef-line);padding:0 10px">${(['high', 'medium', 'low'] as const).map((g) => `<option value="${g}"${g === gcur ? ' selected' : ''}>${g[0]!.toUpperCase()}${g.slice(1)}</option>`).join('')}</select>`;
  gfx.querySelector('select')!.addEventListener('change', (e) => setGraphics((e.target as HTMLSelectElement).value as Gfx));
  disp.append(vol, sfxVol, gfx, tog);

  // save data
  const data = panel('Save data');
  const dm = msg();
  const file = h('input'); file.type = 'file'; file.accept = 'application/json,.json'; file.className = 'ef-hidden';
  data.append(
    h('p', 'ef-small ef-dim', 'Saves live on this device. Export a backup before clearing browser data.'),
    button('Export save (JSON)', 'ef-btn--secondary ef-btn--block', async () => {
      try {
        await ctx.saveNow();
        const json = await saves.exportSave(ctx.getSave().accountId);
        const a = h('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        a.download = `emberfall-${session.username}-${new Date(ctx.now()).toISOString().slice(0, 10)}.json`;
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        good(dm, 'Save exported.');
      } catch (e) { fail(dm, errText(e)); }
    }),
    button('Import save (JSON)', 'ef-btn--secondary ef-btn--block', () => file.click()),
    file, dm,
  );
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return;
    try {
      const imported = await saves.importSave(ctx.getSave().accountId, await f.text());
      ctx.replaceSave(imported);
      ctx.toast('Save imported.', 'good');
    } catch (e) { fail(dm, `Import failed: ${errText(e)}`); }
    file.value = '';
  });

  // session
  const sess = panel('Session');
  const confirmBox = (title: string, text: string, needPw: boolean, action: (pw?: string) => Promise<void>, label: string) => {
    const box = h('div', 'ef-col ef-gap-3');
    box.append(h('p', 'ef-small', text));
    const pw = input('Password', 'password', 'current-password');
    if (needPw) box.append(pw);
    const m = msg(); box.append(m);
    const row = h('div', 'ef-modal__actions');
    const mh = ctx.modal(box, { title });
    row.append(button('Cancel', 'ef-btn--secondary', () => mh.close()), button(label, 'ef-btn--danger', async (b) => {
      if (needPw && !val(pw)) return fail(m, 'Enter your password to confirm.');
      b.classList.add('is-busy');
      try { await action(needPw ? val(pw) : undefined); mh.close(); } catch (e) { b.classList.remove('is-busy'); fail(m, errText(e)); }
    }));
    box.append(row);
  };
  sess.append(
    button('Log out', 'ef-btn--secondary ef-btn--block', () => {
      if (session.guest) confirmBox('Log out guest?', 'Guest accounts have no password. If you log out you cannot return to this save unless you upgrade first.', false, async () => { await ctx.logout(); }, 'Log out anyway');
      else void ctx.logout();
    }),
    button('Delete account', 'ef-btn--danger ef-btn--block', () =>
      confirmBox('Delete account?', 'This permanently erases the account and its save from this device. This cannot be undone.', !session.guest,
        async (pw) => { const id = ctx.getSave().accountId; await auth.deleteAccount(pw); await saves.delete(id).catch(() => undefined); ctx.leave(); }, 'Delete forever')),
  );
  el.append(h('div', 'ef-caption ef-center', 'Emberfall Chronicles v0.1 - local build'));
  return { el };
};
