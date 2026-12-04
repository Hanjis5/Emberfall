// Full-screen squad editor: arena with full-body art on top, windowed horizontal roster below.
import { inTutorial, markSquadDone } from '../../engine/ftue';
import type { Element, HeroDef, HeroInstance, Rarity, Role } from '../../core/types';
import type { Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { heroCardHTML, RARITY_LABEL } from '../../art/frames';
import { icon } from '../../art/icons';
import { arenaUrl, spriteUrl, thumbUrl } from '../../art/sprites';
import { computeStats, statsPower } from '../../engine/stats';
import { heroGear } from '../../engine/rewards';
import { injectStyles } from './shared/ui';
import { activeBonds, bondBonus, esc, fmtNum, h, heroRows, titleCase, type HeroRow } from '../util';

const ELEMENTS: Element[] = ['ember', 'tide', 'gale', 'verdant', 'umbra', 'radiant'];
const ROLES: Role[] = ['warden', 'striker', 'mystic', 'ranger', 'support'];
const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'ultra_rare'];
const RARITY_SHORT: Record<Rarity, string> = { common: 'C', uncommon: 'U', rare: 'R', ultra_rare: 'UR' };
const ROLE_ORDER: Record<Role, number> = { warden: 0, striker: 1, ranger: 2, mystic: 3, support: 4 };
// Stage positions (x%, feet y%): index 0 is the front line, nearest the middle like in battle.
const POS: [number, number][] = [[68, 70], [52, 77], [36, 68], [20, 75]];
const LABEL_ROW = 84; // arena y% where every name label sits, so the row stays level
const TITLES = new Set(['captain', 'duchess', 'matron', 'grandmother', 'abbot', 'seneschal', 'forgemaster', 'sir', 'lady', 'lord', 'brother', 'sister', 'madam', 'marshal', 'baroness', 'duke', 'dr', 'professor']);
const posName = (i: number) => (i === 0 ? 'Front' : i === MAX - 1 ? 'Back' : 'Mid');
/** Short on-stage name: drop honorifics; if still long, first name plus last initial. */
function stageName(name: string): string {
  const base = name.split(',')[0]!.trim();
  const words = base.split(/\s+/);
  const rest = words.length > 1 && TITLES.has(words[0]!.toLowerCase().replace('.', '')) ? words.slice(1) : words;
  const full = rest.join(' ');
  return full.length <= 13 || rest.length < 2 ? full : `${rest[0]} ${rest[rest.length - 1]![0]}.`;
}
const MAX = 4, PRESETS = 3;
const CARD_W = typeof innerHeight === 'number' && innerHeight >= 560 ? 104 : 74, GAP = 8, PAD = 10, ITEM_W = CARD_W + GAP;

