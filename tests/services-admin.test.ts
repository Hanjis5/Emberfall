import { describe, expect, it } from 'vitest';
import * as C from '../src/admin/cheats';
import { NotAuthorisedError } from '../src/admin/guard';
import type { Session } from '../src/services/auth';
import { MemoryStore } from '../src/services/storage';
import { makeSave } from './services-fixtures';

const sess = (role: 'player' | 'admin'): Session => ({ token: 't', accountId: 'a', username: 'u', role, guest: false, createdAt: 0, expiresAt: 1e15 });
const admin = sess('admin'), player = sess('player');

describe('admin cheats', () => {
  it('refuse non-admin and missing sessions', () => {
    const s = makeSave();
    const calls: (() => unknown)[] = [
      () => C.grantGold(player, s, 5), () => C.grantDiamonds(player, s, 5), () => C.setCurrencies(player, s, { gold: 1 }),
      () => C.grantHero(player, s, 'x'), () => C.grantAllHeroes(player, s, []), () => C.setHeroLevel(player, s, 'u', 5),
      () => C.setHeroStars(player, s, 'u', 5), () => C.setEnergy(player, s, 5), () => C.unlockChapter(player, s, 3),
      () => C.clearStage(player, s, 'x'), () => C.clearAllStages(player, s, []), () => C.grantScrolls(player, s, 'standard', 1),
      () => C.resetDailyQuests(player, s), () => C.completeQuest(player, s, 'q'), () => C.wipeSave(player, s),
      () => C.setPity(player, s, {}), () => C.setAdminToggles(player, C.defaultAdminState(), { godMode: true }),
      () => C.grantGold(null as unknown as Session, s, 5), () => C.clearAdminLog(player),
    ];
    for (const c of calls) expect(c).toThrow(NotAuthorisedError);
    expect(s.currencies.gold).toBe(100);
  });

  it('work for admin and do not mutate input', () => {
    let s = makeSave();
    const orig = JSON.stringify(s);
    s = C.grantGold(admin, s, 900);
    s = C.grantDiamonds(admin, s, 50);
    expect(s.currencies).toEqual({ gold: 1000, diamonds: 150 });
    s = C.setCurrencies(admin, s, { gold: 5 });
    expect(s.currencies).toEqual({ gold: 5, diamonds: 150 });
    s = C.grantHero(admin, s, 'hero_a', 5);
    s = C.grantAllHeroes(admin, s, [{ id: 'hero_a' }, { id: 'hero_b' }], 6);
    expect(s.heroes.map((h) => h.defId)).toEqual(['hero_a', 'hero_b']);
    const uid = s.heroes[0]!.uid;
    s = C.setHeroLevel(admin, s, uid, 60);
    s = C.setHeroStars(admin, s, uid, 5);
    expect(s.heroes[0]).toMatchObject({ level: 60, stars: 5 });
    expect(() => C.setHeroLevel(admin, s, 'missing', 3)).toThrow();
    s = C.setEnergy(admin, s, 999, 42);
    expect(s.energy).toEqual({ value: 999, updatedAt: 42 });
    s = C.unlockChapter(admin, s, 4);
    s = C.unlockChapter(admin, s, 2);
    expect(s.progress.chapterUnlocked).toBe(4);
    s = C.clearAllStages(admin, s, ['s1', 's2']);
    expect(Object.keys(s.progress.clearedStages)).toEqual(['s1', 's2']);
    s = C.grantScrolls(admin, s, 'premium', 3);
    expect(s.quests.counters['item:summon_scroll_premium']).toBe(3);
    s = C.completeQuest(admin, s, 'q1');
    s = C.setPity(admin, s, { rare: 9 });
    expect(s.summon.pityRare).toBe(9);
    s = C.resetDailyQuests(admin, s);
    expect(s.quests.dailyResetAt).toBe(0);
    s = C.wipeSave(admin, s, 77);
    expect(s.heroes).toEqual([]);
    expect(s.accountId).toBe('acct_test');
    expect(orig).toBe(JSON.stringify(makeSave()));
    expect(C.adminLog.length).toBeGreaterThan(5);
    expect(C.adminLog.at(-1)).toMatchObject({ action: 'wipeSave', admin: 'u' });
  });

  it('persists admin toggles under their own key', async () => {
    const store = new MemoryStore();
    let st = C.setAdminToggles(admin, C.defaultAdminState(), { godMode: true, speedMultiplier: 3 });
    await C.saveAdminState(admin, st, store);
    expect(await C.loadAdminState(admin, store)).toMatchObject({ godMode: true, speedMultiplier: 3 });
    await expect(C.loadAdminState(player, store)).rejects.toThrow(NotAuthorisedError);
    st = C.setAdminToggles(admin, st, { speedMultiplier: 999 });
    expect(st.speedMultiplier).toBe(10);
  });
});
