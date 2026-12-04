// Settings panel: online account + cloud save (rendered only when VITE_ONLINE=1).
import type { ShellContext } from '../app';
import { ApiError } from '../../services/remote/api';
import type { CloudService } from '../../services/remote/cloud';
import { displayNameProblem, NAME_PROBLEM_TEXT } from '../../core/displayName';
import { localOffsetMin } from '../../core/clock';
import { button, esc, h } from '../util';

const tzLabel = (min: number): string => `UTC${min < 0 ? '-' : '+'}${Math.floor(Math.abs(min) / 60)}${Math.abs(min) % 60 ? ':' + String(Math.abs(min) % 60).padStart(2, '0') : ''}`;

const TEXT: Record<string, string> = {
  email_taken: 'That email already has an account. Use Log in instead.',
  invalid_email: 'Enter a valid email address.',
  invalid_password: 'Use 8 to 128 characters for the password.',
  bad_credentials: 'Wrong email or password.',
  display_name_taken: 'That display name is taken.',
  invalid_display_name: 'Display names are 3 to 16 letters or numbers, and some words are not allowed.',
  account_exists: 'This profile is already linked to an online account. Use Log in instead.',
  rate_limited: 'Too many attempts. Try again later.',
  tz_change_too_soon: 'The time zone can only be changed once every 7 days.',
  invalid_tz: 'That time zone is not valid.',
  network: 'Cannot reach the server right now. Your progress is safe on this device.',
  link_required: 'That Google account\'s email already has an online account. Log in with its password, then link Google in Settings.',
  google_linked_elsewhere: 'That Google account is linked to a different online account.',
  google_already_linked: 'This account is already linked to a Google account.',
  invalid_token: 'Google sign-in could not be verified. Try again.',
  email_not_verified: 'That Google account\'s email is not verified.',
  not_configured: 'Google sign-in is not available yet.',
  google_unavailable: 'Google is not reachable right now. Try again later.',
};
export function cloudError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'locked') { const s = Number((e.body as { retryAfterSec?: number } | null)?.retryAfterSec ?? 900); return `Too many tries. Try again in ${Math.ceil(s / 60)} minute${s > 60 ? 's' : ''}.`; }
    return TEXT[e.isNetwork ? 'network' : e.code] ?? `Server error (${e.code}).`;
  }
  return (e as Error)?.message ?? String(e);
}

const field = (label: string, type: string, ac: string, ph = '') => {
  const l = h('label', 'ef-field');
  l.innerHTML = `<span class="ef-label">${label}</span><input class="ef-input" type="${type}" autocomplete="${ac}" placeholder="${ph}" autocapitalize="none" spellcheck="false"/>`;
  return l;
};
const val = (l: HTMLElement) => l.querySelector('input')!.value.trim();

