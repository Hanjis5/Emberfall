// The Hearth: living campfire home screen.
import { refreshEvents } from './shared/events';
import { inTutorial, isUnlocked } from '../../engine/ftue';
import { bossAttemptsLeft, trialsUnlocked } from '../../engine/modes';
import { arenaUnlocked } from '../../engine/arena';
import type { Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { mountSprite, spriteUrl, SPRITE_SCALE } from '../../art/sprites';
import { heroCardHTML } from '../../art/frames';
import { icon } from '../../art/icons';
import { campQuips } from '../../data/story';
import { mulberry32 } from '../../core/rng';
import { shopCatalog, cooldownRemaining } from '../../services/store';
import { getCounter } from '../../engine/rewards';
import { button, claimableCount, esc, fmtCountdown, h, hearthLevel, nextUnclearedStage } from '../util';

/** Pick a quip that mentions the hero when one exists, else any. */
export function quipFor(heroName: string, rng: () => number, quipsIn: string[] = campQuips): string {
  const first = heroName.split(' ')[0].toLowerCase();
  const own = quipsIn.filter((q) => q.toLowerCase().includes(first));
  const pool = own.length ? own : quipsIn;
  return pool[Math.floor(rng() * pool.length) % pool.length] ?? '...';
}

const SEATS = [{ x: 0.17, y: 0.66 }, { x: 0.33, y: 0.86 }, { x: 0.68, y: 0.86 }, { x: 0.8, y: 0.66 }] as const;

export const hearthScreen: ScreenFactory = (c): Screen => {
  const ctx = c as ShellContext;
  const save = ctx.getSave();
  const { chapters, quests } = ctx.content;
  const getHero = (id: string) => ctx.content.heroes.find((x) => x.id === id);
  const el = h('div', 'ef-screen ef-screen--bleed ef-hearth');
  const level = hearthLevel(save, chapters);

  // ----- scene
  const scene = h('div', 'ef-hearth__scene');
  scene.style.backgroundImage = `url(${import.meta.env.BASE_URL}art/bg/hearth.jpg)`;
  const seats = h('div', 'ef-hearth__seats');
  const bubble = h('div', 'ef-bubble ef-hidden');
  scene.append(seats, bubble);

  let bubbleTimer: ReturnType<typeof setTimeout> | undefined;
  const squad = save.squad.map((uid) => save.heroes.find((x) => x.uid === uid)).filter((x) => !!x);
  squad.slice(0, SEATS.length).forEach((inst, i) => {
    const def = getHero(inst!.defId);
    if (!def) return;
    const seat = SEATS[i];
    const b = h('button', 'ef-seat');
    b.type = 'button';
    b.setAttribute('aria-label', `${def.name}: tap to talk`);
    b.style.left = `${seat.x * 100}%`; b.style.top = `${seat.y * 100}%`; b.style.setProperty('--uh', `${34 * (SPRITE_SCALE[def.id] ?? 1)}cqh`);
    b.style.setProperty('--d', `${-i * 0.9}s`);
    const inner = h('div', 'ef-seat__inner');
    mountSprite(inner, spriteUrl('player', def.id), heroCardHTML(def, { width: 74, mini: true, level: inst!.level }), 'ef-seat__img');
    b.append(inner, h('div', 'ef-seat__name', esc(def.name.split(',')[0]!)));
    b.addEventListener('click', () => {
      b.classList.remove('is-talk'); void b.offsetWidth; b.classList.add('is-talk');
      const q = quipFor(def.name, mulberry32(ctx.newSeed('quip')));
      bubble.innerHTML = `<div class="ef-bubble__who">${esc(def.name)}</div><div>${esc(q)}</div>`;
      bubble.classList.remove('ef-hidden', 'ef-pop-in'); void bubble.offsetWidth;
      const sw = scene.clientWidth, sh = scene.clientHeight;
      const bw = bubble.offsetWidth, bh = bubble.offsetHeight;
      const anchorX = seat.x * sw;
      const leftPx = Math.max(10, Math.min(sw - bw - 10, anchorX - bw / 2));
      const tailX = Math.max(18, Math.min(bw - 18, anchorX - leftPx));
      const spriteH = sh * 0.34 * (SPRITE_SCALE[def.id] ?? 1);
      const topPx = Math.max(48, Math.min(sh - bh - 12, seat.y * sh - spriteH - bh - 12));
      bubble.style.left = `${leftPx}px`;
      bubble.style.top = `${topPx}px`;
      bubble.style.setProperty('--tail-x', `${tailX}px`);
      bubble.classList.add('ef-pop-in');
      clearTimeout(bubbleTimer);
      bubbleTimer = setTimeout(() => bubble.classList.add('ef-hidden'), 5200);
    });
    seats.append(b);
  });

  // ----- overlays on the scene
  const hud = h('div', 'ef-hearth__hud');
  hud.innerHTML = `<div class="ef-hearth__name"><div class="ef-label">Lantern-Bearer</div><div class="ef-h2">${esc(save.displayName)}</div>` +
    `<div class="ef-caption">Hearth fire: ${level}/6</div></div>`;
  scene.append(hud);

  // ----- actions
  const actions = h('div', 'ef-hearth__actions');
  const stage = nextUnclearedStage(save, chapters);
  const cont = button(
    stage ? `<span class="ef-btn__stack"><span>Continue Campaign</span><small>${esc(stage.name)}</small></span>` : '<span class="ef-btn__stack"><span>Campaign Complete</span><small>Replay any stage</small></span>',
    'ef-btn--primary ef-btn--lg ef-btn--block',
    () => ctx.navigate('campaign', stage ? { stage: stage.id, stageId: stage.id, chapter: String(stage.chapter) } : {}),
  );
  cont.dataset.coach = 'continue';
  actions.append(cont);

  const row = h('div', 'ef-flex ef-gap-2');
  const dq = button(`${icon('quest', 18)} Daily Quests`, 'ef-btn--secondary ef-grow', () => ctx.navigate('quests'));
  dq.dataset.coach = 'quests';
  if (!isUnlocked(save, 'quests')) dq.classList.add('is-locked');
  row.append(dq);

  let trialsBtn: HTMLButtonElement | null = null;
  if (!inTutorial(save)) {
    const open = trialsUnlocked(save);
    const tr = button(`${icon('weapon', 18)} Trials`, 'ef-btn--secondary ef-btn--block', () => (open ? ctx.navigate('trials') : ctx.toast('Trials open after you defeat the boss of Chapter 2.')));
    tr.dataset.coach = 'trials';
    if (!open) tr.classList.add('is-locked');
    trialsBtn = tr;
  }

  const paintBadges = () => {
    const s = ctx.getSave();
    const claim = claimableCount(s, quests);
    dq.innerHTML = `${icon('quest', 18)} Daily Quests${claim > 0 ? ` <span class="ef-badge ef-badge--count">${claim}</span>` : ''}`;
    if (trialsBtn) {
      const ready = trialsUnlocked(s) && bossAttemptsLeft(s) >= 3;
      trialsBtn.innerHTML = `${icon('weapon', 18)} Trials${ready ? ' <span class="ef-badge ef-badge--count">!</span>' : ''}`;
    }
  };
  paintBadges();

  const chest = shopCatalog.find((i) => i.kind === 'daily_chest');
  let chestBtn: HTMLButtonElement | null = null;
  const paintChest = () => {
    if (!chest || !chestBtn) return;
    const wait = cooldownRemaining(ctx.getSave(), chest.sku, ctx.now());
    chestBtn.innerHTML = wait > 0 ? `${icon('gold', 18)} Chest in ${fmtCountdown(wait)}` : `${icon('gold', 18)} Free Chest`;
    chestBtn.classList.toggle('is-disabled', wait > 0);
    chestBtn.classList.toggle('ef-btn--gold', wait <= 0);
    chestBtn.classList.toggle('ef-btn--secondary', wait > 0); // secondary overrides gold's gradient but not its dark text
  };
  if (chest && isUnlocked(save, 'shop')) {
    chestBtn = button('', 'ef-btn--secondary ef-grow', () => {
      try {
        const before = ctx.getSave().currencies;
        const r = ctx.economy.claimDailyChest(ctx.getSave());
        ctx.update(() => r.save);
        ctx.toast(`Hearth chest: +${(r.save.currencies.gold - before.gold).toLocaleString('en-US')} gold, +${r.save.currencies.diamonds - before.diamonds} gems`, 'good');
        paintChest();
        paintBadges();
      } catch (e) { ctx.toast((e as Error).message ?? String(e), 'bad'); }
    });
    row.append(chestBtn);
    paintChest();
  }
  actions.append(row);
  // Arena exists only in online builds (the server decides every fight); with VITE_ONLINE=0 there is no button and no screen.
  let arenaBtn: HTMLButtonElement | null = null;
  if (!inTutorial(save) && (ctx as ShellContext).services.cloud) {
    const open = arenaUnlocked(save);
    arenaBtn = button(`${icon('striker', 18)} Arena`, 'ef-btn--secondary ef-btn--block', () => (open ? ctx.navigate('arena') : ctx.toast('Arena opens after you clear stage 3-5.')));
    arenaBtn.dataset.coach = 'arena';
    if (!open) arenaBtn.classList.add('is-locked');
  }
  let eventsBtn: HTMLButtonElement | null = null;
  if (!inTutorial(save) && (ctx as ShellContext).services.cloud) {
    eventsBtn = button(`${icon('star', 18)} Events`, 'ef-btn--secondary ef-btn--block', () => ctx.navigate('events'));
    eventsBtn.dataset.coach = 'events';
    void refreshEvents((ctx as ShellContext).services.cloud, ctx.now());
  }
  if (eventsBtn) actions.append(eventsBtn);
  if (trialsBtn && arenaBtn) { const r2 = h('div', 'ef-flex ef-gap-2'); trialsBtn.classList.remove('ef-btn--block'); trialsBtn.classList.add('ef-grow'); arenaBtn.classList.remove('ef-btn--block'); arenaBtn.classList.add('ef-grow'); r2.append(trialsBtn, arenaBtn); actions.append(r2); }
  else if (trialsBtn) actions.append(trialsBtn);
  else if (arenaBtn) actions.append(arenaBtn);

  // login streak progress
  const days = getCounter(save, 'login_days');
  const goal = days < 7 ? 7 : 30;
  const pct = Math.min(100, Math.round((Math.min(days, goal) / goal) * 100));
  const streak = h('div', 'ef-panel ef-panel--inset ef-hearth__streak');
  streak.innerHTML = `<div class="ef-flex" style="justify-content:space-between"><span class="ef-label">Hearth days</span><span class="ef-small ef-num">${days} / ${goal} <span class="ef-dim">${goal === 7 ? 'Hearth Keeper' : 'Eternal Flame'}</span></span></div>` +
    `<div class="ef-progress ef-progress--thin"><div class="ef-progress__fill" style="width:${pct}%"></div></div>`;
  actions.append(streak);

  el.append(scene, actions);
  const timer = setInterval(() => { paintChest(); paintBadges(); }, 1000);
  return { el, destroy() { clearInterval(timer); clearTimeout(bubbleTimer); } };
};
