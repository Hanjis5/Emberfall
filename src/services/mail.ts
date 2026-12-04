/**
 * Mail delivery. A MailProvider only fetches messages; it never touches the save or grants anything.
 * Delivery goes through engine/mail.mergeMail, claiming through EconomyService.claimMail.
 *
 * Local build: LocalFileMailProvider reads public/mail/mail.json (edit it, rebuild or reload).
 * Later: RemoteMailProvider asks the Worker for messages addressed to everyone, a group, or this player.
 */
import type { MailMsg, Reward, RewardItem } from '../core/types';
import { DAY_MS, startOfUtcDay } from '../engine/rewards';

/** Compact reward shape used in JSON files and promo definitions. */
export interface SimpleReward { gold?: number; diamonds?: number; energy?: number; shards?: number; scrollStandard?: number; scrollPremium?: number; heroId?: string }
export function rewardFromSimple(r: SimpleReward | undefined): Reward | undefined {
  if (!r) return undefined;
  const items: RewardItem[] = [];
  const add = (amount: number | undefined, make: (n: number) => RewardItem) => { if (amount && amount > 0) items.push(make(Math.trunc(amount))); };
  add(r.gold, (amount) => ({ kind: 'gold', amount }));
  add(r.diamonds, (amount) => ({ kind: 'diamonds', amount }));
  add(r.energy, (amount) => ({ kind: 'energy', amount }));
  add(r.shards, (amount) => ({ kind: 'shards', amount }));
  add(r.scrollStandard, (amount) => ({ kind: 'summon_scroll', tier: 'standard', amount }));
  add(r.scrollPremium, (amount) => ({ kind: 'summon_scroll', tier: 'premium', amount }));
  if (r.heroId) items.push({ kind: 'hero', defId: r.heroId });
  return items.length ? { items } : undefined;
}

export interface MailProvider {
  readonly name: string;
  /** Messages currently addressed to this account. */
  fetch(accountId: string, now: number): Promise<MailMsg[]>;
}

/** One entry of public/mail/mail.json. Dates are ISO strings. `to` is "all" or a list of account ids. */
export interface MailFileEntry { id: string; to?: 'all' | string[]; title: string; body: string; reward?: SimpleReward; sentAt?: string; expiresAt?: string }
export interface MailFile { messages: MailFileEntry[] }

const t = (iso: string | undefined, fallback?: number): number | undefined => {
  if (!iso) return fallback;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : fallback;
};

export function parseMailFile(raw: unknown, accountId: string): MailMsg[] {
  const list = (raw as MailFile | null)?.messages;
  if (!Array.isArray(list)) return [];
  const out: MailMsg[] = [];
  for (const e of list) {
    if (!e || typeof e.id !== 'string' || typeof e.title !== 'string') continue;
    const to = e.to ?? 'all';
    if (to !== 'all' && !(Array.isArray(to) && to.includes(accountId))) continue;
    const m: MailMsg = { id: e.id, title: e.title, body: typeof e.body === 'string' ? e.body : '', sentAt: t(e.sentAt, 0)!, source: 'file' };
    const reward = rewardFromSimple(e.reward);
    if (reward) m.reward = reward;
    const exp = t(e.expiresAt);
    if (exp !== undefined) m.expiresAt = exp;
    out.push(m);
  }
  return out;
}

/** Free daily login gift, delivered as ordinary mail so every reward goes through the inbox. */
export function dailyLoginMail(now: number): MailMsg {
  const day = startOfUtcDay(now);
  const id = `login_${new Date(day).toISOString().slice(0, 10)}`;
  return { id, title: 'Daily Hearth Gift', body: 'Thank you for keeping the lantern lit. Collect your daily gift before it fades.',
    reward: { items: [{ kind: 'gold', amount: 1000 }, { kind: 'energy', amount: 20 }] }, sentAt: day, expiresAt: day + 3 * DAY_MS, source: 'daily_login' };
}

export class LocalFileMailProvider implements MailProvider {
  readonly name = 'local-file (public/mail/mail.json)';
  constructor(private readonly url: string, private readonly fetchFn: typeof fetch = (...a) => fetch(...a)) {}
  async fetch(accountId: string, now: number): Promise<MailMsg[]> {
    let file: MailMsg[] = [];
    try {
      const res = await this.fetchFn(this.url, { cache: 'no-store' });
      if (res.ok) file = parseMailFile(await res.json(), accountId);
    } catch { /* offline or no file: only generated mail */ }
    return [...file, dailyLoginMail(now)];
  }
}

/** Placeholder for the server inbox. Contract: GET /v1/mail -> { messages: MailMsg[] } already filtered to this player. */
export class RemoteMailProvider implements MailProvider {
  readonly name = 'remote (server inbox)';
  constructor(private readonly api: { get<T>(path: string): Promise<T> }, private readonly signedIn: () => boolean = () => true) {}
  async fetch(): Promise<MailMsg[]> {
    if (!this.signedIn()) return [];
    const r = await this.api.get<{ messages: MailMsg[] }>('/v1/mail');
    return r.messages.map((m) => ({ ...m, source: 'server' as const }));
  }
}
