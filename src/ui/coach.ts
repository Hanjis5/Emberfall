// First-time player coach: one short pointer at a time with a Skip button. Stateless: the step comes from the save, the target from the DOM.
import type { PlayerSave } from '../core/types';
import { ftueStep } from '../engine/ftue';

interface Rule { sel: string; text: string; block?: boolean; dim?: boolean; gotIt?: string; ringOnly?: boolean; under?: boolean }
export interface CoachHost { getSave(): PlayerSave; getRoute(): string; skip(): void }

const CSS = `
.efco { position: fixed; inset: 0; z-index: 150; pointer-events: none; }
.efco[hidden] { display: none; }
.efco__blk { position: fixed; pointer-events: auto; }
.efco__ring { position: fixed; border-radius: 14px; border: 3px solid #ffd25a; pointer-events: none; }
.efco__ring.is-dim { box-shadow: 0 0 0 9999px rgba(2,4,10,.62); }
.efco__ring::after { content: ''; position: absolute; inset: -3px; border-radius: 16px; border: 3px solid #ffd25a; animation: efco-pulse 1.1s ease-out infinite; }
.efco__bub { position: fixed; width: 230px; padding: 8px 12px; border-radius: 12px; background: linear-gradient(180deg, #223558, #111c33); border: 2px solid #ffd25a; color: #fff3d6; font-weight: 700; font-size: 13px; line-height: 1.3; text-align: center; box-shadow: 0 6px 18px rgba(0,0,0,.6); pointer-events: auto; }
.efco__bub button { margin-top: 6px; min-height: 30px; padding: 0 16px; border-radius: 999px; border: 0; background: linear-gradient(180deg, #ffb347, #e0701c); color: #2a0d02; font-weight: 800; font-size: 12px; }
.efco__bub.is-pill { width: auto; max-width: 420px; display: flex; align-items: center; gap: 10px; padding: 2px 5px 2px 12px; border-radius: 999px; font-size: 12px; white-space: nowrap; }
.efco__bub.is-pill button { margin: 0; min-height: 24px; padding: 0 12px; }
.efco__skip { position: fixed; pointer-events: auto; min-height: 30px; padding: 0 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,.3); background: rgba(6,8,18,.8); color: #dfe8ff; font-weight: 700; font-size: 11px; }
@keyframes efco-pulse { from { opacity: .9; transform: scale(1); } to { opacity: 0; transform: scale(1.12); } }
`;

const $ = <T extends HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);

