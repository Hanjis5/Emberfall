import { describe, it, expect } from 'vitest';
import { allHeroes } from '../src/data/heroes';
import { bonds } from '../src/data/bonds';
import { chapters, getEnemy } from '../src/data/story';
import { enemies } from '../src/data/enemies';
import { quests } from '../src/data/quests';

describe('hero roster', () => {
  it('has 120 heroes with the intended rarity split', () => {
    expect(allHeroes).toHaveLength(120);
    const c: Record<string, number> = {};
    allHeroes.forEach(h => (c[h.rarity] = (c[h.rarity] ?? 0) + 1));
    expect(c).toEqual({ common: 50, uncommon: 35, rare: 25, ultra_rare: 10 });
  });
  it('has globally unique ids, names, skill ids, skill names and art seeds', () => {
    const uniq = (xs: (string | number)[]) => new Set(xs).size === xs.length;
    expect(uniq(allHeroes.map(h => h.id))).toBe(true);
    expect(uniq(allHeroes.map(h => h.name))).toBe(true);
    expect(uniq(allHeroes.map(h => h.art.seed))).toBe(true);
    const skills = allHeroes.flatMap(h => h.skills);
    expect(uniq(skills.map(s => s.id))).toBe(true);
    expect(uniq(skills.map(s => s.name))).toBe(true);
  });
  it('gives every hero a basic attack and no passive-less ultra', () => {
    for (const h of allHeroes) {
      expect(h.skills[0]!.cooldown).toBe(0);
      if (h.rarity === 'ultra_rare') expect(h.skills.some(s => s.cooldown === 5)).toBe(true);
    }
  });
  it('uses percent-integer chances', () => {
    for (const s of allHeroes.flatMap(h => h.skills).concat(enemies.flatMap(e => e.skills)))
      for (const e of s.effects) if (e.kind === 'status') expect(e.chance).toBeGreaterThan(1);
  });
  it('bonds reference real heroes', () => {
    for (const b of bonds) for (const id of b.heroIds) expect(allHeroes.some(h => h.id === id)).toBe(true);
  });
});

describe('campaign', () => {
  it('has 60 stages whose enemies exist', () => {
    expect(chapters.flatMap(c => c.stages)).toHaveLength(60);
    for (const st of chapters.flatMap(c => c.stages)) for (const w of st.waves) for (const id of w) expect(getEnemy(id)).toBeTruthy();
  });
  it('has quests', () => expect(quests.length).toBeGreaterThanOrEqual(50));
});
