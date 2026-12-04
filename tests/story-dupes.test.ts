import { describe, expect, it } from 'vitest';
import { chapters } from '../src/data/story/chapters';
import { chapterIntros, prologue } from '../src/data/story/dialogue';

describe('story text', () => {
  it('prologue, chapter intros and stage stories never repeat a line', () => {
    const seen = new Map<string, string>();
    const add = (where: string, line: string) => {
      const k = line.trim().toLowerCase();
      expect(seen.has(k), `"${line}" appears in both ${seen.get(k)} and ${where}`).toBe(false);
      seen.set(k, where);
    };
    prologue.forEach((l) => add('prologue', l));
    Object.entries(chapterIntros).forEach(([c, ls]) => ls.forEach((l) => add(`intro ${c}`, l)));
    chapters.forEach((c) => c.stages.forEach((s) => s.story?.forEach((l) => add(s.id, l))));
  });
});
