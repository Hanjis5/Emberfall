// Heroes: roster grid, codex, hero detail (level/star/ascend/gear/bonds), squad editor.
import type { Element, FactionId, GearItem, GearSlot, HeroDef, HeroInstance, Rarity, Role } from '../../core/types';
import type { Screen, ScreenFactory } from '../context';
import type { ShellContext } from '../app';
import { heroCardHTML, RARITY_LABEL, starRowHTML } from '../../art/frames';
import { icon, ELEMENT_COLORS, FACTION_COLORS, RARITY_COLORS } from '../../art/icons';
import { computeStats, gearMainValue, levelCap, MAX_STARS, SET_BONUS, statsPower, xpToNext } from '../../engine/stats';
import {
  ASCEND_COST_GOLD, ITEM, STAR_COSTS, enhanceCost, GEAR_LEVEL_CAP, getCounter, GEAR_SLOTS, heroGear, levelUpCost,
} from '../../engine/rewards';
import { sfx } from '../audio';
import type { StatBonus } from '../../engine/types';
import {
  REASON_TEXT, STAT_LABEL, activeBonds, bondBonus, button, esc, filterSortHeroes, fmtGearVal, fmtNum, fmtStat, h, heroRows,
  rarityRank, titleCase, type HeroFilter, type HeroSort,
} from '../util';

const FACTION_NAME: Record<FactionId, string> = {
  cinder_throne: 'Cinder Throne', tidebound: 'Tidebound', wildroot: 'Wildroot Circle', hollow_court: 'Hollow Court', dawn_order: 'Dawn Order',
};
const ELEMENTS: Element[] = ['ember', 'tide', 'gale', 'verdant', 'umbra', 'radiant'];
const ROLES: Role[] = ['warden', 'striker', 'mystic', 'ranger', 'support'];
const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'ultra_rare'];
const FACTIONS = Object.keys(FACTION_NAME) as FactionId[];

