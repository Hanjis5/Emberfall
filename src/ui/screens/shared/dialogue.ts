// Skippable story overlay: typewriter lines with speaker plate. Resolves when finished or skipped.
import { parseLine } from './game';
import { esc, h, injectStyles } from './ui';
import './rewardView'; // ensures shared css is injected

export function showDialogue(lines: string[], opts: { title?: string; parent?: HTMLElement } = {}): { done: Promise<void>; close(): void } {
  const parsed = lines.map(parseLine);
  const root = h('div', 'efx-dlg');
  const parent = opts.parent ?? document.body;
  let idx = 0, timer = 0, typing = false, full = '', pos = 0, closed = false;
  let resolve!: () => void;
  const done = new Promise<void>((r) => { resolve = r; });
  root.innerHTML = `${opts.title ? `<div class="efx-dlg__title">${esc(opts.title)}</div>` : ''}<button type="button" class="ef-btn ef-btn--sm ef-btn--ghost efx-dlg__skip">Skip</button>
    <div class="efx-dlg__box"><div class="efx-dlg__speaker"></div><div class="efx-dlg__text"></div><div class="efx-dlg__foot"><span class="efx-dlg__count"></span><span class="efx-dlg__next">Tap to continue</span></div></div>`;
  const speaker = root.querySelector('.efx-dlg__speaker') as HTMLElement;
  const text = root.querySelector('.efx-dlg__text') as HTMLElement;
  const count = root.querySelector('.efx-dlg__count') as HTMLElement;
  const close = () => { if (closed) return; closed = true; clearInterval(timer); root.remove(); resolve(); };
  const show = () => {
    const l = parsed[idx];
    speaker.style.display = l.speaker ? '' : 'none';
    speaker.textContent = l.speaker ?? '';
    text.classList.toggle('is-narr', !l.speaker);
    full = l.text; pos = 0; typing = true; text.textContent = '';
    count.textContent = `${idx + 1} / ${parsed.length}`;
    clearInterval(timer);
    timer = window.setInterval(() => {
      pos += 2; text.textContent = full.slice(0, pos);
      if (pos >= full.length) { typing = false; clearInterval(timer); }
    }, 22);
  };
  const advance = () => {
    if (typing) { clearInterval(timer); typing = false; text.textContent = full; return; }
    if (++idx >= parsed.length) close(); else show();
  };
  root.querySelector('.efx-dlg__box')!.addEventListener('click', advance);
  (root.querySelector('.efx-dlg__skip') as HTMLElement).addEventListener('click', close);
  if (!parsed.length) { resolve(); return { done, close }; }
  parent.appendChild(root); show();
  return { done, close };
}