const CSS = `
.efq { position: absolute; inset: 0; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; background: #07060d; overflow: hidden; color: var(--ef-text); user-select: none; -webkit-user-select: none; }
.efq-top { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 232px; gap: 8px; padding: calc(var(--ef-safe-top, 0px) + 6px) calc(var(--ef-safe-r, 0px) + 8px) 6px calc(var(--ef-safe-left, 0px) + 8px); min-height: 0; }
.efq-arena { position: relative; container-type: size; border-radius: 14px; overflow: hidden; border: 1px solid rgba(255,214,150,.28); background: #0b0a14 center / cover no-repeat; min-height: 0; }
.efq-arena::before { content: ''; position: absolute; inset: 0; background: radial-gradient(70% 60% at 45% 92%, rgba(255,200,120,.14), transparent 70%), linear-gradient(180deg, rgba(5,4,12,.35), rgba(5,4,12,.1) 40%, rgba(5,4,12,.55)); pointer-events: none; }
.efq-back { position: absolute; z-index: 30; left: 8px; top: 8px; display: flex; align-items: center; gap: 4px; height: 34px; padding: 0 12px 0 8px; border-radius: 999px; background: rgba(6,8,18,.78); border: 1px solid rgba(255,255,255,.2); color: #fff; font-weight: 800; font-size: 13px; }
.efq-back svg { width: 16px; height: 16px; }
.efq-title { position: absolute; z-index: 30; right: 12px; top: 10px; font-family: var(--ef-font-display); font-size: 16px; font-weight: 800; color: #ffe49a; text-shadow: 0 2px 0 #000, 0 0 10px #000; pointer-events: none; }
.efq-slot { position: absolute; left: calc(var(--x) * 1%); top: calc(var(--y) * 1%); width: 0; height: 0; z-index: calc(var(--y) * 1); touch-action: none; cursor: pointer; }
.efq-slot__ground { position: absolute; left: -15cqh; top: -3.4cqh; width: 30cqh; height: 7cqh; border-radius: 50%; background: radial-gradient(closest-side, rgba(0,0,0,.6), transparent); }
.efq-slot__img { position: absolute; left: 0; bottom: 0; height: 58cqh; width: auto; max-width: 40cqh; transform: translateX(-50%); object-fit: contain; pointer-events: none; -webkit-user-drag: none; filter: drop-shadow(0 0 1px rgba(255,244,220,.95)) drop-shadow(0 2px 3px rgba(0,0,0,.6)); }
.efq-slot__lbl { position: absolute; left: 0; top: calc((${LABEL_ROW} - var(--y)) * 1cqh); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; width: max-content; max-width: 15cqw; font-size: 10px; font-weight: 800; line-height: 1.15; color: #fff; text-shadow: 0 1px 2px #000, 0 0 4px #000; pointer-events: none; }
.efq-slot__lbl span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.efq-slot__lbl small { font-size: 9px; color: #ffd45e; font-weight: 800; }
.efq-slot__n { position: absolute; left: 0; top: -60cqh; padding: 1px 7px; display: grid; place-items: center; font-size: 9.5px; font-weight: 900; letter-spacing: .04em; text-transform: uppercase; border-radius: 9px; background: rgba(11,16,32,.9); border: 1.5px solid #ffd25a; color: #ffe49a; transform: translateX(-50%); pointer-events: none; }
.efq-slot.is-empty .efq-slot__ring { position: absolute; left: -9cqh; top: -29cqh; width: 18cqh; height: 18cqh; border-radius: 50%; border: 2px dashed rgba(255,226,160,.7); background: rgba(8,10,22,.45); display: grid; place-items: center; color: #ffe49a; font-size: clamp(8px, 3.6cqh, 12px); font-weight: 900; text-transform: uppercase; }
.efq-slot.is-empty .efq-slot__ring svg { width: 50%; height: 50%; }
.efq-slot.is-over .efq-slot__ground { background: radial-gradient(closest-side, rgba(255,214,120,.8), transparent); }
.efq-slot.is-over.is-empty .efq-slot__ring { border-color: #ffd25a; background: rgba(255,210,90,.25); }
.efq-slot.is-drag .efq-slot__img, .efq-slot.is-drag .efq-slot__lbl { opacity: .3; }
.efq-ghost { position: absolute; z-index: 60; height: 56cqh; width: auto; max-width: 40cqh; transform: translate(-50%, -85%); pointer-events: none; opacity: .92; filter: drop-shadow(0 0 8px rgba(255,214,120,.9)); }
.efq-side { display: flex; flex-direction: column; gap: 6px; min-height: 0; overflow: hidden; }
.efq-card { padding: 7px 10px; border-radius: 12px; background: rgba(12,16,34,.92); border: 1px solid rgba(255,255,255,.14); }
.efq-pow { text-align: center; }
.efq-pow__lbl { font-size: 9.5px; font-weight: 800; letter-spacing: .14em; color: var(--ef-text-faint); }
.efq-pow__val { font-family: var(--ef-font-display); font-size: 26px; font-weight: 800; line-height: 1.05; color: #ffe49a; }
.efq-pow__sub { font-size: 10.5px; color: var(--ef-text-dim); min-height: 13px; }
.efq-btn { height: 34px; border-radius: 10px; font-weight: 800; font-size: 13px; color: #fff; background: linear-gradient(180deg, #3a6fa8, #24466f); border: 1px solid rgba(255,255,255,.3); box-shadow: 0 3px 0 #0e2038; }
.efq-btn:active { transform: translateY(2px); box-shadow: 0 1px 0 #0e2038; }
.efq-btn--go { background: linear-gradient(180deg, #ffa24a, #e0661a); color: #2a1100; box-shadow: 0 3px 0 #7a3a08; }
.efq-presets { display: flex; align-items: center; gap: 5px; }
.efq-presets__lbl { font-size: 9.5px; font-weight: 800; letter-spacing: .1em; color: var(--ef-text-faint); margin-right: 2px; }
.efq-pre { flex: 1; height: 30px; border-radius: 8px; font-weight: 800; font-size: 12px; color: var(--ef-text-dim); background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.18); }
.efq-pre.is-full { color: #fff; border-color: rgba(120,190,255,.7); }
.efq-pre.is-on { background: rgba(255,210,90,.22); border-color: #ffd25a; color: #ffe49a; }
.efq-status { margin-top: 4px; min-height: 13px; text-align: center; font-size: 10.5px; font-weight: 800; color: var(--ef-text-faint); }
.efq-status.is-warn { color: #ffd25a; } .efq-status.is-ok { color: #8fe3a0; }
.efq-save { flex: 1.4; height: 30px; border-radius: 8px; font-weight: 800; font-size: 11.5px; color: #1a1000; background: linear-gradient(180deg, #ffd978, #e0a02a); border: 0; }
.efq-tray { min-width: 0; padding: 0 calc(var(--ef-safe-r, 0px) + 0px) calc(var(--ef-safe-bottom, 0px) + 6px) calc(var(--ef-safe-left, 0px) + 0px); background: linear-gradient(180deg, #121830, #090b18); border-top: 1px solid rgba(255,214,150,.25); }
.efq-filters { min-width: 0; display: flex; align-items: center; gap: 4px; padding: 6px 10px 4px; overflow-x: auto; scrollbar-width: none; }
.efq-filters::-webkit-scrollbar { display: none; }
.efq-sep { flex: none; width: 1px; height: 20px; margin: 0 4px; background: rgba(255,255,255,.2); }
.efq-chip { flex: none; min-width: 34px; height: 30px; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; gap: 3px; border-radius: 9px; font-size: 11.5px; font-weight: 800; color: var(--ef-text-dim); background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.16); }
.efq-chip svg { width: 17px; height: 17px; }
.efq-chip.is-on { color: #1a1000; background: linear-gradient(180deg, #ffe58f, #ffb52e); border-color: #fff; box-shadow: 0 0 0 2px rgba(255,210,90,.55), 0 0 10px rgba(255,190,70,.7); }
.efq-chip--clear { color: #fff; background: #b73a32; border-color: #ff9a8f; padding: 0 10px; }
.efq-chip--clear svg { width: 12px; height: 12px; }
.efq-chip[data-rarity=uncommon] { box-shadow: inset 0 -2px 0 #6fcf7f; } .efq-chip[data-rarity=rare] { box-shadow: inset 0 -2px 0 #4f9bff; } .efq-chip[data-rarity=ultra_rare] { box-shadow: inset 0 -2px 0 #ffb23a; } .efq-chip[data-rarity=common] { box-shadow: inset 0 -2px 0 #8d95a5; }
.efq-count { flex: none; margin-left: auto; padding-left: 8px; font-size: 10.5px; color: var(--ef-text-faint); white-space: nowrap; }
.efq-rail { position: relative; height: 128px; overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; -webkit-overflow-scrolling: touch; scrollbar-width: none; touch-action: pan-x; }
.efq-rail::-webkit-scrollbar { display: none; }
.efq-rail__in { position: relative; height: 100%; }
.efq-item { position: absolute; top: 4px; left: 0; width: ${CARD_W}px; contain: layout paint style; cursor: pointer; will-change: auto; }
.efq-item .ef-card { cursor: pointer; }
.efq-item__pow { margin-top: 3px; text-align: center; font-size: 10.5px; font-weight: 800; color: #ffe49a; line-height: 1; }
.efq-item__slot { position: absolute; z-index: 5; left: 50%; top: 26px; transform: translateX(-50%); padding: 1px 6px; border-radius: 9px; background: #ffd25a; color: #1a1000; font-size: 9.5px; font-weight: 900; line-height: 1.3; text-transform: uppercase; white-space: nowrap; pointer-events: none; }
.efq-empty { padding: 40px 20px; text-align: center; color: var(--ef-text-dim); }
@media (min-height: 560px) { .efq-rail { height: 176px; } }
`;

