// Turn-meter battle simulator. Deterministic given opts.rng.
//
// Status semantics (`power` of a status effect; defaults in STATUS_DEFAULT_POWER):
//  burn   : per-turn-start dmg = power * source ATK (ignores DEF)      poison : power * target max HP (ignores DEF)
//  bleed  : per-turn-start dmg = power * source ATK, reduced by DEF    regen  : heals power * max HP at turn start
//  shield : absorbs power * target max HP damage                       mark   : target takes (1+power)x damage
//  atk_up/def_up/spd_up/spd_down/weaken : +/- power fraction of ATK/DEF/SPD/DEF
//  stun/freeze skip the turn; silence blocks skills with cooldown > 0; taunt forces single-target enemy skills;
//  invulnerable blocks all damage and debuffs. Durations tick down at the END of the owner's turn.
// Effects aimed at enemies that are beneficial (heal, buffs, cleanse, +meter, lifesteal) are applied to the caster.
// Percent-ish numbers (revive.hpPct, lifesteal.pct) accept either 0.3 or 30. meter.amount is in meter points (100 = full).
import type { Effect, Skill, StatusId, Element } from '../core/types';
import { computeStats } from './stats';
import type { Battle, BattleEvent, BattleOptions, BattleResult, BattleUnit, EnemySpec, LegalSkill, SquadMember, StatusInstance } from './types';
import type { EnemyDef } from '../core/types';

export const DEBUFFS: ReadonlySet<StatusId> = new Set<StatusId>(['burn', 'poison', 'bleed', 'stun', 'freeze', 'silence', 'weaken', 'spd_down', 'mark']);
export const isDebuff = (s: StatusId): boolean => DEBUFFS.has(s);
export const STATUS_DEFAULT_POWER: Record<StatusId, number> = {
  burn: 0.4, poison: 0.05, bleed: 0.5, stun: 0, freeze: 0, silence: 0, weaken: 0.3, atk_up: 0.3, def_up: 0.3,
  spd_up: 0.3, spd_down: 0.3, shield: 0.3, regen: 0.08, taunt: 0, mark: 0.25, invulnerable: 0,
};
const ENEMY_TARGETS = new Set(['enemy', 'all_enemies', 'lowest_hp_enemy', 'random_enemies']);
const norm = (v: number) => (v > 1 ? v / 100 : v);

const BEATS: Partial<Record<Element, Element>> = { ember: 'verdant', verdant: 'gale', gale: 'tide', tide: 'ember' };
export function elementMultiplier(att: Element, def: Element): number {
  if ((att === 'umbra' && def === 'radiant') || (att === 'radiant' && def === 'umbra')) return 1.25;
  if (BEATS[att] === def) return 1.25;
  if (BEATS[def] === att) return 0.75;
  return 1;
}

// ---------- unit helpers ----------
const status = (u: BattleUnit, id: StatusId) => u.statuses.find(s => s.id === id);
const has = (u: BattleUnit, id: StatusId) => !!status(u, id);
export const effAtk = (u: BattleUnit) => u.stats.atk * (1 + (status(u, 'atk_up')?.power ?? 0));
export const effDef = (u: BattleUnit) => u.stats.def * Math.max(0, 1 + (status(u, 'def_up')?.power ?? 0) - (status(u, 'weaken')?.power ?? 0));
export const effSpd = (u: BattleUnit) => Math.max(1, u.stats.spd * Math.max(0.2, 1 + (status(u, 'spd_up')?.power ?? 0) - (status(u, 'spd_down')?.power ?? 0)));
const allUnits = (b: Battle) => [...b.players, ...b.enemies];
const foesOf = (b: Battle, u: BattleUnit) => (u.side === 'player' ? b.enemies : b.players).filter(x => x.alive);
const friendsOf = (b: Battle, u: BattleUnit, aliveOnly = true) => (u.side === 'player' ? b.players : b.enemies).filter(x => !aliveOnly || x.alive);
export const getUnit = (b: Battle, id: string) => allUnits(b).find(u => u.id === id);
const emit = (b: Battle, e: BattleEvent) => { b.events.push(e); };
const hpRatio = (u: BattleUnit) => u.hp / u.maxHp;
const lowestBy = (arr: BattleUnit[], f: (u: BattleUnit) => number) => arr.reduce<BattleUnit | undefined>((m, u) => (!m || f(u) < f(m) ? u : m), undefined);