export function startCoach(host: CoachHost): () => void {
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
  const root = document.createElement('div'); root.className = 'efco'; root.hidden = true;
  const blk = [0, 1, 2, 3].map(() => { const d = document.createElement('div'); d.className = 'efco__blk'; return d; });
  const ring = document.createElement('div'); ring.className = 'efco__ring';
  const bub = document.createElement('div'); bub.className = 'efco__bub';
  const skip = document.createElement('button'); skip.className = 'efco__skip'; skip.type = 'button'; skip.textContent = 'Skip tutorial';
  skip.addEventListener('click', () => host.skip());
  skip.hidden = !host.getSave().flags.ftue;
  root.append(...blk, ring, bub, skip);
  document.body.append(root);

  const seen = new Set<string>();
  let queueAt = 0;
  const onClick = (e: Event) => { if ((e.target as HTMLElement).closest?.('[data-auto]')) seen.add('autofill'); };
  document.addEventListener('click', onClick, true);

  function battleRule(): Rule | null {
    const auto = $('[data-coach=auto]');
    if (!$('.efb') || !auto || auto.classList.contains('is-on')) return null;
    if (!seen.has('queue')) { queueAt ||= performance.now(); if (performance.now() - queueAt > 4500) seen.add('queue'); else return { sel: '.efb-queue', text: 'Turn order, left to right. The gold ring is whose turn it is.', gotIt: 'queue', under: true }; }
    if ($('.efb-u.is-target')) return { sel: '.efb-u.is-target', text: 'Tap an enemy to strike it.' };
    if (!$('.efb-skills')) return null;
    if ($('.efb')?.dataset.acted === '1') return { sel: '[data-coach=auto]', text: 'Nice! Tap AUTO and your squad fights on its own.' };
    return { sel: '.efb-skill:not([disabled])', text: 'Your turn! Pick a skill. The first one is free to use every turn.' };
  }

  function rule(): Rule | null {
    const save = host.getSave(), route = host.getRoute(), step = ftueStep(save);
    if ($('.efx-dlg') || $('.efs-ov')) return null;
    const modal = $('.ef-modal');
    const tab = (name: string, text: string): Rule | null => (modal ? null : { sel: `[data-coach-tab=${name}]`, text, block: true, dim: true });
    switch (step) {
      case 'fight':
        if (route === 'hearth') return modal ? null : { sel: '[data-coach=continue]', text: 'Your first fight awaits. Tap to begin.', block: true, dim: true };
        if (route === 'campaign') {
          if ($('.efc-fight')) return { sel: '.efc-fight', text: 'Tap Fight!', block: true, dim: true };
          if ($('.efc-row:not(.is-locked)')) return { sel: '.efc-row:not(.is-locked)', text: 'Pick your first stage.', block: true, dim: true };
          return { sel: '.efc-pin.is-current', text: 'Tap the glowing chapter.', block: true, dim: true };
        }
        return route === 'battle' ? battleRule() : null;
      case 'summon':
        if (route === 'battle') return $('.efb-res') ? { sel: '.efb-res .ef-modal__actions button', text: '', block: true, dim: true, ringOnly: true } : null;
        if (route === 'summon') {
          if ($('.efs-ov')) return null;
          if (modal) return { sel: '.ef-modal__actions .ef-btn--primary', text: 'Confirm. This one is on the house.', block: true, dim: true };
          return { sel: '.efs-pull', text: 'Your first summon is free and guaranteed Rare or better!', block: true, dim: true };
        }
        return tab('summon', 'Summon unlocked! Tap here.');
      case 'squad':
        if (route === 'squad') {
          if (seen.has('autofill') || $('[data-status]')?.textContent === 'Unsaved changes') return { sel: '[data-back]', text: 'Squad set! Tap Back.', block: true, dim: true };
          return { sel: '[data-auto]', text: 'Auto-fill picks your strongest four heroes.', block: true, dim: true };
        }
        if (route === 'heroes') return modal ? null : { sel: '.ef-squadstrip__edit', text: 'Open the squad editor.', block: true, dim: true };
        return tab('heroes', 'Time to build your squad. Tap Heroes.');
      case 'quest':
        if (route === 'quests') return { sel: '.efqu-card.is-ready .ef-btn--primary', text: 'Tap Claim to collect your reward.', block: true, dim: true };
        if (route === 'hearth') return modal ? null : { sel: '[data-coach=quests]', text: 'Daily Quests give free rewards. Open them.', block: true, dim: true };
        return tab('hearth', 'Back to camp.');
      default: {
        const ft = save.flags.ftue;
        const cs = save.progress.clearedStages;
        if (ft?.skipped || cs['c1s2'] || (!ft && !cs['c1s1'])) return null;
        if (route === 'battle') return $('.efb-res .ef-btn--primary') ? { sel: '.efb-res .ef-btn--primary', text: '', block: true, dim: true, ringOnly: true } : null;
        if (route === 'campaign' && $('.efc-fight')) return { sel: '.efc-fight', text: 'Tap Fight to start 1-2!' };
        if (modal) return null;
        if (route === 'campaign') {
          if ($('[data-stage="c1s2"]')) return { sel: '[data-stage="c1s2"]', text: 'Next fight: 1-2 Wick Has Opinions. Tap it!' };
          return { sel: '.efc-pin.is-current', text: 'Tap the glowing chapter.' };
        }
        if (route === 'hearth') return { sel: '[data-coach=continue]', text: 'Next fight: 1-2 Wick Has Opinions. Tap to go!' };
        if (route === 'quests' || route === 'inbox') return { sel: '[data-coach-tab=hearth]', text: 'Quests claimed! Back to camp for your next fight.' };
        return null;
      }
    }
  }

  let lastKey = '';
  function place(el: HTMLElement, x: number, y: number, w: number, h: number): void {
    el.style.left = `${x}px`; el.style.top = `${y}px`; el.style.width = `${w}px`; el.style.height = `${h}px`;
  }
  function tick(): void {
    const r = rule();
    const target = r ? $(r.sel) : null;
    const rect = target?.getBoundingClientRect();
    if (!r || !target || !rect || rect.width < 2 || rect.height < 2) { root.hidden = true; lastKey = ''; return; }
    const key = `${r.sel}|${r.text}|${Math.round(rect.left)}|${Math.round(rect.top)}|${Math.round(rect.width)}|${Math.round(rect.height)}|${$('.efb') ? 'b' : ''}`;
    if (key === lastKey && !root.hidden) return;
    lastKey = key; root.hidden = false;
    const pad = 4, vw = innerWidth, vh = innerHeight;
    const x = rect.left - pad, y = rect.top - pad, w = rect.width + 2 * pad, hh = rect.height + 2 * pad;
    place(ring, x, y, w, hh); ring.classList.toggle('is-dim', !!r.dim);
    if (r.block) {
      place(blk[0]!, 0, 0, vw, Math.max(0, y)); place(blk[1]!, 0, y + hh, vw, Math.max(0, vh - y - hh));
      place(blk[2]!, 0, y, Math.max(0, x), hh); place(blk[3]!, x + w, y, Math.max(0, vw - x - w), hh);
      blk.forEach((b) => { b.style.display = ''; });
    } else blk.forEach((b) => { b.style.display = 'none'; });
    bub.hidden = !!r.ringOnly;
    bub.replaceChildren(document.createTextNode(r.text));
    if (r.gotIt) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Got it';
      const k = r.gotIt; b.addEventListener('click', () => { seen.add(k); tick(); });
      if (!r.under) bub.append(document.createElement('br'));
      bub.append(b);
    }
    bub.classList.toggle('is-pill', !!r.under);
    if (r.under) {
      const bw = bub.offsetWidth || 300;
      bub.style.left = `${Math.max(8, Math.min(vw - bw - 8, rect.left + rect.width / 2 - bw / 2))}px`; bub.style.top = `${rect.bottom + 4}px`;
      const inB = !!$('.efb'); skip.style.left = inB ? '10px' : '92px'; skip.style.top = inB ? '54px' : 'auto'; skip.style.bottom = inB ? 'auto' : '8px';
      return;
    }
    const bh = bub.offsetHeight || 60;
    let by = y + hh + 10;
    if (by + bh > vh - 6) by = Math.max(6, y - bh - 10);
    if (y + hh + 10 + bh > vh - 6 && y - bh - 10 < 6) by = Math.min(vh - bh - 6, Math.max(6, y + hh / 2 - bh / 2));
    bub.style.left = `${Math.min(vw - 238, Math.max(8, x + w / 2 - 115))}px`; bub.style.top = `${by}px`;
    const inBattle = !!$('.efb');
    skip.style.left = inBattle ? '10px' : '92px'; skip.style.top = inBattle ? '54px' : 'auto'; skip.style.bottom = inBattle ? 'auto' : '8px';
  }
  const timer = window.setInterval(tick, 250);
  tick();
  return () => { clearInterval(timer); document.removeEventListener('click', onClick, true); root.remove(); st.remove(); };
}
