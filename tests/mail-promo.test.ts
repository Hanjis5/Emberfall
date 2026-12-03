import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/core/clock';
import { DAY_MS, newSave } from '../src/engine/rewards';
import { MAIL_KEEP_MS, addMail, getMail, mailStatus, markRead, mergeMail, unreadCount } from '../src/engine/mail';
import { buildBundledPack } from '../src/services/content';
import { EconomyError, createLocalEconomy, replayTxn } from '../src/services/economy';
import { MemoryStore } from '../src/services/storage';
import { dailyLoginMail, parseMailFile, rewardFromSimple } from '../src/services/mail';
import { AttemptLimiter, LocalHashedPromoProvider, PromoError, hashCode, normalizeCode } from '../src/services/promo';
import { sendTestMail, createPromoCode } from '../src/admin/cheats';

const content = buildBundledPack();
const RAW = import.meta.glob('../public/{mail,promo}/*.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const raw = (name: string): string => RAW[`../public/${name}`]!;
const T0 = Date.parse('2026-12-10T09:00:00Z');
const fresh = () => newSave('acc_m', 'M', T0, content.heroes.slice(0, 4).map((h) => h.id));
const eco = (t = T0) => createLocalEconomy({ clock: new FakeClock(t), content });
const gift = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id, body: 'b', sentAt: T0, reward: { items: [{ kind: 'diamonds' as const, amount: 50 }, { kind: 'energy' as const, amount: 30 }] }, ...over });

describe('inbox rules', () => {
  it('delivers once, skips expired, and never redelivers a claimed message', () => {
    let s = mergeMail(fresh(), [gift('a'), gift('b', { expiresAt: T0 - 1 })], T0);
    expect(getMail(s).inbox.map((m) => m.id)).toEqual(['a']);
    expect(mergeMail(s, [gift('a')], T0)).toBe(s);
    s = eco().claimMail(s, 'a').save;
    expect(mergeMail(s, [gift('a')], T0 + 1000)).toBe(s);
  });
  it('badge counts unclaimed reward mail and unread info mail, not expired', () => {
    let s = mergeMail(fresh(), [gift('r'), { id: 'n', title: 'news', body: '', sentAt: T0 }, gift('x', { expiresAt: T0 + 1000 })], T0);
    expect(unreadCount(s, T0)).toBe(3);
    expect(unreadCount(s, T0 + 2000)).toBe(2);
    s = markRead(s, T0);
    expect(unreadCount(s, T0)).toBe(2);
  });
  it('claimed and expired mail clears 30 days later, tombstone keeps it from returning', () => {
    let s = mergeMail(fresh(), [gift('c'), gift('e', { expiresAt: T0 + 1000 })], T0);
    s = eco().claimMail(s, 'c').save;
    const later = T0 + MAIL_KEEP_MS + 5000;
    s = mergeMail(s, [gift('c'), gift('e', { expiresAt: T0 + 1000 })], later);
    expect(getMail(s).inbox).toHaveLength(0);
    expect(getMail(s).done.c).toBeDefined();
  });
});

describe('claiming goes through the economy', () => {
  it('applies the reward, logs a ledger txn, is replayable', () => {
    const s = mergeMail(fresh(), [gift('a')], T0);
    const before = s.currencies.diamonds;
    const t = eco().claimMail(s, 'a');
    expect(t.save.currencies.diamonds).toBe(before + 50);
    expect(t.save.energy.value).toBe(130);
    expect(t.txn.kind).toBe('mail_claim'); expect(t.save.ledger.at(-1)?.kind).toBe('mail_claim');
    expect(replayTxn(s, t.txn, content)).toBe(true);
    expect(mailStatus(t.save, getMail(t.save).inbox[0]!, T0)).toBe('claimed');
  });
  it('refuses double claims, expired mail and info-only mail', () => {
    const s = mergeMail(fresh(), [gift('a'), gift('x', { expiresAt: T0 + 10 }), { id: 'n', title: 'n', body: '', sentAt: T0 }], T0);
    const done = eco().claimMail(s, 'a').save;
    expect(() => eco().claimMail(done, 'a')).toThrow(EconomyError);
    expect(() => eco(T0 + 20).claimMail(s, 'x')).toThrow(EconomyError);
    expect(() => eco().claimMail(s, 'n')).toThrow(EconomyError);
    expect(() => eco().claimMail(s, 'nope')).toThrow(EconomyError);
  });
  it('claim all collects every claimable message, a hero reward works', () => {
    const heroId = content.heroes[40]!.id;
    const s = mergeMail(fresh(), [gift('a'), gift('b'), gift('h', { reward: { items: [{ kind: 'hero' as const, defId: heroId }] } })], T0);
    const t = eco().claimAllMail(s);
    expect(t.save.currencies.diamonds).toBe(s.currencies.diamonds + 100);
    expect(t.save.heroes.some((h) => h.defId === heroId)).toBe(true);
    expect(unreadCount(t.save, T0)).toBe(0);
    expect(() => eco().claimAllMail(t.save)).toThrow(EconomyError);
  });
});