const select = (name: string, label: string, opts: [string, string][], value = ''): string =>
  `<label class="ef-selectwrap"><select class="ef-select" aria-label="${label}" data-f="${name}">` +
  `<option value="">${label}</option>${opts.map(([v, t]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;

export const heroesScreen: ScreenFactory = (c): Screen => {
  const ctx = c as ShellContext;
  const allHeroes = ctx.content.heroes, bonds = ctx.content.bonds;
  const getHero = (id: string) => allHeroes.find((x) => x.id === id);
  const el = h('div', 'ef-screen ef-heroes');
  let tab: 'roster' | 'codex' = 'roster';
  const filter: HeroFilter = {};
  let sort: HeroSort = 'power';
  const openModals: { close(): void }[] = [];

  const bonusFor = (inst: HeroInstance): StatBonus | undefined => {
    const s = ctx.getSave();
    if (!s.squad.includes(inst.uid)) return undefined;
    const ids = s.squad.map((u) => s.heroes.find((x) => x.uid === u)?.defId ?? '');
    return bondBonus(activeBonds(bonds, ids));
  };

  // ---------------------------------------------------------------- roster / codex
  function render(): void {
    const save = ctx.getSave();
    const owned = new Set(save.heroes.map((x) => x.defId));
    const discovered = owned.size;
    const keepScroll = el.querySelector('.ef-heroes__main')?.scrollTop ?? 0;
    el.innerHTML = '';

    const head = h('div', 'ef-panel ef-heroes__head');
    head.innerHTML = `<div class="ef-flex" style="justify-content:space-between;align-items:baseline"><h1 class="ef-h1">Heroes</h1><span class="ef-small ef-num"><span class="ef-gold-text">${discovered}</span> / ${allHeroes.length} discovered</span></div>` +
      `<div class="ef-progress ef-progress--thin" style="margin-top:6px"><div class="ef-progress__fill" style="width:${(discovered / allHeroes.length) * 100}%"></div></div>`;
    el.append(head);

    // squad strip (battle formation slot order 1..4)
    const strip = h('div', 'ef-squadstrip');
    strip.title = 'Squad formation order (slot 1–4)';
    const members = save.squad.map((u) => save.heroes.find((x) => x.uid === u)).filter((x): x is HeroInstance => !!x);
    for (let i = 0; i < 4; i++) {
      const m = members[i]; const d = m && getHero(m.defId);
      const slot = h('button', `ef-squadslot${d ? '' : ' is-empty'}`);
      slot.type = 'button';
      slot.innerHTML = d && m ? heroCardHTML(d, { width: 60, mini: true, lite: true, level: m.level }) + `<span class="ef-squadslot__num">${i + 1}</span>` : `<span class="ef-squadslot__plus">${icon('plus', 18)}</span>`;
      slot.addEventListener('click', () => (d && m ? openDetail(m.uid) : openSquadEditor()));
      strip.append(slot);
    }
    const edit = button('Edit squad', 'ef-btn--secondary ef-btn--sm ef-squadstrip__edit', openSquadEditor);
    strip.append(edit);
    el.append(strip);

    // tabs
    const tabs = h('div', 'ef-tabs');
    tabs.innerHTML = `<button class="ef-tabs__item${tab === 'roster' ? ' is-active' : ''}" data-t="roster">Roster (${save.heroes.length})</button><button class="ef-tabs__item${tab === 'codex' ? ' is-active' : ''}" data-t="codex">Codex</button>`;
    tabs.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.t as typeof tab; render(); }));
    el.append(tabs);

    // filters
    const fl = h('div', 'ef-filters');
    fl.innerHTML = select('faction', 'Faction', FACTIONS.map((f) => [f, FACTION_NAME[f]]), filter.faction) +
      select('element', 'Element', ELEMENTS.map((e) => [e, titleCase(e)]), filter.element) +
      select('role', 'Role', ROLES.map((r) => [r, titleCase(r)]), filter.role) +
      select('rarity', 'Rarity', RARITIES.map((r) => [r, RARITY_LABEL[r]]), filter.rarity);
    fl.querySelectorAll<HTMLSelectElement>('select').forEach((s) => s.addEventListener('change', () => {
      (filter as Record<string, string | undefined>)[s.dataset.f!] = s.value || undefined; render();
    }));
    el.append(fl);

    if (tab === 'roster') {
      const chips = h('div', 'ef-chips');
      chips.innerHTML = `<span class="ef-label" style="align-self:center">Sort</span>` + (['power', 'level', 'rarity'] as HeroSort[]).map((k) => `<button class="ef-chip${sort === k ? ' is-active' : ''}" data-s="${k}">${titleCase(k)}</button>`).join('') + `<span class="ef-caption" style="margin-left:auto;align-self:center" title="Stars show Star Rank (1–6), upgraded separately with shards (+20% stats per star).">★ = Star Rank</span>`;
      chips.querySelectorAll<HTMLElement>('[data-s]').forEach((b) => b.addEventListener('click', () => { sort = b.dataset.s as HeroSort; render(); }));
      el.append(chips);
      const rows = filterSortHeroes(heroRows(save, getHero, bonusFor), filter, sort);
      if (!rows.length) el.append(h('div', 'ef-empty ef-dim', save.heroes.length ? 'No heroes match these filters.' : 'No heroes yet. Visit the Lantern Rift to summon echoes.'));
      const grid = h('div', 'ef-card-grid ef-heroes__grid');
      for (const r of rows) {
        const cell = h('div', 'ef-cell');
        cell.innerHTML = heroCardHTML(r.def, { width: 100, lite: true, level: r.inst.level, stars: r.inst.stars, maxStars: MAX_STARS }) +
          `<div class="ef-cell__power ef-num">${icon('star', 11)} ${fmtNum(r.power)}</div>` +
          (save.squad.includes(r.inst.uid) ? '<span class="ef-badge ef-badge--ok ef-cell__tag">Squad</span>' : '');
        cell.addEventListener('click', () => openDetail(r.inst.uid));
        grid.append(cell);
      }
      el.append(grid);
    } else {
      const defs = allHeroes
        .filter((d) => (!filter.faction || d.faction === filter.faction) && (!filter.element || d.element === filter.element) &&
          (!filter.role || d.role === filter.role) && (!filter.rarity || d.rarity === filter.rarity))
        .sort((a, b) => FACTIONS.indexOf(a.faction) - FACTIONS.indexOf(b.faction) || rarityRank(b.rarity) - rarityRank(a.rarity));
      const grid = h('div', 'ef-card-grid ef-heroes__grid ef-codex');
      for (const d of defs) {
        const has = owned.has(d.id);
        const cell = h('div', `ef-cell${has ? '' : ' ef-cell--unknown'}`);
        cell.innerHTML = heroCardHTML(d, { width: 100, lite: true, locked: !has, hideName: !has, className: has ? '' : 'ef-card--silhouette' }) +
          (has ? '' : `<div class="ef-cell__power ef-dim">${icon(d.element, 12)} ???</div>`);
        cell.addEventListener('click', () => {
          const inst = save.heroes.find((x) => x.defId === d.id);
          if (inst) openDetail(inst.uid); else openUnknown(d);
        });
        grid.append(cell);
      }
      el.append(grid);
    }
    const side = h('div', 'ef-heroes__side'), main = h('div', 'ef-heroes__main');
    for (const ch of [...el.children]) (ch.classList.contains('ef-heroes__grid') || ch.classList.contains('ef-empty') ? main : side).append(ch);
    el.append(side, main);
    main.scrollTop = keepScroll;
  }

  function openUnknown(d: HeroDef): void {
    const box = h('div', 'ef-col ef-gap-3');
    box.innerHTML = `<div class="ef-center">${heroCardHTML(d, { width: 130, locked: true, hideName: true, className: 'ef-card--silhouette' })}</div>` +
      `<div class="ef-h2">Undiscovered echo</div>` +
      `<div class="ef-small ef-dim"><span class="ef-text-${d.rarity}">${RARITY_LABEL[d.rarity]}</span> ${titleCase(d.role)} of the ${FACTION_NAME[d.faction]}, bound to <span class="ef-el-text-${d.element}">${titleCase(d.element)}</span>.</div>` +
      `<div class="ef-small ef-dim">Summon at the Lantern Rift to hear this champion's call.</div>`;
    box.append(button('Go to the Rift', 'ef-btn--primary ef-btn--block', () => { openModals.forEach((m) => m.close()); ctx.navigate('summon'); }));
    openModals.push(ctx.modal(box, { title: '???' }));
  }

  // ---------------------------------------------------------------- hero detail
  function openDetail(uid: string): void {
    const body = h('div', 'ef-detail');
    const m = ctx.modal(body, {});
    openModals.push(m);
    const paint = () => { if (body.isConnected) paintDetail(body, uid); };
    paint();
    detailRepaint = paint;
  }
  let detailRepaint: (() => void) | null = null;
  const afterChange = () => { detailRepaint?.(); render(); };

  function paintDetail(body: HTMLElement, uid: string): void {
    const save = ctx.getSave();
    const inst = save.heroes.find((x) => x.uid === uid);
    const def = inst && getHero(inst.defId);
    if (!inst || !def) { body.textContent = 'Hero not found.'; return; }
    const scrollParent = body.closest('.ef-modal') as HTMLElement | null;
    const keep = scrollParent?.scrollTop ?? 0;
    const inSquad = save.squad.includes(inst.uid);
    const bonus = bonusFor(inst);
    const gear = heroGear(save, inst);
    const stats = computeStats(def, inst, gear, bonus);
    const power = statsPower(stats);
    const cap = levelCap(inst.ascension);
    const need = xpToNext(inst.level);
    const cost = levelUpCost(inst.level);
    const heroXp = getCounter(save, ITEM.heroXp), shards = getCounter(save, ITEM.shards);
    const starCost = STAR_COSTS[inst.stars];

    const parts: string[] = [];
    parts.push(`<div class="ef-detail__hero">
      <div class="ef-detail__card">${heroCardHTML(def, { width: 168, hideName: true, stars: inst.stars, maxStars: MAX_STARS })}</div>
      <div class="ef-detail__id">
        <div class="ef-h2">${esc(def.name)}</div><div class="ef-small ef-dim" style="font-style:italic">${esc(def.title)}</div>
        <div class="ef-detail__tags">
          <span class="ef-badge ef-badge--${def.rarity}">${RARITY_LABEL[def.rarity]}</span>
          <span class="ef-pill" style="--c:${ELEMENT_COLORS[def.element]}">${icon(def.element, 14)} ${titleCase(def.element)}</span>
          <span class="ef-pill">${icon(def.role, 14)} ${titleCase(def.role)}</span>
          <span class="ef-pill" style="color:${FACTION_COLORS[def.faction]}">${icon(def.faction, 14)} ${FACTION_NAME[def.faction]}</span>
        </div>
        <div class="ef-detail__lvl"><span class="ef-num ef-gold-text" data-slot="lv">Lv ${inst.level}</span><span class="ef-dim ef-small"> / ${cap}${inst.ascension > 0 ? ' (ascended)' : ''}</span></div>
        <div class="ef-caption" title="Upgraded separately from Level using shards (+20% HP/ATK/DEF per star).">Star Rank <b class="ef-num ef-gold-text">${inst.stars}/${MAX_STARS}</b>${inst.stars > 1 ? ` (+${(inst.stars - 1) * 20}% stats)` : ''}</div>
        <div class="ef-caption">POWER <b class="ef-num ef-gold-text" style="font-size:15px">${fmtNum(power)}</b></div>
      </div></div>`);

    parts.push(`<div class="ef-panel ef-panel--inset"><div class="ef-statgrid">${(Object.keys(STAT_LABEL) as (keyof typeof STAT_LABEL)[]).map((k) =>
      `<div class="ef-stat"><span class="ef-label">${STAT_LABEL[k]}</span><span class="ef-num">${fmtStat(k, stats[k])}</span></div>`).join('')}</div>` +
      (bonus && Object.keys(bonus).length ? `<div class="ef-caption" style="margin-top:6px">Includes Echo Bond bonuses from your squad.</div>` : '') + `</div>`);

    // progression
    const lvlDisabled = inst.level >= cap;
    parts.push(`<div class="ef-panel"><h3 class="ef-panel__title">Growth</h3><div class="ef-col ef-gap-2">
      <div class="ef-flex ef-gap-2">
        <button class="ef-btn ef-btn--primary ef-grow${lvlDisabled ? ' is-disabled' : ''}" data-act="lvl">Level up<small class="ef-btn__sub">${lvlDisabled ? 'MAX' : `${fmtNum(cost.gold)} gold + ${fmtNum(cost.heroXp)} XP`}</small></button>
        <button class="ef-btn ef-btn--secondary${lvlDisabled ? ' is-disabled' : ''}" data-act="lvl10" style="flex:none">+10</button>
      </div>
      <div class="ef-caption">You have <b class="ef-gold-text">${fmtNum(save.currencies.gold)}</b> gold, <b>${fmtNum(heroXp)}</b> hero XP (next level needs ${fmtNum(need)}).</div>
      <div class="ef-flex ef-gap-2">
        <button class="ef-btn ef-btn--gold ef-grow${inst.stars >= MAX_STARS ? ' is-disabled' : ''}" data-act="star">Star up<small class="ef-btn__sub">${inst.stars >= MAX_STARS ? 'MAX' : `${starCost} shards (have ${fmtNum(shards)})`}</small></button>
        <button class="ef-btn ef-btn--secondary ef-grow${inst.ascension > 0 ? ' is-disabled' : ''}" data-act="ascend">Ascend<small class="ef-btn__sub">${inst.ascension > 0 ? 'DONE' : `Lv 50 + ${fmtNum(ASCEND_COST_GOLD)} gold`}</small></button>
      </div></div></div>`);

    // skills
    parts.push(`<div class="ef-panel"><h3 class="ef-panel__title">Skills</h3><div class="ef-col ef-gap-2">${def.skills.map((s, i) =>
      `<div class="ef-skill"><div class="ef-skill__top"><b>${esc(s.name)}</b><span class="ef-badge ${s.passive ? 'ef-badge--rare' : s.cooldown === 0 ? '' : 'ef-badge--warn'}">${s.passive ? 'Passive' : s.cooldown === 0 ? 'Basic' : `CD ${s.cooldown}`}</span></div>` +
      `<div class="ef-small ef-dim">${esc(s.desc)}</div>${i === 2 && !s.passive && s.cooldown >= 4 ? '<div class="ef-caption ef-gold-text">ULTIMATE</div>' : ''}</div>`).join('')}</div></div>`);

    // gear
    parts.push(`<div class="ef-panel"><h3 class="ef-panel__title">Gear</h3><div class="ef-gear">${GEAR_SLOTS.map((slot) => {
      const g = save.gear.find((x) => x.uid === inst.equipment[slot]);
      return `<button class="ef-gearslot${g ? ' has' : ''}" data-slot="${slot}" style="${g ? `--rc:${RARITY_COLORS[g.rarity]}` : ''}">` +
        `<span class="ef-gearslot__ic">${icon(slot, 26)}</span><span class="ef-gearslot__t">${g ? `${fmtGearVal(g.main.stat, gearMainValue(g))} ${STAT_LABEL[g.main.stat]}` : titleCase(slot)}</span>${g ? `<span class="ef-caption">+${g.level}</span>` : ''}</button>`;
    }).join('')}</div>${(() => {
      const counts: Record<string, number> = {};
      for (const g of gear) counts[g.set] = (counts[g.set] ?? 0) + 1;
      const lines = Object.entries(counts).filter(([s, n]) => SET_BONUS[s] && n >= 2).map(([s, n]) => { const b = SET_BONUS[s]!; return `<span class="ef-badge ef-badge--ok">${titleCase(s)} ${n}pc: +${Math.round((b.two + (n >= 4 ? b.four : 0)) * 100)}% ${b.label}</span>`; });
      return lines.length ? `<div class="ef-flex ef-gap-2" style="flex-wrap:wrap;margin-top:6px">${lines.join('')}</div>` : '<div class="ef-caption" style="margin-top:6px">Wear 2 pieces of one set for a bonus, 4 for a bigger one.</div>';
    })()}</div>`);

    // bonds
    const myBonds = bonds.filter((b) => b.heroIds.includes(def.id));
    if (myBonds.length) {
      const squadDefs = save.squad.map((u) => save.heroes.find((x) => x.uid === u)?.defId);
      parts.push(`<div class="ef-panel"><h3 class="ef-panel__title">Echo Bonds</h3><div class="ef-col ef-gap-2">${myBonds.map((b) => {
        const active = b.heroIds.every((id) => squadDefs.includes(id));
        const mem = b.heroIds.map((id) => {
          const d = getHero(id); const own = save.heroes.some((x) => x.defId === id);
          return `<span class="ef-member${own ? ' own' : ''}">${esc(d?.name ?? id)}</span>`;
        }).join('');
        const bonusTxt = Object.entries(b.bonus).map(([k, v]) => `+${v}% ${STAT_LABEL[k as keyof typeof STAT_LABEL]}`).join(', ');
        return `<div class="ef-skill${active ? ' is-active' : ''}"><div class="ef-skill__top"><b>${esc(b.name)}</b><span class="ef-badge ${active ? 'ef-badge--ok' : ''}">${active ? 'Active' : 'Inactive'}</span></div><div class="ef-small ef-dim">${esc(b.blurb)}</div><div class="ef-members">${mem}</div><div class="ef-caption ef-gold-text">${bonusTxt}</div></div>`;
      }).join('')}</div></div>`);
    }

    parts.push(`<div class="ef-panel ef-panel--inset"><h3 class="ef-panel__title">Lore</h3><p class="ef-small ef-lore">${esc(def.lore)}</p></div>`);
    parts.push(`<div class="ef-flex ef-gap-2"><button class="ef-btn ${inSquad ? 'ef-btn--danger' : 'ef-btn--primary'} ef-grow" data-act="squad">${inSquad ? 'Leave squad' : 'Join squad'}</button><button class="ef-btn ef-btn--secondary ef-grow" data-act="editsquad">Edit squad</button></div>`);
    body.innerHTML = parts.join('');
    if (scrollParent) scrollParent.scrollTop = keep;

    const spend = (kind: 'level_up' | 'star_up' | 'ascend', levels?: number): number => {
      const r = ctx.economy.spendOnHero(ctx.getSave(), { kind, heroUid: uid, levels });
      ctx.update(() => r.save);
      return r.save.heroes.find((x) => x.uid === uid)?.level ?? 0;
    };
    const attempt = (fn: () => void, okMsg: string) => {
      try { fn(); ctx.toast(okMsg, 'good'); afterChange(); body.querySelector('[data-slot=lv]')?.classList.add('ef-pop-in'); }
      catch (e) { const m = (e as Error).message ?? ''; ctx.toast(REASON_TEXT[m] ?? (m || 'Not possible right now.'), 'bad'); }
    };
    body.querySelector('[data-act=lvl]')!.addEventListener('click', () => attempt(() => { spend('level_up'); }, `${def.name} reached level ${inst.level + 1}!`));
    body.querySelector('[data-act=lvl10]')!.addEventListener('click', () => {
      for (const n of [10, 5, 3, 2, 1]) {
        try { spend('level_up', n); ctx.toast(`${def.name} gained ${n} level${n > 1 ? 's' : ''}!`, 'good'); afterChange(); return; } catch { /* try fewer levels */ }
      }
      ctx.toast('Not enough gold or hero XP (or at the level cap).', 'bad');
    });
    body.querySelector('[data-act=star]')!.addEventListener('click', () => attempt(() => { spend('star_up'); }, `${def.name} is now ${inst.stars + 1} stars!`));
    body.querySelector('[data-act=ascend]')!.addEventListener('click', () => attempt(() => { spend('ascend'); }, `${def.name} ascended! Level cap raised.`));
    body.querySelector('[data-act=squad]')!.addEventListener('click', () => {
      const sq = ctx.getSave().squad;
      if (sq.includes(uid) && sq.length <= 1) return ctx.toast('The squad needs at least one hero.', 'bad');
      if (!sq.includes(uid) && sq.length >= 4) return ctx.toast('Squad is full. Remove a hero first.', 'bad');
      ctx.update((s) => ({ ...s, squad: sq.includes(uid) ? sq.filter((u) => u !== uid) : [...sq, uid] }));
      afterChange();
    });
    body.querySelector('[data-act=editsquad]')!.addEventListener('click', () => openSquadEditor());
    body.querySelectorAll<HTMLElement>('.ef-gearslot').forEach((b) => b.addEventListener('click', () => openGearPicker(uid, b.dataset.slot as GearSlot)));
  }

  function gearRow(g: GearItem, extra = ''): string {
    return `<div class="ef-gearrow" style="--rc:${RARITY_COLORS[g.rarity]}"><span class="ef-gearslot__ic">${icon(g.slot, 26)}</span><div class="ef-grow"><div><b>${titleCase(g.set)}</b> ${titleCase(g.slot)} <span class="ef-caption">+${g.level}</span></div>` +
      `<div class="ef-small ef-gold-text">${fmtGearVal(g.main.stat, gearMainValue(g))} ${STAT_LABEL[g.main.stat]}</div>` +
      `<div class="ef-caption">${g.subs.map((s) => `${fmtGearVal(s.stat, s.value)} ${STAT_LABEL[s.stat]}`).join(' / ') || 'No substats'}</div>${extra}</div></div>`;
  }

  function openGearPicker(uid: string, slot: GearSlot): void {
    const box = h('div', 'ef-col ef-gap-2');
    let handle: { close(): void } | null = null;
    const paint = () => {
      const save = ctx.getSave();
      const inst = save.heroes.find((x) => x.uid === uid)!;
      const items = save.gear.filter((g) => g.slot === slot).sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || b.level - a.level);
      const cur = inst.equipment[slot];
      box.innerHTML = '';
      if (!items.length) box.append(h('div', 'ef-small ef-dim', `No ${slot} gear yet. Bosses, Hard stages and gear dungeons drop gear.`));
      for (const g of items) {
        const owner = save.heroes.find((x) => x.equipment[slot] === g.uid && x.uid !== uid);
        const ownerName = owner ? getHero(owner.defId)?.name : '';
        const row = h('div', 'ef-gearpick', gearRow(g, ownerName ? `<div class="ef-caption">Worn by ${esc(ownerName)}</div>` : ''));
        const b = button(cur === g.uid ? 'Unequip' : 'Equip', cur === g.uid ? 'ef-btn--danger ef-btn--sm' : 'ef-btn--primary ef-btn--sm', () => {
          let r: ReturnType<typeof ctx.economy.equipGear>;
          try { r = cur === g.uid ? ctx.economy.unequipGear(ctx.getSave(), uid, slot) : ctx.economy.equipGear(ctx.getSave(), uid, g.uid); }
          catch (e) { return ctx.toast(REASON_TEXT[(e as { code?: string }).code ?? ''] ?? (e as Error).message, 'bad'); }
          ctx.update(() => r.save); afterChange();
          if (cur === g.uid) paint(); else handle?.close();
        });
        const cap = GEAR_LEVEL_CAP[g.rarity], cost = enhanceCost(g), maxed = g.level >= cap;
        const enh = button(maxed ? 'Max' : `Enhance ${fmtNum(cost.gold)}g ${cost.dust}d`, 'ef-btn--secondary ef-btn--sm', () => {
          try { const t = ctx.economy.enhanceGear(ctx.getSave(), g.uid); ctx.update(() => t.save); afterChange(); sfx('claim'); ctx.toast(`${titleCase(g.slot)} enhanced to +${g.level + 1}`, 'good'); paint(); }
          catch (e) { const code = (e as { code?: string }).code ?? ''; ctx.toast(code === 'not_enough_dust' ? 'Not enough Gear Dust. Gear dungeons and Hard stages drop it.' : code === 'not_enough_gold' ? 'Not enough gold.' : REASON_TEXT[code] ?? 'Cannot enhance.', 'bad'); }
        });
        if (maxed) enh.setAttribute('disabled', '');
        const wornBy = save.heroes.some((x) => Object.values(x.equipment).includes(g.uid));
        const salv = button('Salvage', 'ef-btn--ghost ef-btn--sm', () => {
          try { const t = ctx.economy.salvageGear(ctx.getSave(), g.uid); ctx.update(() => t.save); afterChange(); ctx.toast(`Salvaged for ${(t.txn.result as { dust: number }).dust} Gear Dust`, 'good'); paint(); }
          catch { ctx.toast('Take it off first.', 'bad'); }
        });
        if (wornBy) salv.setAttribute('disabled', '');
        row.append(b, enh, salv); box.append(row);
      }
      box.append(h('div', 'ef-caption', `Gear Dust: ${fmtNum(getCounter(save, ITEM.dust))}. Wear 2 pieces of a set for a bonus, 4 for a bigger one.`));
    };
    paint();
    handle = ctx.modal(box, { title: `${titleCase(slot)} gear` });
  }

  function openSquadEditor(): void { openModals.forEach((m) => m.close()); ctx.navigate('squad'); }

  render();
  const open = ctx.params.hero ?? ctx.params.uid;
  if (open && ctx.getSave().heroes.some((x) => x.uid === open)) openDetail(open);
  return { el, destroy() { openModals.forEach((m) => m.close()); detailRepaint = null; } };
};