function makeUnit(id: string, side: 'player' | 'enemy', name: string, defId: string, def: { element: Element; role: Role0; skills: Skill[] }, stats: BattleUnit['stats'], boss: boolean): BattleUnit {
  return { id, side, name, defId, element: def.element, role: def.role, boss, stats, hp: stats.hp, maxHp: stats.hp, meter: 0,
    skills: def.skills, cooldowns: def.skills.map(() => 0), statuses: [], alive: true, firedLowHp: false };
}
type Role0 = BattleUnit['role'];

// ---------- creation ----------
export function createBattle(squad: SquadMember[], waves: (EnemySpec | EnemyDef)[][], opts: BattleOptions): Battle {
  const normWaves: EnemySpec[][] = waves.map(w => w.map(e => ('def' in e ? e : { def: e })));
  const players = squad.slice(0, 4).map(m => makeUnit(m.inst.uid, 'player', m.def.name, m.def.id, m.def,
    computeStats(m.def, m.inst, m.gear ?? [], m.bonds), false));
  const b: Battle = {
    players, enemies: [], waves: normWaves, waveIndex: 0, turn: 0, state: 'running', events: [], auto: opts.auto ?? true,
    godMode: !!opts.godMode, speedMultiplier: opts.speedMultiplier ?? 1, maxTurns: opts.maxTurns ?? 400, rng: opts.rng,
    pendingId: null, currentId: null, bossesDefeated: 0, playerDeaths: 0, inPassive: false,
  };
  emit(b, { type: 'battle_start', playerIds: players.map(p => p.id) });
  if (normWaves.length === 0) { b.state = 'victory'; emit(b, { type: 'victory', turns: 0 }); return b; }
  for (const p of players) fireTrigger(b, p, 'battle_start');
  spawnWave(b, 0);
  checkEnd(b);
  return b;
}

function spawnWave(b: Battle, idx: number): void {
  const specs = b.waves[idx] ?? [];
  b.waveIndex = idx;
  b.enemies = specs.map((s, i) => makeUnit(`w${idx}e${i}`, 'enemy', s.def.name, s.def.id, s.def,
    computeStats(s.def, { level: s.level ?? 1, stars: s.stars ?? 1 }), !!s.def.boss));
  emit(b, { type: 'wave_start', wave: idx, totalWaves: b.waves.length, enemyIds: b.enemies.map(e => e.id) });
  for (const e of b.enemies) fireTrigger(b, e, 'battle_start');
}

// ---------- passives ----------
function fireTrigger(b: Battle, u: BattleUnit, trigger: NonNullable<Skill['passiveTrigger']>, preferId?: string): void {
  if (b.inPassive || !u.alive) return;
  u.skills.forEach((s, i) => {
    if (s.passive && s.passiveTrigger === trigger && u.alive && b.state === 'running') {
      b.inPassive = true;
      try { executeSkill(b, u, i, undefined, true, preferId); } finally { b.inPassive = false; }
    }
  });
}

// ---------- targeting ----------
function aiPickFoe(b: Battle, actor: BattleUnit, foes: BattleUnit[]): BattleUnit | undefined {
  const low = lowestBy(foes, u => u.hp);
  if (actor.side === 'player' || foes.length < 2) return low;
  return b.rng() < 0.5 ? low : foes[Math.floor(b.rng() * foes.length)];
}
const reviveSkill = (s: Skill) => s.effects.some(e => e.kind === 'revive');

function allyPool(b: Battle, actor: BattleUnit, skill: Skill): BattleUnit[] {
  if (reviveSkill(skill)) {
    const dead = friendsOf(b, actor, false).filter(u => !u.alive);
    return skill.target === 'all_allies' ? friendsOf(b, actor, false) : dead;
  }
  return friendsOf(b, actor);
}

