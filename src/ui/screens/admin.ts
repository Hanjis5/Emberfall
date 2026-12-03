// Admin screen: lazy wrapper around src/admin/panel.ts. Exists only when __ADMIN_BUILD__ is true (tree-shaken otherwise).
import type { Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { h } from '../util';

export const adminScreen: ScreenFactory = (c): Screen => {
  const ctx = c as ShellContext;
  const el = h('div', 'ef-screen ef-center');
  let panel: HTMLElement | null = null;
  let dead = false;
  if (!__ADMIN_BUILD__) return { el };
  el.innerHTML = '<div class="ef-dim ef-small">Loading admin tools...</div>';
  void (async () => {
    const [{ renderAdminPanel }, { isAdmin }, cheats] = await Promise.all([import('../../admin/panel'), import('../../admin/guard'), import('../../admin/cheats')]);
    if (dead) return;
    el.innerHTML = '';
    if (!isAdmin(ctx.session)) {
      el.innerHTML = '<div class="ef-panel ef-center ef-col ef-gap-2" style="padding:28px"><h2 class="ef-h2">Admins only</h2><p class="ef-small ef-dim">This area is restricted.</p></div>';
      return;
    }
    const content = ctx.content;
    panel = renderAdminPanel({
      session: ctx.session,
      getSave: () => ctx.getSave(),
      setSave: (s) => ctx.update(() => s),
      adminState: ctx.adminState,
      heroDefs: content.heroes,
      stages: content.chapters.flatMap((ch) => ch.stages.map((s) => ({ id: s.id, name: `${ch.id}-${s.index} ${s.name}` }))),
      onClose: () => ctx.navigate('hearth'),
      onAdminStateChange: (s) => { Object.assign(ctx.adminState, s); void cheats.saveAdminState(ctx.session, ctx.adminState).catch(console.error); },
      saveService: ctx.saves,
      auth: (ctx as ShellContext).services.auth,
      dailyQuestIds: content.quests.filter((q) => q.kind === 'daily').map((q) => q.id),
    });
    el.append(panel);
  })().catch((e) => { if (!dead) el.innerHTML = `<div class="ef-panel ef-center" style="padding:24px"><h2 class="ef-h2">Admin tools failed to load</h2><p class="ef-small ef-dim">${String((e as Error).message ?? e)}</p></div>`; });
  return { el, destroy() { dead = true; panel?.remove(); } };
};
