import { describe, expect, it } from 'vitest';
import { bearer, makeApp, registerUser, type TestApp } from './helpers';
import { Sim } from './sim';
import { loadAuth } from '../src/ledger';
import { diffProtected } from '../../src/engine/ledgerGuard';
import type { PlayerSave } from '../../src/core/types';

const T0 = Date.UTC(2026, 11, 4, 12);
let n = 0;
async function setup(sessions = true) {
  const app = makeApp(T0);
  const sim = new Sim(`acc_${String(++n).padStart(8, '0')}-5555-6666-7777-888888888888`, T0);
  const r = await registerUser(app, `s${n}@example.com`, { displayName: `Saver${n}`, guestSave: sim.save });
  const h = (extra: Record<string, string> = {}) => bearer(r.token, extra);
  const claim = () => app.call('POST', '/v1/economy/claim', { txns: sim.txns }, h());
  const put = (save: PlayerSave, rev = '1') => app.call('PUT', '/v1/save', { save }, h({ 'If-Match': rev }));
  const auth = async () => (await loadAuth(app.env, sim.id))!.save;
  const logs = (kind: string) => (app.env.DB as any).raw.prepare('SELECT detail FROM security_log WHERE kind = ?').all(kind) as { detail: string }[];
  if (sessions) { sim.at(T0 + 60_000); sim.do((e, s) => e.summon(s, 'premium', 1, 'scroll')); sim.at(T0 + 90_000); sim.clear('c1s1', 11); await claim(); }
  return { app, sim, h, claim, put, auth, logs, r };
}
const copy = (s: PlayerSave): PlayerSave => JSON.parse(JSON.stringify(s));

describe('GET and PUT /v1/save', () => {
  it('requires If-Match, auth and a matching account', async () => {
    const { app, sim, h } = await setup(false);
    expect((await app.call('PUT', '/v1/save', { save: sim.save }, h())).status).toBe(428);
    expect((await app.call('PUT', '/v1/save', { save: { ...sim.save, accountId: 'acc_zzzzzzzz-0000' } }, h({ 'If-Match': '1' }))).body.error).toBe('account_mismatch');
    expect((await app.call('PUT', '/v1/save', undefined, h({ 'If-Match': '1' }))).status).toBe(400);
    expect((await app.call('GET', '/v1/save')).status).toBe(401);
  });

  it('accepts an honest save after its transactions were claimed, and merges the player-owned fields', async () => {
    const { sim, put, auth, app, h } = await setup();
    const up = copy(sim.save); up.displayName = 'RenamedHero'; up.squad = [...up.squad].reverse();
    const r = await put(up);
    expect(r.status).toBe(200); expect(r.body.revision).toBe('2');
    const g = await app.call('GET', '/v1/save', undefined, h());
    expect(g.body.save.displayName).toBe('RenamedHero'); expect(g.body.save.squad).toEqual(up.squad);
    expect(diffProtected(g.body.save, await auth())).toEqual([]);
  });

  it('a brand-new account starts from the fixed baseline; an uploaded save cannot inflate it', async () => {
    const app = makeApp(T0); const sim = new Sim(`acc_${String(++n).padStart(8, '0')}-5555-6666-7777-888888888888`, T0);
    const r = await registerUser(app, 'first@example.com');
    const g = await app.call('GET', '/v1/save', undefined, bearer(r.token));
    expect(g.status).toBe(200); expect(g.body.save.currencies).toEqual({ gold: 5000, diamonds: 600 }); expect(g.body.save.rngNonce).toBe(0);
    const rich = { ...sim.save, accountId: r.accountId, currencies: { gold: 1e12, diamonds: 1e9 } };
    const p = await app.call('PUT', '/v1/save', { save: rich }, bearer(r.token, { 'If-Match': g.body.revision }));
    expect(p.status).toBe(409); expect(p.body.error).toBe('ledger_mismatch');                // no baseline import any more: nothing to clamp, just refused
  });
});

