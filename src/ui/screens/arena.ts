// Arena (async PvP). Online builds only: the server snapshots both squads, replays the fight and decides the result.
// This screen sets the defense, lists opponents, and animates the server's replay of the locked fight.
import type { AppContext, Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import type { ArenaBoard, ArenaFinish, ArenaMe, ArenaOpponent, ArenaStart } from '../../services/remote/cloud';
import { arenaFight, ARENA_TIERS, ARENA_UNLOCK_STAGE, type ArenaSnapshot } from '../../engine/arena';
import { thumbUrl } from '../../art/sprites';
import { icon } from '../../art/icons';
import { chipsHTML } from './shared/rewardView';
import { buildSquad } from './shared/game';
import { cloudError } from './cloudPanel';
import { btn, esc, fmt, h, injectStyles, Timers } from './shared/ui';

const CSS = `
.efar { display: flex; flex-direction: column; gap: 8px; }
.efar__head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.efar__stat { font-size: 12px; color: var(--ef-text-dim); }
.efar__stat b { color: var(--ef-gold-hi); font-size: 15px; }
.efar__cols { display: grid; grid-template-columns: minmax(220px, 0.8fr) minmax(0, 1.2fr); gap: 8px; align-items: start; }
@media (max-width: 700px) { .efar__cols { grid-template-columns: 1fr; } }
.efar__squad { display: flex; gap: 4px; flex-wrap: wrap; }
.efar__chip { width: 46px; text-align: center; font-size: 10px; line-height: 1.1; }
.efar__chip img { width: 46px; height: 52px; object-fit: cover; object-position: 50% 0; border-radius: 8px; border: 1px solid var(--ef-line); background: #0b0710; display: block; }
.efar__opp { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; align-items: center; padding: 6px 8px; border-radius: 10px; background: rgba(255,255,255,.04); margin-bottom: 4px; }
.efar__opp b { font-size: 14px; }
.efar__bot { font-size: 9px; padding: 1px 5px; border-radius: 6px; background: #3a4a66; color: #cfe0ff; letter-spacing: .06em; margin-left: 4px; }
.efar__log { font-size: 11px; color: var(--ef-text-dim); display: grid; gap: 2px; }
.efar__pick { display: grid; grid-template-columns: repeat(auto-fill, minmax(86px, 1fr)); gap: 4px; max-height: 210px; overflow-y: auto; }
.efar__pick button { padding: 3px; border-radius: 8px; border: 1px solid var(--ef-line); background: rgba(255,255,255,.05); color: inherit; font-size: 10px; cursor: pointer; }
.efar__pick button.is-on { outline: 2px solid var(--ef-gold-hi); background: rgba(244,193,80,.18); }
.efar__fight { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; min-width: 300px; }
.efar__unit { font-size: 11px; margin-bottom: 4px; } .efar__bar { height: 6px; border-radius: 3px; background: #1a2336; overflow: hidden; } .efar__bar i { display: block; height: 100%; background: linear-gradient(90deg, #58c56a, #9be0c8); transition: width .2s; } .efar__unit.is-dead { opacity: .35; }
.efar__line { min-height: 18px; font-size: 12px; text-align: center; color: var(--ef-text-dim); margin-top: 6px; }
.efar__row { display: grid; grid-template-columns: 38px minmax(0, 1fr) auto auto; gap: 8px; align-items: center; padding: 4px 8px; border-radius: 8px; background: rgba(255,255,255,.04); font-size: 13px; margin-bottom: 3px; }
.efar__row.is-you { background: rgba(244,193,80,.18); outline: 1px solid var(--ef-gold-hi); } .efar__row b { color: var(--ef-gold-hi); }
`;

export const arenaScreen: ScreenFactory = (c: AppContext): Screen => {
  injectStyles('efar-css', CSS);
  const ctx = c as ShellContext;
  const cloud = ctx.services.cloud;
  const timers = new Timers();
  const root = h('div', 'ef-screen efar');
  let tab: 'fight' | 'board' = 'fight';
  let sheet: { close(): void } | null = null;
  const heroName = (id: string) => ctx.content.heroes.find((x) => x.id === id)?.name ?? id;
  const chip = (defId: string, level: number) => `<div class="efar__chip"><img src="${thumbUrl('player', defId)}" alt="" draggable="false"><div>${esc(heroName(defId).split(' ')[0]!)}</div><div class="ef-dim">L${level}</div></div>`;
  const squadHTML = (heroes: { defId: string; level: number }[]) => `<div class="efar__squad">${heroes.map((x) => chip(x.defId, x.level)).join('')}</div>`;

  function shell(): void {
    root.replaceChildren();
    const top = h('div', 'efar__head', '<h1 class="ef-h1">Arena</h1>');
    root.appendChild(top);
    if (!cloud) { root.appendChild(h('div', 'ef-panel', '<p class="ef-body">Arena needs an online build.</p>')); return; }
    if (!cloud.session) {
      const p = h('div', 'ef-panel', '<h3 class="ef-h3">Sign in to fight</h3><p class="ef-small ef-dim">Arena fights are decided by the server. Create an online account in Settings. Your progress stays on this device either way.</p>');
      p.appendChild(btn('Open Settings', 'ef-btn--primary', () => ctx.navigate('settings')));
      root.appendChild(p); return;
    }
    const tabs = h('div', 'ef-tabs');
    for (const [k, label] of [['fight', 'Fight'], ['board', 'Weekly Board']] as const) {
      const b = h('button', `ef-tabs__item${tab === k ? ' is-active' : ''}`, label); b.type = 'button';
      b.addEventListener('click', () => { tab = k; shell(); });
      tabs.appendChild(b);
    }
    root.appendChild(tabs);
    const body = h('div', 'efar'); root.appendChild(body);
    if (tab === 'fight') void paintFight(body); else void paintBoard(body);
  }

  async function paintFight(body: HTMLElement): Promise<void> {
    body.innerHTML = '<div class="ef-small ef-dim">Loading...</div>';
    let me: ArenaMe, opp: { opponents: ArenaOpponent[]; refreshAvailable: boolean } | null = null;
    try {
      await cloud!.push(ctx.getSave());                                    // the server reads our heroes from its ledger: make sure it is current
      me = await cloud!.arenaMe();
      if (me.unlocked) opp = await cloud!.arenaOpponents();
    } catch (e) { body.innerHTML = `<div class="ef-small ef-dim">${esc(cloudError(e))}</div>`; return; }
    body.replaceChildren();
    if (!me.unlocked) { body.appendChild(h('div', 'ef-panel', `<h3 class="ef-h3">Arena is locked</h3><p class="ef-small ef-dim">Clear stage ${ARENA_UNLOCK_STAGE.replace('c', '').replace('s', '-')} to open it.</p>`)); return; }
    const left = Math.max(0, (me.weekEndsAt ?? 0) - ctx.now()), d = Math.floor(left / 86_400_000), hr = Math.floor((left % 86_400_000) / 3_600_000);
    const head = h('div', 'ef-panel efar__head', `<div><div class="ef-caption">RATING</div><div class="efar__stat"><b>${me.rating}</b> &middot; ${esc(me.tier ?? '')}${me.nextTierAt ? ` &middot; next tier at ${me.nextTierAt}` : ''}</div></div>
      <div class="efar__stat">Attacks left today <b>${me.attacksLeft}/${me.attacksPerDay}</b></div><div class="efar__stat">Week ends in ${d}d ${hr}h &middot; ${me.wins}W ${me.losses}L</div>`);
    body.appendChild(head);
    const cols = h('div', 'efar__cols'); body.appendChild(cols);

    const def = h('div', 'ef-panel');
    def.innerHTML = `<div class="ef-label">Your defense</div>${me.defense ? squadHTML(me.defense.heroes) : '<p class="ef-small ef-dim">No defense set.</p>'}<div class="ef-caption">Power ${fmt(me.defense?.power ?? 0)}. Others fight this squad as it was when you set it.</div>`;
    def.appendChild(btn('Edit defense', 'ef-btn--sm ef-btn--secondary', () => editDefense(me)));
    const log = h('div', 'efar__log'); log.appendChild(h('div', 'ef-label', 'Recent attacks on you'));
    if (!me.log?.length) log.appendChild(h('div', '', 'Nobody has attacked you yet.'));
    for (const l of me.log ?? []) log.appendChild(h('div', '', `${esc(l.attacker)}: ${l.result === 'lost' ? 'beat your defense' : 'was beaten'} (${l.ratingChange > 0 ? '+' : ''}${l.ratingChange})${l.forfeit ? ' (gave up)' : ''}`));
    def.appendChild(log);
    const rw = h('div', 'ef-caption'); rw.textContent = me.rewards ? 'Weekly tier rewards arrive by mail on Monday.' : 'Weekly rewards are coming soon. Ranking and rating are live now.';
    def.appendChild(rw);
    cols.appendChild(def);

    const oppPanel = h('div', 'ef-panel');
    oppPanel.appendChild(h('div', 'ef-label', 'Opponents'));
    const paintOpp = (list: ArenaOpponent[], refresh: boolean) => {
      for (const el of [...oppPanel.querySelectorAll('.efar__opp, .efar__refresh')]) el.remove();
      for (const o of list) {
        const row = h('div', 'efar__opp', `<div><b>${esc(o.name)}</b>${o.bot ? '<span class="efar__bot">BOT</span>' : ''} <span class="ef-caption">${o.rating} &middot; ${esc(o.tier)} &middot; power ${fmt(o.power)}</span>${squadHTML(o.heroes)}</div>`);
        const go = btn('Attack', 'ef-btn--primary ef-btn--sm', () => attack(o, go));
        if (!me.attacksLeft) go.setAttribute('disabled', '');
        row.appendChild(go); oppPanel.appendChild(row);
      }
      if (refresh) { const r = btn('New opponents (free today)', 'ef-btn--ghost ef-btn--sm efar__refresh', async (b) => { b.classList.add('is-busy'); try { const n = await cloud!.arenaRefresh(); paintOpp(n.opponents, false); } catch (e) { ctx.toast(cloudError(e), 'bad'); b.classList.remove('is-busy'); } }); oppPanel.appendChild(r); }
    };
    paintOpp(opp!.opponents, opp!.refreshAvailable);
    cols.appendChild(oppPanel);
  }

  function editDefense(me: ArenaMe): void {
    const save = ctx.getSave();
    const chosen: string[] = [...(me.defense?.squad ?? save.squad)];
    const body = h('div', 'ef-col ef-gap-2', '<p class="ef-small ef-dim">Pick up to 4 heroes. They are frozen as they are right now.</p>');
    const grid = h('div', 'efar__pick'); body.appendChild(grid);
    const paint = () => {
      grid.replaceChildren();
      for (const inst of [...save.heroes].sort((a, b) => b.level - a.level)) {
        const b = h('button', chosen.includes(inst.uid) ? 'is-on' : '', `${esc(heroName(inst.defId).split(' ')[0]!)}<br>L${inst.level} ${'*'.repeat(inst.stars)}`); b.type = 'button';
        b.addEventListener('click', () => { const i = chosen.indexOf(inst.uid); if (i >= 0) chosen.splice(i, 1); else if (chosen.length < 4) chosen.push(inst.uid); paint(); });
        grid.appendChild(b);
      }
    };
    paint();
    const acts = h('div', 'ef-modal__actions');
    acts.append(btn('Save defense', 'ef-btn--primary', async (b) => {
      if (!chosen.length) return ctx.toast('Pick at least one hero.', 'bad');
      b.classList.add('is-busy');
      try { await cloud!.arenaSetDefense(ctx.getSave(), chosen); sheet?.close(); sheet = null; shell(); } catch (e) { ctx.toast(cloudError(e), 'bad'); b.classList.remove('is-busy'); }
    }), btn('Cancel', 'ef-btn--ghost', () => { sheet?.close(); sheet = null; }));
    body.appendChild(acts);
    sheet = ctx.modal(body, { title: 'Defense squad' });
  }

  async function attack(o: ArenaOpponent, button: HTMLElement): Promise<void> {
    button.classList.add('is-busy');
    try {
      const squad = buildSquad(ctx.getSave(), ctx.content).members.map((m) => m.inst.uid);
      if (!squad.length) { ctx.toast('Your squad is empty.', 'bad'); button.classList.remove('is-busy'); return; }
      const st = await cloud!.arenaStart(ctx.getSave(), squad, o.id);
      const fin = await cloud!.arenaFinish(st.seed);                       // the server decides now; what follows is only the replay
      playback(st, fin);
    } catch (e) {
      const code = (e as { code?: string }).code;
      ctx.toast(code === 'no_attacks_left' ? 'No attacks left today.' : code === 'opponent_limit' ? 'You can attack the same player twice a day.' : cloudError(e), 'bad');
      button.classList.remove('is-busy');
    }
  }

  /** Animates the same deterministic fight the server replayed. The result shown is the server's. */
  function playback(st: ArenaStart, fin: ArenaFinish): void {
    const out = arenaFight(st.attacker as ArenaSnapshot, st.defender as ArenaSnapshot, st.seed, { heroes: ctx.content.heroes, enemies: ctx.content.enemies, bonds: ctx.content.bonds });
    const b = out.battle;
    const units = [...b.players.map((u) => ({ ...u, side: 'a' as const })), ...b.enemies.map((u) => ({ ...u, side: 'd' as const }))];
    const hp = new Map(units.map((u) => [u.id, u.maxHp]));
    const body = h('div', 'ef-col ef-gap-2');
    const cols = h('div', 'efar__fight');
    const els = new Map<string, { row: HTMLElement; bar: HTMLElement }>();
    for (const side of ['a', 'd'] as const) {
      const col = h('div', '', `<div class="ef-label">${side === 'a' ? 'You' : esc(st.opponent.name)}</div>`);
      for (const u of units.filter((x) => x.side === side)) {
        const row = h('div', 'efar__unit', `${esc(u.name)}<div class="efar__bar"><i style="width:100%"></i></div>`);
        els.set(u.id, { row, bar: row.querySelector('i') as HTMLElement }); col.appendChild(row);
      }
      cols.appendChild(col);
    }
    const line = h('div', 'efar__line', 'The fight begins...');
    const result = h('div', 'ef-col ef-gap-2');
    body.append(cols, line, result);
    const m = ctx.modal(body, { title: `Arena: ${st.opponent.name}`, dismissable: false });
    let i = 0, done = false;
    const name = (id: string | null) => units.find((u) => u.id === id)?.name ?? '';
    const finish = () => {
      if (done) return; done = true; timers.clear();
      for (const [id, e] of els) { const dead = id && !(b.players.concat(b.enemies).find((u) => u.id === id)?.alive); e.row.classList.toggle('is-dead', !!dead); }
      const win = fin.result === 'win';
      result.innerHTML = `<div class="ef-h3" style="text-align:center">${win ? 'Victory' : 'Defeat'}</div><div class="ef-body" style="text-align:center">Rating ${fin.ratingBefore} &rarr; <b class="ef-gold-text">${fin.rating}</b> (${fin.delta > 0 ? '+' : ''}${fin.delta}) &middot; ${esc(fin.tier)}${fin.bot ? ' &middot; bot' : ''}</div>`;
      result.appendChild(btn('Done', 'ef-btn--primary', () => { m.close(); shell(); }));
    };
    result.appendChild(btn('Skip', 'ef-btn--ghost ef-btn--sm', finish));
    const step = () => {
      if (done) return;
      for (let n = 0; n < 2 && i < b.events.length; n++) {
        const ev = b.events[i++]!;
        if (ev.type === 'damage') { const t = ev.targetId; hp.set(t, ev.hpAfter); const u = units.find((x) => x.id === t); if (u) els.get(t)!.bar.style.width = `${Math.max(0, Math.round((ev.hpAfter / u.maxHp) * 100))}%`; line.textContent = `${name(ev.sourceId)} hits ${name(t)} for ${fmt(ev.amount)}${ev.crit ? ' (crit)' : ''}`; }
        else if (ev.type === 'heal') { const u = units.find((x) => x.id === ev.targetId); if (u) els.get(ev.targetId)!.bar.style.width = `${Math.round((ev.hpAfter / u.maxHp) * 100)}%`; line.textContent = `${name(ev.targetId)} recovers`; }
        else if (ev.type === 'death') { els.get(ev.unitId)?.row.classList.add('is-dead'); line.textContent = `${name(ev.unitId)} falls`; }
      }
      if (i >= b.events.length) finish();
    };
    timers.interval(step, 170);
  }

  async function paintBoard(body: HTMLElement): Promise<void> {
    body.innerHTML = '<div class="ef-small ef-dim">Loading...</div>';
    let g: ArenaBoard;
    try { g = await cloud!.arenaBoard(); } catch (e) { body.innerHTML = `<div class="ef-small ef-dim">${esc(cloudError(e))}</div>`; return; }
    body.replaceChildren();
    const left = Math.max(0, g.weekEndsAt - ctx.now()), d = Math.floor(left / 86_400_000), hr = Math.floor((left % 86_400_000) / 3_600_000);
    const panel = h('div', 'ef-panel', `<div class="ef-flex" style="gap:10px;align-items:baseline"><h3 class="ef-h3">This week</h3><span class="ef-small ef-dim">${g.total} player${g.total === 1 ? '' : 's'} &middot; resets Monday 00:00 UTC (${d}d ${hr}h)</span></div>`);
    if (!g.top.length) panel.appendChild(h('p', 'ef-small ef-dim', 'No attacks yet this week. Fight to get on the board.'));
    const list = h('div', ''); list.style.cssText = 'max-height:190px;overflow-y:auto';
    for (const r of g.top) list.appendChild(h('div', `efar__row${r.you ? ' is-you' : ''}`, `<b>#${r.rank}</b><span>${esc(r.name)}${r.you ? ' (you)' : ''}</span><span class="ef-dim">${esc(r.tier)} ${r.record}</span><span class="ef-num">${r.rating}</span>`));
    panel.appendChild(list);
    if (g.me && !g.top.some((r) => r.you)) panel.appendChild(h('div', 'efar__row is-you', `<b>#${g.me.rank}</b><span>${esc(g.me.name ?? 'You')} (you)</span><span></span><span class="ef-num">${g.me.rating}</span>`));
    body.appendChild(panel);
    const tiers = h('div', 'ef-panel');
    if (g.rewards) { tiers.appendChild(h('div', 'ef-label', 'Weekly tier rewards, by mail on Monday')); for (const t of ARENA_TIERS) tiers.appendChild(h('div', 'efar__row', `<b></b><span>${esc(t.name)} ${t.from}+</span><span></span>${chipsHTML(t.reward, 16)}`)); }
    else tiers.appendChild(h('div', 'ef-small ef-dim', 'Weekly tier rewards are coming soon. Tiers: ' + ARENA_TIERS.map((t) => `${t.name} ${t.from}+`).join(', ') + '.'));
    body.appendChild(tiers);
  }

  shell();
  return { el: root, destroy: () => { timers.clear(); sheet?.close(); } };
};
