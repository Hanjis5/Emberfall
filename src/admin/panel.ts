/** Mobile-friendly DOM admin panel. All mutations go through cheats.ts (which re-checks the role). */
import type { HeroDef, PlayerSave } from '../core/types';
import type { AuthService, Session } from '../services/auth';
import type { SaveService } from '../services/save';
import { systemClock } from '../core/clock';
import { isAdmin } from './guard';
import * as C from './cheats';

export interface AdminPanelContext {
  session: Session | null;
  getSave: () => PlayerSave;
  setSave: (s: PlayerSave) => void;
  adminState: C.AdminState;
  heroDefs: HeroDef[];
  stages: { id: string; name: string }[];
  onClose: () => void;
  /** Optional extras. */
  onAdminStateChange?: (s: C.AdminState) => void;
  saveService?: SaveService;   // enables backups list/restore + import via service
  auth?: AuthService;          // enables the account tools
  dailyQuestIds?: string[];
}

const STYLE = `
.admin-panel{position:fixed;inset:0;z-index:9999;overflow-y:auto;background:rgba(8,14,24,.96);color:#f1e6cf;
 font:14px system-ui,sans-serif;padding:max(12px,env(safe-area-inset-top)) 12px max(16px,env(safe-area-inset-bottom));box-sizing:border-box}
.admin-panel h2{font-family:Georgia,serif;margin:0 0 8px;color:#ffb347}
.admin-panel section{border:1px solid rgba(255,179,71,.45);border-radius:12px;background:rgba(20,32,52,.8);padding:10px;margin:0 0 12px}
.admin-panel h3{margin:0 0 8px;font-size:15px;color:#ffd58a}
.admin-panel .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0}
.admin-panel input,.admin-panel select,.admin-panel textarea{background:#0d1626;color:inherit;border:1px solid #4a5a78;border-radius:8px;padding:8px;min-height:36px;font:inherit;max-width:100%;box-sizing:border-box}
.admin-panel textarea{width:100%;min-height:80px;font-family:monospace;font-size:12px}
.admin-panel .btn{min-height:40px;padding:6px 12px;border-radius:10px;border:1px solid #ffb347;background:#2a1f12;color:#ffd58a;cursor:pointer}
.admin-panel .btn-primary{background:#b8321f;color:#fff}
.admin-panel .log{max-height:160px;overflow:auto;font:11px monospace;white-space:pre-wrap}
.admin-panel .msg{color:#7fe3d4;min-height:1.2em}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as Record<string, unknown>;
  if (cls) e.className = cls as string;
  Object.assign(e, rest);
  for (const k of kids) e.append(k);
  return e;
}

export function renderAdminPanel(ctx: AdminPanelContext): HTMLElement {
  const root = el('div', { class: 'admin-panel' }, el('style', { textContent: STYLE }));
  const closeBtn = el('button', { class: 'btn', textContent: 'Close', onclick: () => ctx.onClose() });
  if (!isAdmin(ctx.session)) {
    root.append(el('h2', { textContent: 'Not authorised' }), el('p', { textContent: 'This area requires an admin account.' }), closeBtn);
    return root;
  }
  const session = ctx.session as Session;
  const msg = el('div', { class: 'msg' });
  const say = (t: string) => { msg.textContent = t; };
  const act = (label: string, fn: () => void | Promise<void>) => async () => {
    try { await fn(); say(`${label}: done`); renderLog(); } catch (e) { say(`${label} failed: ${(e as Error).message}`); }
  };
  const apply = (fn: (s: PlayerSave) => PlayerSave) => ctx.setSave(fn(ctx.getSave()));
  const num = (v = '0', ph = '') => el('input', { type: 'number', value: v, placeholder: ph, size: 8 } as Partial<HTMLInputElement>);
  const btn = (text: string, fn: () => void | Promise<void>, primary = false) =>
    el('button', { class: primary ? 'btn btn-primary' : 'btn', textContent: text, onclick: act(text, fn) });
  const sec = (title: string, ...kids: Node[]) => { const s = el('section', {}, el('h3', { textContent: title }), ...kids); root.append(s); return s; };
  const row = (...kids: (Node | string)[]) => el('div', { class: 'row' }, ...kids);
  const opt = (v: string, t: string) => el('option', { value: v, textContent: t });

  root.append(el('h2', { textContent: 'Admin Panel' }), msg);

  // Currencies
  const gold = num('100000'), dia = num('1000'), energy = num('100');
  sec('Currencies',
    row(gold, btn('Grant gold', () => apply((s) => C.grantGold(session, s, +gold.value)))),
    row(dia, btn('Grant diamonds', () => apply((s) => C.grantDiamonds(session, s, +dia.value)))),
    row(btn('Set both to 0', () => apply((s) => C.setCurrencies(session, s, { gold: 0, diamonds: 0 }))),
        btn('Max out', () => apply((s) => C.setCurrencies(session, s, { gold: 999_999_999, diamonds: 999_999 })))),
    row(energy, btn('Set energy', () => apply((s) => C.setEnergy(session, s, +energy.value)))),
    row(btn('+10 std scrolls', () => apply((s) => C.grantScrolls(session, s, 'standard', 10))),
        btn('+10 premium scrolls', () => apply((s) => C.grantScrolls(session, s, 'premium', 10)))));

  // Heroes
  const heroSel = el('select', {}, ...ctx.heroDefs.map((h) => opt(h.id, `${h.name} (${h.rarity})`)));
  const ownedSel = el('select');
  const refreshOwned = () => {
    ownedSel.replaceChildren(...ctx.getSave().heroes.map((h) => opt(h.uid, `${ctx.heroDefs.find((d) => d.id === h.defId)?.name ?? h.defId} L${h.level} ${h.stars}*`)));
  };
  refreshOwned();
  const lvl = num('60'), stars = num('5');
  sec('Heroes',
    row(heroSel, btn('Grant hero', () => { apply((s) => C.grantHero(session, s, heroSel.value)); refreshOwned(); })),
    row(btn('Grant ALL heroes', () => { apply((s) => C.grantAllHeroes(session, s, ctx.heroDefs)); refreshOwned(); }, true)),
    row(ownedSel, btn('Refresh', refreshOwned)),
    row(lvl, btn('Set level', () => { apply((s) => C.setHeroLevel(session, s, ownedSel.value, +lvl.value)); refreshOwned(); })),
    row(stars, btn('Set stars', () => { apply((s) => C.setHeroStars(session, s, ownedSel.value, +stars.value)); refreshOwned(); })));

  // Progress
  const chap = num('6'), stageSel = el('select', {}, ...ctx.stages.map((s) => opt(s.id, s.name)));
  const pityR = num('0'), pityU = num('0'), questId = el('input', { placeholder: 'quest id' });
  sec('Progress',
    row(chap, btn('Unlock chapter', () => apply((s) => C.unlockChapter(session, s, +chap.value)))),
    row(stageSel, btn('Clear stage', () => apply((s) => C.clearStage(session, s, stageSel.value)))),
    row(btn('Clear ALL stages', () => apply((s) => C.clearAllStages(session, s, ctx.stages.map((x) => x.id))))),
    row(btn('Reset daily quests', () => apply((s) => C.resetDailyQuests(session, s, ctx.dailyQuestIds ?? [])))),
    row(questId, btn('Complete quest', () => apply((s) => C.completeQuest(session, s, questId.value.trim())))),
    row(pityR, pityU, btn('Set pity (rare, ultra)', () => apply((s) => C.setPity(session, s, { rare: +pityR.value, ultra: +pityU.value })))));

  // Mail and promo codes
  const mTitle = el('input', { placeholder: 'title', value: 'Test gift' }), mBody = el('input', { placeholder: 'text', value: 'A test message from the admin panel.' });
  const mGems = num('50', 'gems'), mEnergy = num('30', 'energy'), mHours = num('48', 'expires (hours)');
  const pCode = el('input', { placeholder: 'CODE', value: 'TESTCODE' });
  const pGems = num('100', 'gems'), pEnergy = num('20', 'energy'), pMax = num('0', 'max uses (0 = none)'), pDays = num('30', 'valid for (days)');
  sec('Mail and promo codes (debug only)',
    row(mTitle, mBody), row(mGems, mEnergy, mHours),
    row(btn('Send test mail to me', () => apply((s) => C.sendTestMail(session, s, { title: mTitle.value, body: mBody.value, reward: { diamonds: +mGems.value, energy: +mEnergy.value }, expiresInHours: +mHours.value || undefined })))),
    row(pCode, pGems, pEnergy), row(pMax, pDays),
    row(btn('Create promo code', async () => {
      const now = systemClock.now();
      const e = await C.createPromoCode(session, { code: pCode.value, reward: { diamonds: +pGems.value, energy: +pEnergy.value }, startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + (+pDays.value || 30) * 86_400_000).toISOString(), maxUses: +pMax.value > 0 ? +pMax.value : undefined });
      say(`Created ${e.id}. Redeem "${pCode.value.toUpperCase()}" in Settings. Only its hash is stored.`);
    })));

  // Battle toggles
  const toggle = (label: string, key: 'godMode' | 'infiniteEnergy' | 'skipBattles') => {
    const cb = el('input', { type: 'checkbox', checked: ctx.adminState[key] });
    cb.onchange = act(label, () => update({ [key]: cb.checked }));
    return el('label', {}, cb, ` ${label}`);
  };
  const update = (patch: Partial<C.AdminState>) => {
    const next = C.setAdminToggles(session, ctx.adminState, patch);
    Object.assign(ctx.adminState, next);
    ctx.onAdminStateChange?.(ctx.adminState);
    void C.saveAdminState(session, ctx.adminState).catch(() => undefined);
  };
  const speed = el('select', {}, ...[1, 2, 3, 5, 10].map((n) => opt(String(n), `${n}x`)));
  speed.value = String(ctx.adminState.speedMultiplier);
  speed.onchange = act('Speed', () => update({ speedMultiplier: +speed.value }));
  sec('Battle toggles', row(toggle('God mode', 'godMode')), row(toggle('Infinite energy', 'infiniteEnergy')),
    row(toggle('Skip battles', 'skipBattles')), row('Speed ', speed));

  // Save tools
  const box = el('textarea', { placeholder: 'Save JSON (export appears here; paste to import)' });
  const backups = el('div');
  sec('Save tools',
    row(btn('Export JSON', async () => {
      const s = ctx.getSave();
      if (ctx.saveService) { await ctx.saveService.save(s.accountId, s); box.value = await ctx.saveService.exportSave(s.accountId); }
      else box.value = JSON.stringify(s, null, 2);
    }), btn('Import JSON', async () => {
      const text = box.value.trim();
      if (!text) throw new Error('paste JSON first');
      if (ctx.saveService) ctx.setSave(await ctx.saveService.importSave(ctx.getSave().accountId, text));
      else ctx.setSave({ ...(JSON.parse(text) as PlayerSave), accountId: ctx.getSave().accountId });
    })), box,
    row(btn('Wipe save', () => { if (confirm('Wipe this save? This cannot be undone.')) apply((s) => C.wipeSave(session, s)); }, true),
        btn('List backups', async () => {
          if (!ctx.saveService) throw new Error('no save service');
          const list = await ctx.saveService.listBackups(ctx.getSave().accountId);
          backups.replaceChildren(...list.map((b) => row(`Slot ${b.slot}: ${new Date(b.savedAt).toLocaleString()}`,
            btn('Restore', async () => ctx.setSave(await ctx.saveService!.restoreBackup(ctx.getSave().accountId, b.slot))))));
        })), backups);

  // Account tools
  if (ctx.auth) {
    const auth = ctx.auth, accts = el('div'), who = el('input', { placeholder: 'username' }), secret = el('input', { type: 'password', placeholder: 'admin secret' });
    sec('Accounts',
      row(btn('List accounts', async () => {
        const list = await auth.listAccounts();
        accts.replaceChildren(...list.map((a) => row(`${a.username} [${a.role}${a.guest ? ', guest' : ''}]`)));
      })), accts,
      row(who, secret, btn('Promote to admin', () => auth.promoteToAdmin(who.value, secret.value))));
  }

  // Audit log
  const log = el('div', { class: 'log' });
  const renderLog = () => { log.textContent = C.adminLog.slice(-50).reverse().map((e) => `${new Date(e.at).toISOString()} ${e.admin} ${e.action} ${e.detail ?? ''}`).join('\n'); };
  renderLog();
  sec('Audit log', log, row(btn('Clear log', () => C.clearAdminLog(session))));

  root.append(closeBtn);
  return root;
}