describe('a save that does not match the ledger is rejected and logged', () => {
  const tampers: [string, (s: PlayerSave) => void, string][] = [
    ['edited gems', (s) => { s.currencies.diamonds += 9999; }, 'currencies'],
    ['edited gold', (s) => { s.currencies.gold = 99_999_999; }, 'currencies'],
    ['edited hero level', (s) => { s.heroes[0]!.level = 50; }, 'heroes'],
    ['edited hero stars', (s) => { s.heroes[1]!.stars = 6; }, 'heroes'],
    ['an extra hero', (s) => { s.heroes.push({ ...s.heroes[0]!, uid: 'h_forged', defId: 'do_aurelian_the_unsetting' }); }, 'heroes'],
    ['gear that was never earned', (s) => { s.gear.push({ uid: 'g_forged', slot: 'weapon', rarity: 'ultra_rare', level: 15, set: 'ember_forged', main: { stat: 'atk', value: 200 }, subs: [] }); }, 'gear'],
    ['stages that were never cleared', (s) => { s.progress.clearedStages['c2s10'] = 3; s.progress.chapterUnlocked = 6; }, 'progress'],
    ['extra scrolls', (s) => { s.quests.counters['item:summon_scroll_premium'] = 500; }, 'items'],
    ['rolled-back summon pity', (s) => { s.summon.pityUltra = 0; s.summon.totalSummons = 0; }, 'summon'],
  ];
  it.each(tampers)('%s', async (_name, edit, field) => {
    const { app, sim, put, auth, logs, h } = await setup();
    const real = copy(await auth());
    const up = copy(sim.save); edit(up);
    const r = await put(up);
    expect(r.status).toBe(409); expect(r.body.error).toBe('ledger_mismatch'); expect(r.body.fields).toContain(field);
    expect(diffProtected(r.body.save, real)).toEqual([]);                                      // the response carries the real state to adopt
    expect(diffProtected(await auth(), real)).toEqual([]);                                     // nothing changed on the server
    expect(logs('ledger_mismatch')).toHaveLength(1);
    const g = await app.call('GET', '/v1/save', undefined, h());
    expect(diffProtected(g.body.save, real)).toEqual([]);
  });

  it('a hand-edited row cannot leak through GET: the server shows its own economy', async () => {
    const { app, sim, h, auth } = await setup();
    const row = (app.env.DB as any).raw.prepare('SELECT json FROM saves WHERE account_id = ?').get(sim.id) as { json: string };
    const poisoned = JSON.parse(row.json) as PlayerSave; poisoned.currencies.diamonds = 123456; poisoned.heroes[0]!.level = 50;
    (app.env.DB as any).raw.prepare('UPDATE saves SET json = ? WHERE account_id = ?').run(JSON.stringify(poisoned), sim.id);
    const g = await app.call('GET', '/v1/save', undefined, h());
    expect(g.body.save.currencies.diamonds).toBe((await auth()).currencies.diamonds);
    expect(g.body.save.heroes[0].level).toBe((await auth()).heroes[0]!.level);
  });

  it('edited squad: unknown heroes are removed (corrected), the economy is untouched, and it is logged', async () => {
    const { sim, put, auth, logs, app, h } = await setup();
    const up = copy(sim.save); up.squad = ['h_nobody', up.heroes[0]!.uid, 'h_other', up.heroes[0]!.uid];
    const r = await put(up);
    expect(r.status).toBe(200); expect(r.body.corrected).toEqual(['squad']);
    const g = await app.call('GET', '/v1/save', undefined, h());
    expect(g.body.save.squad).toEqual([up.heroes[0]!.uid]);
    expect(diffProtected(g.body.save, await auth())).toEqual([]);
    expect(logs('squad_corrected')).toHaveLength(1);
  });

  it('an all-unknown squad falls back to the server squad', async () => {
    const { sim, put, auth, app, h } = await setup();
    const up = copy(sim.save); up.squad = ['h_nobody'];
    await put(up);
    expect((await app.call('GET', '/v1/save', undefined, h())).body.save.squad).toEqual((await auth()).squad);
  });

  it('a save ahead of the ledger (unclaimed transactions) must claim first, then it is accepted', async () => {
    const { sim, put, claim, app, h } = await setup();
    sim.at(T0 + 200_000); sim.do((e, s) => e.visitShop(s));
    const early = await put(copy(sim.save));
    expect(early.status).toBe(409); expect(early.body.error).toBe('ledger_behind');
    expect((app.env.DB as any).raw.prepare("SELECT COUNT(*) n FROM security_log WHERE kind = 'ledger_mismatch'").get().n).toBe(0);   // honest lag is not an offence
    expect((await claim()).body.rejected).toBeNull();
    expect((await put(copy(sim.save))).status).toBe(200);
    void h;
  });

  it('a stale device is told to adopt the server save', async () => {
    const { sim, put, claim } = await setup();
    const stale = copy(sim.save);
    sim.at(T0 + 200_000); sim.do((e, s) => e.visitShop(s)); await claim();
    const r = await put(stale);
    expect(r.status).toBe(409); expect(r.body.conflict).toBe('remote_won');
    expect(r.body.save.rngNonce).toBe(sim.save.rngNonce);
  });
});