function resolveTargets(b: Battle, actor: BattleUnit, skill: Skill, targetId?: string, preferId?: string): BattleUnit[] {
  const foes = foesOf(b, actor);
  const taunter = foes.find(f => has(f, 'taunt'));
  const pick = (id?: string) => (id ? foes.find(f => f.id === id) : undefined);
  switch (skill.target) {
    case 'enemy': {
      const t = taunter ?? pick(targetId) ?? pick(preferId) ?? aiPickFoe(b, actor, foes);
      return t ? [t] : [];
    }
    case 'lowest_hp_enemy': { const t = taunter ?? lowestBy(foes, hpRatio); return t ? [t] : []; }
    case 'all_enemies': return foes;
    case 'random_enemies': {
      if (!foes.length) return [];
      const n = Math.max(1, skill.effects.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage')?.hits ?? 3);
      const out: BattleUnit[] = [];
      for (let i = 0; i < n; i++) {
        const alive = foes.filter(f => f.alive || out.includes(f));
        out.push(alive[Math.floor(b.rng() * alive.length)] ?? alive[0]!);
      }
      return out;
    }
    case 'self': return [actor];
    case 'all_allies': return allyPool(b, actor, skill);
    case 'ally': {
      const pool = allyPool(b, actor, skill);
      const t = pool.find(u => u.id === targetId) ?? lowestBy(pool, hpRatio);
      return t ? [t] : [];
    }
    case 'lowest_hp_ally': { const t = lowestBy(allyPool(b, actor, skill), hpRatio); return t ? [t] : []; }
  }
}

// ---------- skill execution ----------
function executeSkill(b: Battle, actor: BattleUnit, idx: number, targetId: string | undefined, passive: boolean, preferId?: string): boolean {
  const skill = actor.skills[idx];
  if (!skill) return false;
  const targets = resolveTargets(b, actor, skill, targetId, preferId);
  if (!targets.length) return false;
  emit(b, { type: 'skill_used', unitId: actor.id, skillIndex: idx, skillId: skill.id, targetIds: [...new Set(targets.map(t => t.id))], passive });
  const enemyTargeting = ENEMY_TARGETS.has(skill.target);
  const random = skill.target === 'random_enemies';
  let dealt = 0;
  for (const eff of skill.effects) {
    const recips = enemyTargeting && toCaster(eff) ? [actor] : targets;
    switch (eff.kind) {
      case 'damage':
        for (const t of recips) {
          const hits = random ? 1 : (eff.hits ?? 1);
          for (let h = 0; h < hits && t.alive; h++) dealt += dealDamage(b, actor, t, eff);
        }
        break;
      case 'heal':
        for (const t of recips) if (t.alive) heal(b, actor.id, t, Math.round(eff.mult * (eff.scale === 'hp' ? t.maxHp : effAtk(actor))));
        break;
      case 'status':
        for (const t of recips) if (t.alive) tryStatus(b, actor, t, eff);
        break;
      case 'cleanse':
        for (const t of recips) removeStatuses(b, t, s => isDebuff(s.id), 'cleanse');
        break;
      case 'dispel':
        for (const t of recips) removeStatuses(b, t, s => !isDebuff(s.id), 'dispel');
        break;
      case 'meter':
        for (const t of recips) if (t.alive) { t.meter = Math.max(0, t.meter + eff.amount); emit(b, { type: 'meter', targetId: t.id, amount: eff.amount, meterAfter: t.meter }); }
        break;
      case 'lifesteal':
        if (actor.alive && dealt > 0) heal(b, actor.id, actor, Math.round(dealt * norm(eff.pct)));
        break;
      case 'revive':
        for (const t of recips) if (!t.alive) {
          t.alive = true; t.hp = Math.max(1, Math.round(t.maxHp * norm(eff.hpPct))); t.meter = 0; t.firedLowHp = false;
          emit(b, { type: 'revive', unitId: t.id, hp: t.hp });
        }
        break;
    }
  }
  return true;
}

function toCaster(e: Effect): boolean {
  return e.kind === 'heal' || e.kind === 'cleanse' || e.kind === 'lifesteal' || e.kind === 'revive'
    || (e.kind === 'status' && !isDebuff(e.status)) || (e.kind === 'meter' && e.amount > 0);
}

function dealDamage(b: Battle, src: BattleUnit, tgt: BattleUnit, eff: Extract<Effect, { kind: 'damage' }>): number {
  const base = eff.scale === 'hp' ? src.maxHp : eff.scale === 'def' ? effDef(src) : effAtk(src);
  const def = effDef(tgt) * (1 - norm(eff.ignoreDef ?? 0));
  const crit = b.rng() < src.stats.critRate;
  const em = elementMultiplier(src.element, tgt.element);
  const variance = 0.95 + b.rng() * 0.1;
  const mark = status(tgt, 'mark');
  const raw = base * eff.mult * (1 / (1 + def / 300)) * (crit ? src.stats.critDmg : 1) * em * variance * (mark ? 1 + mark.power : 1);
  return inflict(b, tgt, Math.max(1, Math.round(raw)), { source: src, crit, advantage: em > 1 ? 'strong' : em < 1 ? 'weak' : 'neutral' });
}

interface InflictOpts { source: BattleUnit | null; crit?: boolean; advantage?: 'strong' | 'weak' | 'neutral'; dot?: StatusId }
function inflict(b: Battle, tgt: BattleUnit, dmg: number, o: InflictOpts): number {
  if (!tgt.alive) return 0;
  const base = { type: 'damage' as const, sourceId: o.source?.id ?? null, targetId: tgt.id, crit: !!o.crit, advantage: o.advantage ?? 'neutral', ...(o.dot ? { dot: o.dot } : {}) };
  if (has(tgt, 'invulnerable')) { emit(b, { ...base, amount: 0, absorbed: 0, hpAfter: tgt.hp, blocked: true }); return 0; }
  let absorbed = 0;
  const sh = status(tgt, 'shield');
  if (sh) {
    absorbed = Math.min(sh.amount, dmg); sh.amount -= absorbed; dmg -= absorbed;
    if (sh.amount <= 0) { tgt.statuses = tgt.statuses.filter(s => s !== sh); emit(b, { type: 'status_expired', targetId: tgt.id, status: 'shield' }); }
  }
  let hp = tgt.hp - dmg;
  if (b.godMode && tgt.side === 'player') hp = Math.max(1, hp);
  tgt.hp = Math.max(0, hp);
  emit(b, { ...base, amount: dmg, absorbed, hpAfter: tgt.hp, blocked: false });
  if (tgt.hp <= 0) { kill(b, tgt, o.source); return dmg; }
  if (o.source && !o.dot) {
    fireTrigger(b, tgt, 'on_hit', o.source.id);
  }
  if (tgt.alive && !tgt.firedLowHp && hpRatio(tgt) < 0.3) { tgt.firedLowHp = true; fireTrigger(b, tgt, 'on_low_hp'); }
  return dmg;
}

function kill(b: Battle, u: BattleUnit, killer: BattleUnit | null): void {
  u.alive = false; u.hp = 0; u.meter = 0;
  for (const s of u.statuses) emit(b, { type: 'status_removed', targetId: u.id, status: s.id, reason: 'death' });
  u.statuses = [];
  if (u.side === 'player') b.playerDeaths++; else if (u.boss) b.bossesDefeated++;
  emit(b, { type: 'death', unitId: u.id, killerId: killer?.id ?? null });
  if (killer && killer !== u) fireTrigger(b, killer, 'on_kill');
  for (const ally of friendsOf(b, u)) fireTrigger(b, ally, 'on_ally_death');
}

function heal(b: Battle, srcId: string | null, t: BattleUnit, amount: number): void {
  if (!t.alive) return;
  const amt = Math.max(0, Math.min(amount, t.maxHp - t.hp));
  t.hp += amt;
  emit(b, { type: 'heal', sourceId: srcId, targetId: t.id, amount: amt, hpAfter: t.hp });
}

function tryStatus(b: Battle, src: BattleUnit, t: BattleUnit, eff: Extract<Effect, { kind: 'status' }>): void {
  let p = norm(eff.chance);
  if (isDebuff(eff.status)) {
    if (has(t, 'invulnerable')) { emit(b, { type: 'status_resisted', sourceId: src.id, targetId: t.id, status: eff.status }); return; }
    p = Math.min(1, Math.max(0, norm(eff.chance) * (1 + src.stats.acc - t.stats.res)));
  }
  if (b.rng() >= p) {
    if (isDebuff(eff.status)) emit(b, { type: 'status_resisted', sourceId: src.id, targetId: t.id, status: eff.status });
    return;
  }
  applyStatus(b, src, t, eff.status, eff.turns, eff.power);
}

export function applyStatus(b: Battle, src: BattleUnit, t: BattleUnit, id: StatusId, turns: number, power?: number): void {
  const pw = power === undefined ? STATUS_DEFAULT_POWER[id] : norm(power);
  const dur = turns + (t.id === b.currentId ? 1 : 0); // compensate the end-of-turn tick when self-buffing
  const amount = id === 'burn' || id === 'bleed' ? effAtk(src) * pw : id === 'shield' ? t.maxHp * pw : 0;
  const cur = status(t, id);
  if (cur) { cur.turns = Math.max(cur.turns, dur); cur.power = Math.max(cur.power, pw); cur.amount = Math.max(cur.amount, amount); cur.sourceId = src.id; }
  else t.statuses.push({ id, turns: dur, power: pw, amount, sourceId: src.id });
  emit(b, { type: 'status_applied', sourceId: src.id, targetId: t.id, status: id, turns: dur, power: pw });
}

function removeStatuses(b: Battle, t: BattleUnit, pred: (s: StatusInstance) => boolean, reason: 'cleanse' | 'dispel'): void {
  if (!t.alive) return;
  for (const s of t.statuses.filter(pred)) emit(b, { type: 'status_removed', targetId: t.id, status: s.id, reason });
  t.statuses = t.statuses.filter(s => !pred(s));
}

// ---------- turn flow ----------
function nextActor(b: Battle): BattleUnit {
  const units = allUnits(b).filter(u => u.alive);
  let best = units[0]!, bestT = Infinity;
  for (const u of units) {
    const t = u.meter >= 100 ? 0 : (100 - u.meter) / effSpd(u);
    if (t < bestT - 1e-9) { best = u; bestT = t; }
  }
  if (bestT > 0) for (const u of units) u.meter += effSpd(u) * bestT;
  return best;
}

function finish(b: Battle, victory: boolean, reason?: 'wipe' | 'stalemate'): void {
  if (b.state !== 'running') return;
  b.state = victory ? 'victory' : 'defeat';
  b.pendingId = null; b.currentId = null;
  if (victory) emit(b, { type: 'victory', turns: b.turn });
  else { b.defeatReason = reason; emit(b, { type: 'defeat', reason: reason ?? 'wipe' }); }
}

function checkEnd(b: Battle): void {
  if (b.state !== 'running') return;
  if (b.players.every(p => !p.alive)) { finish(b, false, 'wipe'); return; }
  if (b.enemies.every(e => !e.alive)) {
    emit(b, { type: 'wave_clear', wave: b.waveIndex });
    if (b.waveIndex + 1 < b.waves.length) spawnWave(b, b.waveIndex + 1);
    else finish(b, true);
  }
}

function tickStart(b: Battle, u: BattleUnit): void {
  for (const s of [...u.statuses]) {
    if (!u.alive) return;
    const src = getUnit(b, s.sourceId) ?? null;
    if (s.id === 'burn') inflict(b, u, Math.max(1, Math.round(s.amount)), { source: null, dot: 'burn' });
    else if (s.id === 'poison') inflict(b, u, Math.max(1, Math.round(u.maxHp * s.power)), { source: null, dot: 'poison' });
    else if (s.id === 'bleed') inflict(b, u, Math.max(1, Math.round(s.amount / (1 + effDef(u) / 300))), { source: null, dot: 'bleed' });
    else if (s.id === 'regen') heal(b, src?.id ?? null, u, Math.round(u.maxHp * s.power));
  }
}

function endTurn(b: Battle, u: BattleUnit, usedIdx: number): void {
  if (u.alive) {
    for (const s of [...u.statuses]) {
      if (--s.turns <= 0) { u.statuses = u.statuses.filter(x => x !== s); emit(b, { type: 'status_expired', targetId: u.id, status: s.id }); }
    }
    u.cooldowns = u.cooldowns.map((c, i) => (i === usedIdx ? c : Math.max(0, c - 1)));
  }
  b.currentId = null; b.pendingId = null;
  checkEnd(b);
}

function beginTurn(b: Battle): void {
  if (b.turn >= b.maxTurns) { finish(b, false, 'stalemate'); return; }
  const u = nextActor(b);
  b.turn++; b.currentId = u.id; u.meter = 0;
  emit(b, { type: 'turn_start', unitId: u.id, turn: b.turn });
  tickStart(b, u);
  if (!u.alive) { endTurn(b, u, -1); return; }
  const stun = has(u, 'stun') ? 'stun' : has(u, 'freeze') ? 'freeze' : null;
  if (stun) { emit(b, { type: 'turn_skipped', unitId: u.id, reason: stun }); endTurn(b, u, -1); return; }
  fireTrigger(b, u, 'on_turn_start');
  if (b.enemies.every(e => !e.alive) || b.players.every(p => !p.alive) || !u.alive) { endTurn(b, u, -1); return; }
  if (u.side === 'player' && !b.auto) { b.pendingId = u.id; return; }
  act(b, u);
}

function usableIndexes(u: BattleUnit): number[] {
  const silenced = has(u, 'silence');
  const out: number[] = [];
  u.skills.forEach((s, i) => { if (!s.passive && (u.cooldowns[i] ?? 0) === 0 && !(silenced && s.cooldown > 0)) out.push(i); });
  return out;
}

export function chooseAction(b: Battle, u: BattleUnit): { skillIndex: number; targetId?: string } {
  const legal = usableIndexes(u);
  const sk = (i: number) => u.skills[i]!;
  const isAllyTarget = (s: Skill) => s.target === 'ally' || s.target === 'all_allies' || s.target === 'lowest_hp_ally' || s.target === 'self';
  const healing = legal.filter(i => isAllyTarget(sk(i)) && sk(i).effects.some(e => e.kind === 'heal'));
  const friends = friendsOf(b, u);
  const lowest = lowestBy(friends, hpRatio);
  const rev = legal.find(i => reviveSkill(sk(i)) && friendsOf(b, u, false).some(f => !f.alive));
  if (rev !== undefined) return { skillIndex: rev };
  if (lowest && hpRatio(lowest) < 0.6 && healing.length) return { skillIndex: healing[0]!, targetId: lowest.id };
  const anyDebuff = friends.some(f => f.statuses.some(s => isDebuff(s.id)));
  const strong = legal.filter(i => {
    const s = sk(i);
    if (s.cooldown <= 0 || reviveSkill(s) || healing.includes(i)) return false;
    if (s.effects.every(e => e.kind === 'cleanse')) return anyDebuff;
    return true;
  });
  if (strong.length) {
    const i = strong.reduce((m, c) => (sk(c).cooldown >= sk(m).cooldown ? c : m));
    return { skillIndex: i };
  }
  return { skillIndex: legal.includes(0) ? 0 : (legal[0] ?? 0) };
}

function act(b: Battle, u: BattleUnit): void {
  const { skillIndex, targetId } = chooseAction(b, u);
  runSkill(b, u, skillIndex, targetId);
}

function runSkill(b: Battle, u: BattleUnit, idx: number, targetId?: string): void {
  executeSkill(b, u, idx, targetId, false);
  u.cooldowns[idx] = u.skills[idx]?.cooldown ?? 0;
  endTurn(b, u, idx);
}

// ---------- public API ----------
export function stepTurn(b: Battle): BattleEvent[] {
  const start = b.events.length;
  if (b.state !== 'running') return [];
  if (b.pendingId) {
    const u = getUnit(b, b.pendingId);
    if (u && b.auto) act(b, u);
  } else beginTurn(b);
  return b.events.slice(start);
}

export function getActiveUnit(b: Battle): BattleUnit | null {
  const id = b.pendingId ?? b.currentId;
  return id ? getUnit(b, id) ?? null : null;
}

export function getLegalSkills(b: Battle, unit?: BattleUnit | null): LegalSkill[] {
  const u = unit ?? getActiveUnit(b);
  if (!u || !u.alive) return [];
  return usableIndexes(u).map(index => {
    const skill = u.skills[index]!;
    let targetIds: string[] = [];
    let needsTarget = false;
    if (skill.target === 'enemy') {
      const foes = foesOf(b, u); const t = foes.find(f => has(f, 'taunt'));
      targetIds = (t ? [t] : foes).map(f => f.id); needsTarget = targetIds.length > 1;
    } else if (skill.target === 'ally') {
      targetIds = allyPool(b, u, skill).map(f => f.id); needsTarget = targetIds.length > 1;
    }
    return { index, skill, targetIds, needsTarget };
  });
}

export function performAction(b: Battle, skillIndex: number, targetId?: string): BattleEvent[] {
  const u = b.pendingId ? getUnit(b, b.pendingId) : undefined;
  if (b.state !== 'running' || !u) throw new Error('No unit is awaiting input');
  const legal = getLegalSkills(b, u).find(l => l.index === skillIndex);
  if (!legal) throw new Error(`Skill ${skillIndex} is not usable`);
  if (targetId !== undefined && legal.targetIds.length && !legal.targetIds.includes(targetId)) throw new Error('Illegal target');
  const start = b.events.length;
  runSkill(b, u, skillIndex, targetId);
  return b.events.slice(start);
}

export function getResult(b: Battle): BattleResult {
  return {
    victory: b.state === 'victory', reason: b.defeatReason, turns: b.turn,
    wavesCleared: b.state === 'victory' ? b.waves.length : b.waveIndex, totalWaves: b.waves.length,
    survivors: b.players.filter(p => p.alive).map(p => p.id), deaths: b.playerDeaths, bossesDefeated: b.bossesDefeated,
  };
}

export function runToEnd(b: Battle): BattleResult {
  b.auto = true;
  let guard = 0;
  while (b.state === 'running' && guard++ < 100000) stepTurn(b);
  return getResult(b);
}