describe('mail file and daily login', () => {
  it('filters by audience and converts simple rewards', () => {
    const raw = { messages: [
      { id: 'all', title: 'All', body: '', reward: { diamonds: 5, heroId: 'h1' } },
      { id: 'me', to: ['acc_m'], title: 'Me', body: '' },
      { id: 'other', to: ['acc_x'], title: 'Other', body: '' },
      { id: 'bad' },
    ] };
    const msgs = parseMailFile(raw, 'acc_m');
    expect(msgs.map((m) => m.id)).toEqual(['all', 'me']);
    expect(msgs[0]!.reward!.items).toHaveLength(2);
    expect(rewardFromSimple({})).toBeUndefined();
  });
  it('the shipped mail file parses', () => {
    const file = JSON.parse(raw('mail/mail.json'));
    expect(parseMailFile(file, 'acc_m').length).toBeGreaterThanOrEqual(2);
  });
  it('daily login mail has one stable id per UTC day', () => {
    expect(dailyLoginMail(T0).id).toBe(dailyLoginMail(T0 + 3600_000).id);
    expect(dailyLoginMail(T0).id).not.toBe(dailyLoginMail(T0 + DAY_MS).id);
    const s = mergeMail(mergeMail(fresh(), [dailyLoginMail(T0)], T0), [dailyLoginMail(T0 + 5000)], T0 + 5000);
    expect(getMail(s).inbox).toHaveLength(1);
  });
});

const codesFile = raw('promo/codes.json');
const fetchFn = (async () => new Response(codesFile)) as unknown as typeof fetch;