type SortKey = 'power' | 'level';
const PRESET_KEY = (acc: string) => `emberfall:squad-presets:${acc}`;

export const squadScreen: ScreenFactory = (c): Screen => {
  const ctx = c as ShellContext;
  const heroDefs = ctx.content.heroes, bonds = ctx.content.bonds;
  const getDef = (id: string) => heroDefs.find((x) => x.id === id);
  injectStyles('efq-css', CSS);

  let slots: string[] = ctx.getSave().squad.slice(0, MAX);
  const fRarity = new Set<Rarity>(), fElement = new Set<Element>(), fRole = new Set<Role>();
  let sort: SortKey = 'power';
  let activePreset = 0;
  let presets: string[][] = loadPresets();
  let rows: HeroRow[] = [];
  let listed: HeroRow[] = [];
  const dead = { v: false };
  const listeners: (() => void)[] = [];

  function loadPresets(): string[][] {
    try {
      const raw = JSON.parse(localStorage.getItem(PRESET_KEY(ctx.session.accountId)) ?? '[]') as unknown;
      const arr = Array.isArray(raw) ? raw : [];
      return Array.from({ length: PRESETS }, (_, i) => (Array.isArray(arr[i]) ? (arr[i] as unknown[]).filter((x): x is string => typeof x === 'string') : []));
    } catch { return Array.from({ length: PRESETS }, () => []); }
  }
  const savePresets = () => { try { localStorage.setItem(PRESET_KEY(ctx.session.accountId), JSON.stringify(presets)); } catch { /* storage full or blocked */ } };

  const el = h('div', 'efq');
  el.innerHTML = `
    <div class="efq-top">
      <div class="efq-arena" data-arena style="background-image:url(${arenaUrl(1)})">
        <button class="efq-back" type="button" data-back><span style="display:inline-grid;transform:scaleX(-1)">${icon('chevron', 16)}</span><span>Back</span></button>
        <div class="efq-title">Squad</div>
      </div>
      <div class="efq-side">
        <div class="efq-card efq-pow"><div class="efq-pow__lbl">TEAM POWER</div><div class="efq-pow__val" data-power>0</div><div class="efq-pow__sub" data-sub></div></div>
        <button class="efq-btn efq-btn--go" type="button" data-auto>Auto-fill best team</button>
        <div class="efq-card"><div class="efq-presets"><span class="efq-presets__lbl">TEAMS</span>${Array.from({ length: PRESETS }, (_, i) => `<button class="efq-pre" type="button" data-pre="${i}">${i + 1}</button>`).join('')}<button class="efq-save" type="button" data-save>Save</button></div><div class="efq-status" data-status></div></div>
      </div>
    </div>
    <div class="efq-tray">
      <div class="efq-filters" data-filters></div>
      <div class="efq-rail" data-rail><div class="efq-rail__in" data-in></div></div>
    </div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const arena = q('[data-arena]'), rail = q('[data-rail]'), railIn = q('[data-in]'), filters = q('[data-filters]');

  // ---------------------------------------------------------------- helpers
  const inst = (uid: string): HeroInstance | undefined => ctx.getSave().heroes.find((x) => x.uid === uid);
  function teamPower(uids: string[]): { total: number; bonusNames: string[] } {
    const save = ctx.getSave();
    const members = uids.map((u) => inst(u)).filter((x): x is HeroInstance => !!x);
    const act = activeBonds(bonds, members.map((m) => m.defId));
    const bonus = bondBonus(act);
    let total = 0;
    for (const m of members) { const d = getDef(m.defId); if (d) total += statsPower(computeStats(d, m, heroGear(save, m), bonus)); }
    return { total, bonusNames: act.map((b) => b.name) };
  }
  let dirty = false;
  const commit = () => {
    dirty = true;
    ctx.update((s) => ({ ...s, squad: [...slots] }));
    paintStage(); refreshRail(); paintPresets();
  };

  // ---------------------------------------------------------------- arena
  const slotEls: HTMLElement[] = [];
  for (let i = 0; i < MAX; i++) {
    const s = h('div', 'efq-slot');
    s.style.setProperty('--x', String(POS[i]![0])); s.style.setProperty('--y', String(POS[i]![1]));
    s.dataset.i = String(i);
    arena.append(s); slotEls.push(s);
  }
  function paintStage(): void {
    slotEls.forEach((s, i) => {
      const u = slots[i]; const m = u ? inst(u) : undefined; const d = m && getDef(m.defId);
      s.classList.toggle('is-empty', !d);
      if (d && m) {
        s.innerHTML = `<div class="efq-slot__ground"></div><img class="efq-slot__img" src="${spriteUrl('player', d.id)}" alt="" draggable="false"><div class="efq-slot__n">${posName(i)}</div>` +
          `<div class="efq-slot__lbl" title="${esc(d.name)}"><span>${esc(stageName(d.name))}</span><small>Lv ${m.level}</small></div>`;
      } else {
        s.innerHTML = `<div class="efq-slot__ground"></div><div class="efq-slot__ring">${i === slots.length ? icon('plus', 22) : posName(i)}</div>`;
      }
    });
    const { total, bonusNames } = teamPower(slots);
    q('[data-power]').textContent = fmtNum(total);
    q('[data-sub]').textContent = `${slots.length} / ${MAX} heroes${bonusNames.length ? ` · ${bonusNames[0]}${bonusNames.length > 1 ? ` +${bonusNames.length - 1}` : ''}` : ''}`;
  }

  function removeAt(i: number): void {
    if (slots.length <= 1) return ctx.toast('The squad needs at least one hero.', 'bad');
    slots = slots.filter((_, k) => k !== i); commit();
  }

  // Tap removes, dragging onto another slot swaps (an empty slot moves the hero to the back of the line).
  let drag: { i: number; sx: number; sy: number; moved: boolean; ghost?: HTMLImageElement; pid: number } | null = null;
  const slotAt = (x: number, y: number): number => {
    let best = -1, bd = Infinity;
    slotEls.forEach((s, i) => {
      const r = s.getBoundingClientRect(); const cx = r.left, d = Math.abs(x - cx) + Math.abs(y - r.top) * 0.15;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  };
  arena.addEventListener('pointerdown', (e) => {
    let i = -1;
    slotEls.forEach((el, k) => {
      if (k >= slots.length) return;
      const r = el.getBoundingClientRect();
      const img = el.querySelector('img')?.getBoundingClientRect();
      const box = img && img.width ? img : { left: r.left - 30, right: r.left + 30, top: r.top - 100, bottom: r.top + 20 };
      if (e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom + 14) i = k;
    });
    if (i < 0) return;
    drag = { i, sx: e.clientX, sy: e.clientY, moved: false, pid: e.pointerId };
    arena.setPointerCapture(e.pointerId);
  });
  arena.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 10) {
      drag.moved = true;
      const d = getDef(inst(slots[drag.i]!)?.defId ?? '');
      if (d) { const g = new Image(); g.className = 'efq-ghost'; g.src = spriteUrl('player', d.id); arena.append(g); drag.ghost = g; }
      slotEls[drag.i]!.classList.add('is-drag');
    }
    if (drag.moved && drag.ghost) {
      const r = arena.getBoundingClientRect();
      drag.ghost.style.left = `${e.clientX - r.left}px`; drag.ghost.style.top = `${e.clientY - r.top}px`;
      const over = Math.min(slotAt(e.clientX, e.clientY), MAX - 1);
      slotEls.forEach((s, k) => s.classList.toggle('is-over', k === over && k !== drag!.i));
    }
  });
  const endDrag = (e: PointerEvent, cancel: boolean) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag; drag = null;
    d.ghost?.remove();
    slotEls.forEach((s) => s.classList.remove('is-over', 'is-drag'));
    if (cancel) return;
    if (!d.moved) { removeAt(d.i); return; }
    const to = Math.min(slotAt(e.clientX, e.clientY), MAX - 1);
    if (to === d.i) return;
    const next = [...slots];
    if (to >= next.length) { const [m] = next.splice(d.i, 1); next.push(m!); }
    else { [next[d.i], next[to]] = [next[to]!, next[d.i]!]; }
    slots = next; commit();
  };
  arena.addEventListener('pointerup', (e) => endDrag(e, false));
  arena.addEventListener('pointercancel', (e) => endDrag(e, true));
  q('[data-back]').addEventListener('click', (e) => { e.stopPropagation(); ctx.navigate('heroes'); });
  q('[data-back]').addEventListener('pointerdown', (e) => e.stopPropagation());

  // ---------------------------------------------------------------- auto-fill and presets
  function autoFill(): void {
    const save = ctx.getSave();
    const pool = [...rows].sort((a, b) => b.power - a.power).slice(0, 14);
    if (!pool.length) return;
    let best: HeroRow[] = [], bestV = -1;
    const n = Math.min(MAX, pool.length);
    const pick = (start: number, cur: HeroRow[]): void => {
      if (cur.length === n) {
        const bonus = bondBonus(activeBonds(bonds, cur.map((r) => r.def.id)));
        let v = 0;
        for (const r of cur) v += statsPower(computeStats(r.def, r.inst, heroGear(save, r.inst), bonus));
        if (v > bestV) { bestV = v; best = [...cur]; }
        return;
      }
      for (let i = start; i < pool.length; i++) { cur.push(pool[i]!); pick(i + 1, cur); cur.pop(); }
    };
    pick(0, []);
    slots = best.sort((a, b) => ROLE_ORDER[a.def.role] - ROLE_ORDER[b.def.role] || b.power - a.power).map((r) => r.inst.uid);
    commit();
    if (inTutorial(ctx.getSave())) { presets[activePreset] = [...slots]; dirty = false; savePresets(); paintPresets(); }
  }
  function paintPresets(): void {
    el.querySelectorAll<HTMLElement>('[data-pre]').forEach((b) => {
      const i = Number(b.dataset.pre);
      b.classList.toggle('is-on', i === activePreset);
      b.classList.toggle('is-full', (presets[i]?.length ?? 0) > 0);
    });
    const st = q('[data-status]'), saved = presets[activePreset] ?? [];
    const same = saved.length === slots.length && saved.every((u, k) => u === slots[k]);
    const empty = !saved.length && !slots.length;
    st.className = `efq-status${same && saved.length ? ' is-ok' : ' is-warn'}`;
    st.textContent = empty ? `Team ${activePreset + 1} is empty` : same ? `Team ${activePreset + 1} saved` : dirty ? 'Unsaved changes' : '';
  }
  q('[data-auto]').addEventListener('click', autoFill);
  el.querySelectorAll<HTMLElement>('[data-pre]').forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.dataset.pre);
    activePreset = i;
    const have = new Set(ctx.getSave().heroes.map((x) => x.uid));
    const list = (presets[i] ?? []).filter((u) => have.has(u)).slice(0, MAX);
    if (!list.length) { paintPresets(); return; }
    slots = list; commit(); dirty = false; paintPresets();
  }));
  q('[data-save]').addEventListener('click', () => {
    presets[activePreset] = [...slots]; dirty = false; savePresets(); paintPresets();
  });

  // ---------------------------------------------------------------- filters
  function paintFilters(): void {
    const chip = (kind: string, val: string, inner: string, on: boolean, extra = '') => `<button class="efq-chip${on ? ' is-on' : ''}" type="button" data-k="${kind}" data-v="${val}" ${extra}>${inner}</button>`;
    const any = fRarity.size + fElement.size + fRole.size > 0;
    filters.innerHTML =
      (any ? `<button class="efq-chip efq-chip--clear" type="button" data-k="clear" data-v="all" aria-label="Clear filters">${icon('close', 12)} Clear</button>` : '') +
      RARITIES.map((r) => chip('rarity', r, RARITY_SHORT[r], fRarity.has(r), `data-rarity="${r}" aria-label="${RARITY_LABEL[r]}"`)).join('') + '<span class="efq-sep"></span>' +
      ELEMENTS.map((e) => chip('element', e, icon(e, 17), fElement.has(e), `aria-label="${titleCase(e)}"`)).join('') + '<span class="efq-sep"></span>' +
      ROLES.map((r) => chip('role', r, icon(r, 17), fRole.has(r), `aria-label="${titleCase(r)}"`)).join('') + '<span class="efq-sep"></span>' +
      chip('sort', 'power', 'Power', sort === 'power') + chip('sort', 'level', 'Level', sort === 'level') +
      `<span class="efq-count" data-count></span>`;
  }
  filters.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-k]');
    if (!b) return;
    const k = b.dataset.k!, v = b.dataset.v!;
    const toggle = <T>(set: Set<T>, x: T) => { if (set.has(x)) set.delete(x); else set.add(x); };
    if (k === 'clear') { fRarity.clear(); fElement.clear(); fRole.clear(); }
    else if (k === 'rarity') toggle(fRarity, v as Rarity); else if (k === 'element') toggle(fElement, v as Element);
    else if (k === 'role') toggle(fRole, v as Role); else if (k === 'sort') sort = v as SortKey;
    paintFilters(); relist();
  });

  // ---------------------------------------------------------------- windowed roster
  const live = new Map<number, HTMLElement>();
  function itemHTML(r: HeroRow): string {
    return heroCardHTML(r.def, { width: CARD_W, level: r.inst.level, stars: r.inst.stars, lite: true, hideName: false }).replace('loading="lazy"', 'loading="eager"') +
      `<div class="efq-item__pow">${fmtNum(r.power)}</div>`;
  }
  function mountItem(i: number): void {
    const r = listed[i]; if (!r) return;
    const d = h('div', 'efq-item', itemHTML(r));
    d.style.transform = `translateX(${PAD + i * ITEM_W}px)`;
    d.dataset.i = String(i);
    live.set(i, d); railIn.append(d);
    markSel(d, r);
  }
  function markSel(d: HTMLElement, r: HeroRow): void {
    const at = slots.indexOf(r.inst.uid);
    d.querySelector('.ef-card')?.classList.toggle('ef-card--selected', at >= 0);
    d.querySelector('.efq-item__slot')?.remove();
    if (at >= 0) d.append(h('div', 'efq-item__slot', `\u2713 ${posName(at)}`));
  }
  function refreshRail(): void { live.forEach((d, i) => { const r = listed[i]; if (r) markSel(d, r); }); }
  let raf = 0;
  function windowRail(): void {
    raf = 0;
    const left = rail.scrollLeft, w = rail.clientWidth || 600;
    const first = Math.max(0, Math.floor((left - PAD) / ITEM_W) - 3);
    const last = Math.min(listed.length - 1, Math.ceil((left + w) / ITEM_W) + 3);
    for (const [i, d] of live) if (i < first || i > last) { d.remove(); live.delete(i); }
    for (let i = first; i <= last; i++) if (!live.has(i)) mountItem(i);
  }
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(windowRail); };
  rail.addEventListener('scroll', onScroll, { passive: true });
  listeners.push(() => rail.removeEventListener('scroll', onScroll));
  function relist(): void {
    const save = ctx.getSave();
    rows = heroRows(save, getDef);
    listed = rows.filter((r) => (!fRarity.size || fRarity.has(r.def.rarity)) && (!fElement.size || fElement.has(r.def.element)) && (!fRole.size || fRole.has(r.def.role)));
    listed.sort((a, b) => (sort === 'level' ? b.inst.level - a.inst.level : 0) || b.power - a.power || a.def.name.localeCompare(b.def.name));
    live.forEach((d) => d.remove()); live.clear();
    railIn.style.width = `${PAD * 2 + listed.length * ITEM_W}px`;
    rail.scrollLeft = 0;
    const cnt = el.querySelector('[data-count]'); if (cnt) cnt.textContent = fRarity.size + fElement.size + fRole.size ? `Filtered: ${listed.length} of ${rows.length}` : `${listed.length} of ${rows.length}`;
    railIn.querySelector('.efq-empty')?.remove();
    if (!listed.length) railIn.append(h('div', 'efq-empty', rows.length ? 'No heroes match these filters.' : 'No heroes yet. Summon some at the Lantern Rift.'));
    windowRail();
  }
  rail.addEventListener('click', (e) => {
    const it = (e.target as HTMLElement).closest<HTMLElement>('.efq-item');
    if (!it) return;
    const r = listed[Number(it.dataset.i)]; if (!r) return;
    const at = slots.indexOf(r.inst.uid);
    if (at >= 0) return removeAt(at);
    if (slots.length >= MAX) return ctx.toast('Squad is full. Tap a squad member to remove them.', 'bad');
    slots = [...slots, r.inst.uid]; commit();
  });

  // Warm the cache for every owned hero in small idle batches so scrolling never waits on a decode.
  const preload = (): void => {
    const urls = rows.map((r) => thumbUrl('player', r.def.id, 'sm'));
    let k = 0; const keep: HTMLImageElement[] = [];
    const tick = () => {
      if (dead.v) return;
      for (let n = 0; n < 6 && k < urls.length; n++, k++) { const im = new Image(); im.decoding = 'async'; im.src = urls[k]!; keep.push(im); }
      if (k < urls.length) setTimeout(tick, 60);
    };
    tick();
  };

  paintFilters(); relist(); paintStage(); paintPresets(); preload();
  window.addEventListener('resize', onScroll); listeners.push(() => window.removeEventListener('resize', onScroll));
  return { el, destroy() { ctx.update((s) => markSquadDone(s)); dead.v = true; listeners.forEach((f) => f()); if (raf) cancelAnimationFrame(raf); } };
};
