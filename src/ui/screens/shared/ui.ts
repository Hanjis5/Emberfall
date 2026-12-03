// Tiny DOM + formatting helpers private to UI Engineer B's screens (no dependency on other UI modules).
export const esc = (s: string): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function btn(label: string, cls: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement {
  const b = h('button', `ef-btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', () => onClick(b));
  return b;
}

export const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');

export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

/** Timer registry so screens can clear everything in destroy(). */
export class Timers {
  private ids = new Set<number>();
  private ivs = new Set<number>();
  dead = false;
  timeout(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => { this.ids.delete(id); if (!this.dead) fn(); }, ms);
    this.ids.add(id); return id;
  }
  interval(fn: () => void, ms: number): number {
    const id = window.setInterval(() => { if (!this.dead) fn(); }, ms);
    this.ivs.add(id); return id;
  }
  sleep(ms: number): Promise<void> { return new Promise((res) => { this.timeout(res, ms); }); }
  clear(): void {
    this.dead = true;
    this.ids.forEach((i) => clearTimeout(i)); this.ivs.forEach((i) => clearInterval(i));
    this.ids.clear(); this.ivs.clear();
  }
}

const injected = new Set<string>();
export function injectStyles(id: string, css: string): void {
  if (injected.has(id) && document.getElementById(id)) return;
  injected.add(id);
  const s = document.createElement('style');
  s.id = id; s.textContent = css;
  document.head.appendChild(s);
}