describe('backups and restore', () => {
  it('keeps the last 3 replaced saves, newest in slot 0', async () => {
    const { app, put, sim, h } = await setup();
    for (let i = 0; i < 5; i++) { app.clock.t += 1000; const up = copy(sim.save); up.displayName = `Name${i}`; expect((await put(up, String(i + 1))).status).toBe(200); }
    const b = (await app.call('GET', '/v1/save/backups', undefined, h())).body.backups;
    expect(b.map((x: { slot: number }) => x.slot)).toEqual([0, 1, 2]);
    expect(JSON.parse((app.env.DB as any).raw.prepare('SELECT json FROM save_backups WHERE slot = 0').get().json).displayName).toBe('Name3');
  });

  it('restore brings back the player-owned fields, backs the current save up first, and never rolls back the economy', async () => {
    const { app, put, sim, h, auth, claim } = await setup();
    const a = copy(sim.save); a.displayName = 'First'; await put(a, '1');
    const b = copy(sim.save); b.displayName = 'Second'; await put(b, '2');
    sim.at(T0 + 300_000); sim.do((e, s) => e.visitShop(s)); await claim();                 // the economy moves on after the backup
    const gemsNow = (await auth()).currencies.diamonds, nonceNow = (await auth()).rngNonce;
    const r = await app.call('POST', '/v1/save/backups/0/restore', undefined, h());
    expect(r.status).toBe(200); expect(r.body.save.displayName).toBe('First');
    expect(r.body.save.rngNonce).toBe(nonceNow); expect(r.body.save.currencies.diamonds).toBe(gemsNow);
    expect((await app.call('GET', '/v1/save/backups', undefined, h())).body.backups[0].reason).toBe('restore');
    const back = await app.call('POST', '/v1/save/backups/0/restore', undefined, h());
    expect(back.body.save.displayName).toBe('Second');
  });

  it('rejects bad slots and missing backups; other accounts cannot see them', async () => {
    const { app, h } = await setup();
    expect((await app.call('POST', '/v1/save/backups/7/restore', undefined, h())).status).toBe(400);
    expect((await app.call('POST', '/v1/save/backups/2/restore', undefined, h())).status).toBe(404);
    const other = await registerUser(app, 'other@example.com');
    expect((await app.call('GET', '/v1/save/backups', undefined, bearer(other.token))).body.backups).toEqual([]);
    expect((await app.call('POST', '/v1/save/backups/0/restore', undefined, bearer(other.token))).status).toBe(404);
  });

  it('DELETE removes the save, its backups and the ledger', async () => {
    const { app, h, sim } = await setup();
    expect((await app.call('DELETE', '/v1/save', undefined, h())).status).toBe(204);
    expect((app.env.DB as any).raw.prepare('SELECT COUNT(*) n FROM txns').get().n).toBe(0);
    expect((await loadAuth(app.env, sim.id))).toBeNull();
    const fresh = await app.call('GET', '/v1/save', undefined, h());                        // the account itself stays; its game starts over from the baseline
    expect(fresh.status).toBe(200); expect(fresh.body.save.rngNonce).toBe(0); expect(fresh.body.save.currencies).toEqual({ gold: 5000, diamonds: 600 });
  });
});

describe('owner-granted admin role with SKIP_REPLAY_FOR_ADMIN (local dev only)', () => {
  it('an admin account may upload an edited save; it re-baselines the ledger and is logged', async () => {
    const { app, sim, put, auth, logs } = await setup();
    (app.env.DB as any).raw.prepare("INSERT INTO admin_roles (account_id, role, granted_by, granted_at) VALUES (?, 'admin', 'owner', 0)").run(sim.id);
    const up = copy(sim.save); up.currencies.diamonds = 7777; up.heroes[0]!.level = 40;
    expect((await put(up)).status).toBe(409);                                         // the role alone does nothing: the flag is off by default
    Object.assign(app.env, { SKIP_REPLAY_FOR_ADMIN: '1', ENVIRONMENT: 'local' }); app.host = 'localhost';
    const r = await put(up);
    expect(r.status).toBe(200);
    expect((await auth()).currencies.diamonds).toBe(7777);
    expect(logs('admin_rebaseline')).toHaveLength(1);
  });
});
