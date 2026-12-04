// Inbox rules (pure). Delivery, claiming and pruning; rewards are applied with applyReward and must be reached
// through EconomyService.claimMail / claimAllMail.
import type { MailMsg, MailState, PlayerSave, Reward } from '../core/types';
import { DAY_MS, applyReward, type ApplyOpts } from './rewards';
import { ARENA_DAY_MAIL, ARENA_WEEK_MAIL, isArenaReward } from './arena';
import { LB_MAIL_PREFIX, isLbReward } from './leaderboard';
import { BOSS_RUSH_MAIL, isBossRushReward } from './bossRush';
import type { Grant } from './types';

export const MAIL_KEEP_MS = 30 * DAY_MS;
export const MAIL_INBOX_MAX = 200;

export const emptyMail = (): MailState => ({ inbox: [], done: {}, promoUsed: [] });
export const getMail = (save: PlayerSave): MailState => save.mail ?? emptyMail();
const withMail = (save: PlayerSave, mail: MailState): PlayerSave => ({ ...save, mail });

export const hasReward = (m: MailMsg): boolean => !!m.reward && m.reward.items.length > 0;
export const isExpired = (m: MailMsg, now: number): boolean => m.expiresAt !== undefined && now >= m.expiresAt;
export type MailStatus = 'claimable' | 'claimed' | 'read' | 'expired' | 'unread';
export function mailStatus(save: PlayerSave, m: MailMsg, now: number): MailStatus {
  const done = getMail(save).done[m.id] !== undefined;
  if (done) return hasReward(m) ? 'claimed' : 'read';
  if (isExpired(m, now)) return 'expired';
  return hasReward(m) ? 'claimable' : 'unread';
}
/** Badge number: reward mail not yet claimed plus info mail not yet read, expired mail excluded. */
export const unreadCount = (save: PlayerSave, now: number): number =>
  getMail(save).inbox.filter((m) => { const st = mailStatus(save, m, now); return st === 'claimable' || st === 'unread'; }).length;

/** Drops claimed/read mail 30 days after it was claimed/read and expired mail 30 days after it expired. */
export function pruneMail(save: PlayerSave, now: number): PlayerSave {
  const mail = getMail(save);
  const keep = mail.inbox.filter((m) => {
    const at = mail.done[m.id];
    if (at !== undefined) return now - at < MAIL_KEEP_MS;
    if (m.expiresAt !== undefined && now >= m.expiresAt) return now - m.expiresAt < MAIL_KEEP_MS;
    return true;
  });
  return keep.length === mail.inbox.length ? save : withMail(save, { ...mail, inbox: keep });
}

/** Adds one message (promo redemption, admin test mail). Ignores ids already delivered. */
export function addMail(save: PlayerSave, msg: MailMsg): PlayerSave {
  const mail = getMail(save);
  if (mail.inbox.some((m) => m.id === msg.id) || mail.done[msg.id] !== undefined) return save;
  return withMail(save, { ...mail, inbox: [msg, ...mail.inbox].slice(0, MAIL_INBOX_MAX) });
}

/** Delivers messages from a provider: skips duplicates, already-claimed ids and anything expired; then prunes. */
export function mergeMail(save: PlayerSave, incoming: MailMsg[], now: number): PlayerSave {
  let s = save;
  for (const m of incoming) if (!isExpired(m, now)) s = addMail(s, m);
  return pruneMail(s, now);
}

/** Marks info-only mail as read (reward mail needs a claim). */
export function markRead(save: PlayerSave, now: number): PlayerSave {
  const mail = getMail(save);
  const done = { ...mail.done };
  let changed = false;
  for (const m of mail.inbox) if (!hasReward(m) && done[m.id] === undefined) { done[m.id] = now; changed = true; }
  return changed ? withMail(save, { ...mail, done }) : save;
}

type Fail = { ok: false; reason: 'unknown_mail' | 'already_claimed' | 'expired' | 'no_reward'; save: PlayerSave };
export function claimMail(save: PlayerSave, id: string, rng: () => number, now: number, opts: ApplyOpts = {}): { ok: true; save: PlayerSave; grants: Grant[]; reward: Reward } | Fail {
  const mail = getMail(save);
  const m = mail.inbox.find((x) => x.id === id);
  if (!m) return { ok: false, reason: 'unknown_mail', save };
  if (mail.done[id] !== undefined) return { ok: false, reason: 'already_claimed', save };
  if (isExpired(m, now)) return { ok: false, reason: 'expired', save };
  if (!hasReward(m) || (m.id.startsWith(LB_MAIL_PREFIX) && !isLbReward(m.reward)) || ((m.id.startsWith(ARENA_WEEK_MAIL) || m.id.startsWith(ARENA_DAY_MAIL)) && !isArenaReward(m.id, m.reward)) || (m.id.startsWith(BOSS_RUSH_MAIL) && !isBossRushReward(m.reward))) return { ok: false, reason: 'no_reward', save };
  const r = applyReward(save, m.reward!, rng, { ...opts, now });
  return { ok: true, save: withMail(r.save, { ...getMail(r.save), done: { ...getMail(r.save).done, [id]: now } }), grants: r.grants, reward: m.reward! };
}

export function claimAllMail(save: PlayerSave, rng: () => number, now: number, opts: ApplyOpts = {}): { save: PlayerSave; grants: Grant[]; claimed: string[] } {
  let s = save; const grants: Grant[] = []; const claimed: string[] = [];
  for (const m of [...getMail(save).inbox].reverse()) {
    if (mailStatus(s, m, now) !== 'claimable') continue;
    const r = claimMail(s, m.id, rng, now, opts);
    if (r.ok) { s = r.save; grants.push(...r.grants); claimed.push(m.id); }
  }
  return { save: s, grants, claimed };
}
