// Boot: services -> resume session or show login -> mount shell.
import './ui/theme.css';
import './ui/app.css';
import { createGameServices } from './services/bootstrap';
import type { PlayerSave } from './core/types';
import type { Session } from './services/auth';
import { mountShell, type AdminStateShape, type Services } from './ui/app';
import { mountLogin } from './ui/screens/login';
import { unlockAudioOnFirstTap } from './ui/audio';
import { loadUiSettings, saveUiSettings } from './ui/util';

const root = document.getElementById('app')!;
let services!: Services;
let auth!: Services['auth'];
let saves!: Services['saves'];

saveUiSettings(loadUiSettings());
unlockAudioOnFirstTap();

async function enter(session: Session, save: PlayerSave): Promise<void> {
  let adminState: AdminStateShape = { godMode: false, speedMultiplier: 1, infiniteEnergy: false, skipBattles: false };
  if (__ADMIN_BUILD__ && session.role === 'admin') {
    const c = await import('./admin/cheats');
    adminState = await c.loadAdminState(session).catch(() => c.defaultAdminState());
  }
  const shell = mountShell({ root, session, save, services, adminState, onExit: () => void start('You have been logged out.') });
  if (import.meta.env.DEV) (window as unknown as { __ef?: unknown }).__ef = { shell, services };
}

async function start(notice?: string): Promise<void> {
  try {
    const session = await auth.currentSession();
    if (session && !notice) {
      const save = await saves.load(session.accountId);
      if (save) return await enter(session, save);
    }
  } catch (e) { console.error('Resume failed', e); }
  mountLogin({ root, services, notice, onDone: (s, sv) => void enter(s, sv) });
}

void (async () => { services = await createGameServices(); auth = services.auth; saves = services.saves; await start(); })().catch((e) => {
  console.error(e);
  root.innerHTML = `<div style="padding:32px;color:#f3e9d2;font-family:system-ui;text-align:center"><h2>Emberfall could not start</h2><p>${String((e as Error).message ?? e)}</p><button onclick="location.reload()" style="padding:12px 20px">Reload</button></div>`;
});