describe('promo codes', () => {
  const mk = (store = new MemoryStore()) => ({ store, p: new LocalHashedPromoProvider({ store, url: 'x', fetchFn }) });

  it('the shipped file holds hashes only', () => {
    const { codes } = JSON.parse(codesFile) as { codes: Record<string, unknown>[] };
    for (const c of codes) { expect(c).not.toHaveProperty('code'); expect(c.codeHash).toMatch(/^[0-9a-f]{64}$/); }
    expect(codesFile).not.toMatch(/"(EMBERFALL|LANTERN50|OLDEMBER|NOTYET|ONEUSE)"/i);
  });
  it('normalizes and hashes consistently', async () => {
    expect(normalizeCode(' ember-fall ')).toBe('EMBERFALL');
    expect(await hashCode('emberfall')).toBe(await hashCode(' EMBER-FALL '));
    expect(await hashCode('EMBERFALL')).toBe(JSON.parse(codesFile).codes[0].codeHash);
  });
  it('valid code -> inbox mail, not currency; one use per account', async () => {
    const { p } = mk();
    const grant = await p.lookup('emberfall', 'acc_m', T0);
    const s = fresh();
    const t = eco().redeemPromo(s, grant);
    expect(t.save.currencies).toEqual(s.currencies);
    expect(t.save.energy).toEqual(s.energy);
    expect(getMail(t.save).inbox[0]!.reward!.items.length).toBeGreaterThan(0);
    expect(() => eco().redeemPromo(t.save, grant)).toThrow(/already used/);
    expect(replayTxn(s, t.txn, content)).toBe(true);
    const claimed = eco().claimMail(t.save, getMail(t.save).inbox[0]!.id);
    expect(claimed.save.currencies.diamonds).toBe(s.currencies.diamonds + 100);
  });
  it('clear errors for invalid, expired, not started and exhausted', async () => {
    const { p } = mk();
    await expect(p.lookup('WRONGCODE', 'a', T0)).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('valid') });
    await expect(p.lookup('OLDEMBER', 'a', T0)).rejects.toMatchObject({ code: 'expired' });
    await expect(p.lookup('NOTYET', 'a', T0)).rejects.toMatchObject({ code: 'not_started' });
    const g = await p.lookup('ONEUSE', 'a', T0); await p.confirm(g.id);
    await expect(p.lookup('ONEUSE', 'b', T0)).rejects.toMatchObject({ code: 'exhausted' });
  });
  it('5 wrong guesses lock for a minute, then it works again; success resets', async () => {
    const { p } = mk();
    for (let i = 0; i < 4; i++) await expect(p.lookup(`NOPE${i}`, 'acc_g', T0 + i)).rejects.toMatchObject({ code: 'invalid' });
    await expect(p.lookup('NOPE4', 'acc_g', T0 + 5)).rejects.toMatchObject({ code: 'locked' });
    await expect(p.lookup('EMBERFALL', 'acc_g', T0 + 30_000)).rejects.toBeInstanceOf(PromoError);
    await expect(p.lookup('EMBERFALL', 'acc_g', T0 + 30_000)).rejects.toMatchObject({ code: 'locked' });
    await expect(p.lookup('EMBERFALL', 'acc_g', T0 + 61_000)).resolves.toBeTruthy();
    await expect(p.lookup('NOPEX', 'acc_g', T0 + 62_000)).rejects.toMatchObject({ code: 'invalid' });
    await p.lookup('EMBERFALL', 'acc_g', T0 + 63_000);
    for (let i = 0; i < 4; i++) await expect(p.lookup(`NOPE${i}`, 'acc_g', T0 + 64_000 + i)).rejects.toMatchObject({ code: 'invalid' });
  });
  it('limiter state is per account', async () => {
    const store = new MemoryStore();
    const a = new AttemptLimiter(store, 'k:a'), b = new AttemptLimiter(store, 'k:b');
    for (let i = 0; i < 5; i++) await a.fail(T0);
    expect(await a.waitMs(T0 + 1000)).toBeGreaterThan(50_000);
    expect(await b.waitMs(T0 + 1000)).toBe(0);
  });
});

describe('admin tools', () => {
  const admin = { accountId: 'x', username: 'admin', role: 'admin', guest: false } as never;
  const player = { accountId: 'x', username: 'p', role: 'player', guest: false } as never;
  it('send test mail needs admin and logs an admin txn', () => {
    expect(() => sendTestMail(player, fresh(), { title: 't', body: 'b' })).toThrow();
    const s = sendTestMail(admin, fresh(), { title: 't', body: 'b', reward: { diamonds: 10 } }, T0);
    expect(getMail(s).inbox).toHaveLength(1);
    expect(s.ledger.at(-1)?.kind).toBe('admin');
  });
  it('created codes are stored hashed and redeemable by the provider', async () => {
    const store = new MemoryStore();
    await expect(createPromoCode(player, { code: 'X', reward: { diamonds: 1 }, startsAt: '2026-01-01', endsAt: '2027-01-01' }, store)).rejects.toThrow();
    await createPromoCode(admin, { code: 'DEBUG-ME', reward: { diamonds: 7 }, startsAt: '2026-01-01T00:00:00Z', endsAt: '2028-01-01T00:00:00Z' }, store);
    expect(await store.get('admin:promos')).not.toMatch(/DEBUG/i);
    const p = new LocalHashedPromoProvider({ store, url: 'x', fetchFn, adminCodes: true });
    expect((await p.lookup('debugme', 'a', T0)).reward.items[0]).toEqual({ kind: 'diamonds', amount: 7 });
  });
});
