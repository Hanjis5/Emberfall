// Test-build FPS meter: frames per second, worst frame and janky frames over the last second. Tap to hide.
export function startFpsMeter(host: HTMLElement): () => void {
  const el = document.createElement('div');
  el.setAttribute('style', 'position:fixed;left:calc(env(safe-area-inset-left,0px) + 4px);bottom:calc(env(safe-area-inset-bottom,0px) + 2px);z-index:99999;padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.65);color:#9bf0b0;font:700 10px/1.2 monospace;pointer-events:auto;opacity:.85');
  el.addEventListener('click', () => el.remove());
  host.append(el);
  let last = performance.now(), frames = 0, worst = 0, jank = 0, since = last, raf = 0;
  const tick = (t: number) => {
    const d = t - last; last = t; frames++; if (d > worst) worst = d; if (d > 33) jank++;
    if (t - since >= 1000) {
      const fps = Math.round((frames * 1000) / (t - since));
      el.textContent = `${fps} fps  worst ${worst.toFixed(0)}ms  jank ${jank}`;
      el.style.color = fps >= 55 ? '#9bf0b0' : fps >= 40 ? '#ffd25a' : '#ff8a80';
      frames = 0; worst = 0; jank = 0; since = t;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => { cancelAnimationFrame(raf); el.remove(); };
}