export function buildCloudPanel(ctx: ShellContext, cloud: CloudService, p: HTMLElement): void {
  const msg = h('div', 'ef-form-error'); msg.setAttribute('role', 'status');
  const fail = (t: string) => { msg.className = 'ef-form-error'; msg.textContent = t; };
  const ok = (t: string) => { msg.className = 'ef-form-ok'; msg.textContent = t; };
  const again = () => ctx.navigate('settings');

  const s = cloud.session;
  if (!s) {
    p.append(h('p', 'ef-small ef-dim', 'Back up your progress and play on any device. Your current save becomes your first cloud save, nothing is lost.'));
    const email = field('Email', 'email', 'email'), pw = field('Password', 'password', 'current-password', '8+ characters'), nm = field('Leaderboard name (optional)', 'text', 'off', '3-16 letters or numbers');
    const check = (): string | null => {
      if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(val(email))) return 'Enter a valid email address.';
      if (pw.querySelector('input')!.value.length < 8) return 'Use at least 8 characters for the password.';
      return null;
    };
    const busy = async (b: HTMLElement, run: () => Promise<void>) => { b.classList.add('is-busy'); try { await run(); } catch (e) { fail(cloudError(e)); } b.classList.remove('is-busy'); };
    let warned = false;
    const createBtn = button('Create online account', 'ef-btn--primary ef-btn--block', (b) => busy(b, async () => {
      const bad = check(); if (bad) return fail(bad);
      const name = val(nm);
      if (name && displayNameProblem(name)) return fail(NAME_PROBLEM_TEXT[displayNameProblem(name)!]);
      const history = await ctx.services.history?.(ctx.getSave().accountId).read() ?? null;
      if (!history && !warned) {                                   // an older save that cannot prove how it got here
        warned = true;
        createBtn.textContent = 'Start a fresh online account';
        return fail('This save has no complete history, so it cannot be verified. The online account starts from the beginning and replaces this device\'s progress. Tap again to continue.');
      }
      const out = await cloud.register(val(email), pw.querySelector('input')!.value, name || undefined, ctx.getSave(), history);
      ctx.replaceSave(out.save);
      const { replay } = out;
      ctx.toast(replay.freshStart ? 'Online account created. It starts from the beginning.'
        : replay.rejected ? `Online account created. ${replay.accepted} of ${replay.total} actions were verified; the rest did not check out and were dropped.`
        : `Online account created. All ${replay.total} actions were verified.`, replay.rejected ? 'info' : 'good');
      again();
    }));
    const google = ctx.services.googleSignIn;
    const googleBtn = google?.available ? [button('Continue with Google', 'ef-btn--secondary ef-btn--block', (b) => busy(b, async () => {
      const tok = await google.signIn();
      const history = await ctx.services.history?.(ctx.getSave().accountId).read() ?? null;
      const out = await cloud.googleSignIn(tok.idToken, ctx.getSave(), history);
      ctx.replaceSave(out.save);
      ctx.toast(!out.created ? 'Signed in with Google. Loaded your cloud save.' : out.replay.freshStart ? 'Online account created with Google. It starts from the beginning.'
        : `Online account created with Google. ${out.replay.accepted} of ${out.replay.total} actions were verified.`, 'good');
      again();
    }))] : [];
    p.append(email, pw, nm, msg,
      createBtn,
      button('Log in', 'ef-btn--secondary ef-btn--block', (b) => busy(b, async () => {
        const bad = check(); if (bad) return fail(bad);
        const r = await cloud.login(val(email), pw.querySelector('input')!.value, ctx.getSave());
        ctx.replaceSave(r.save);
        ctx.toast('Loaded your cloud save.', 'good');
        again();
      })), ...googleBtn);
    return;
  }

  p.append(h('div', 'ef-row', `<div class="ef-row__body"><div class="ef-row__title">${esc(s.email)}</div><div class="ef-row__sub">Cloud save: ${esc(cloud.status === 'offline' ? 'offline, will upload later' : cloud.status === 'error' ? 'last upload failed' : 'on')}</div></div>`));
  const tzRow = h('div', 'ef-row', `<div class="ef-row__body"><div class="ef-row__title">Time zone: ${tzLabel(s.tzOffsetMin ?? 0)}</div><div class="ef-row__sub">Free energy windows follow this zone. It can change once every 7 days.</div></div>`);
  const here = localOffsetMin();
  if (here !== (s.tzOffsetMin ?? 0)) {
    const end = h('div', 'ef-row__end');
    end.append(button(`Use ${tzLabel(here)}`, 'ef-btn--sm ef-btn--secondary', async (b) => {
      b.classList.add('is-busy');
      try { await cloud.setTimeZone(here); ok('Time zone saved.'); again(); } catch (e) { fail(cloudError(e)); b.classList.remove('is-busy'); }
    }));
    tzRow.append(end);
  }
  p.append(tzRow);
  const nm = field('Leaderboard name', 'text', 'off', '3-16 letters or numbers');
  nm.querySelector('input')!.value = s.displayName ?? '';
  p.append(nm, msg,
    button('Save name', 'ef-btn--secondary ef-btn--block', async (b) => {
      const name = val(nm), prob = displayNameProblem(name);
      if (prob) return fail(NAME_PROBLEM_TEXT[prob]);
      b.classList.add('is-busy');
      try { await cloud.setDisplayName(name); ok('Name saved.'); } catch (e) { fail(cloudError(e)); }
      b.classList.remove('is-busy');
    }),
    button('Save to cloud now', 'ef-btn--secondary ef-btn--block', async (b) => {
      b.classList.add('is-busy');
      const r = await cloud.push(ctx.getSave());
      if (r.kind === 'ok') ok('Saved.'); else if (r.kind === 'offline') fail('Offline. Your progress is safe on this device.'); else if (r.kind === 'remote_won' || r.kind === 'corrected') { ctx.replaceSave(r.save); ok('The server\'s record was loaded: it differed from this device.'); } else fail(cloudError(new ApiError(0, r.code, r.code)));
      b.classList.remove('is-busy');
    }));

  const list = h('div', 'ef-stack');
  const bk = button('Cloud backups', 'ef-btn--ghost ef-btn--block', async (b) => {
    b.classList.add('is-busy');
    try {
      const items = await cloud.listBackups();
      list.innerHTML = '';
      if (!items.length) list.append(h('p', 'ef-small ef-dim', 'No backups yet. The server keeps your last 3 saves. Restoring brings back your squad and name; gems, heroes and progress are the server\'s record and are never rolled back.'));
      for (const it of items) {
        const row = h('div', 'ef-row', `<div class="ef-row__body"><div class="ef-row__title">${esc(new Date(it.savedAt).toLocaleString())}</div><div class="ef-row__sub">${it.reason === 'conflict_loser' ? 'Kept after a sync conflict' : it.reason === 'restore' ? 'Before a restore' : 'Previous save'}</div></div>`);
        const end = h('div', 'ef-row__end');
        end.append(button('Restore', 'ef-btn--sm ef-btn--secondary', async (rb) => {
          rb.classList.add('is-busy');
          try { const restored = await cloud.restoreBackup(it.slot, ctx.getSave().accountId); ctx.replaceSave(restored); ctx.toast('Backup restored.', 'good'); again(); }
          catch (e) { fail(cloudError(e)); rb.classList.remove('is-busy'); }
        }));
        row.append(end); list.append(row);
      }
    } catch (e) { fail(cloudError(e)); }
    b.classList.remove('is-busy');
  });
  const g = ctx.services.googleSignIn;
  if (g?.available) p.append(button('Link Google account', 'ef-btn--ghost ef-btn--block', async (b) => {
    b.classList.add('is-busy');
    try { await cloud.linkGoogle((await g.signIn()).idToken); ok('Google account linked. You can now sign in with Google.'); } catch (e) { fail(cloudError(e)); }
    b.classList.remove('is-busy');
  }));
  p.append(bk, list, button('Log out of cloud save', 'ef-btn--danger ef-btn--block', async () => { await cloud.logout(); ctx.toast('Logged out of cloud save. Your progress stays on this device.', 'info'); again(); }));
}
