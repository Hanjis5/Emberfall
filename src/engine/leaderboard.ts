// Daily boss leaderboard rules shared by the app and the Worker (pure). The server computes every score by replaying
// the fight; rank rewards arrive as inbox mail and are claimed through EconomyService.claimMail like any other mail.
import type { MailMsg, Reward, RewardItem } from '../core/types';
import { hashSeed, txnSeed } from '../core/rng';
import { DAY_MS } from './rewards';

export const LB_ATTEMPT_SEEDS = 3;
export const LB_TOP = 100;
export const LB_MAIL_PREFIX = 'lb:';
export const LB_MAIL_TTL_MS = 30 * DAY_MS;

export interface LbTier { id: string; label: string; topPct: number; reward: RewardItem[] }
/** Paid the next UTC day by percent rank among everyone who posted a score that day. A player gets the first tier whose cut they meet. */
export const LB_TIERS: LbTier[] = [
  { id: 'top1', label: 'Top 1%', topPct: 1, reward: [{ kind: 'diamonds', amount: 60 }, { kind: 'gold', amount: 12_000 }, { kind: 'dust', amount: 20 }] },
  { id: 'top5', label: 'Top 5%', topPct: 5, reward: [{ kind: 'diamonds', amount: 40 }, { kind: 'gold', amount: 9_000 }, { kind: 'dust', amount: 14 }] },
  { id: 'top10', label: 'Top 10%', topPct: 10, reward: [{ kind: 'diamonds', amount: 30 }, { kind: 'gold', amount: 7_000 }, { kind: 'dust', amount: 10 }] },
  { id: 'top25', label: 'Top 25%', topPct: 25, reward: [{ kind: 'diamonds', amount: 20 }, { kind: 'gold', amount: 5_000 }, { kind: 'dust', amount: 6 }] },
  { id: 'top50', label: 'Top 50%', topPct: 50, reward: [{ kind: 'diamonds', amount: 12 }, { kind: 'gold', amount: 3_500 }, { kind: 'dust', amount: 4 }] },
  { id: 'all', label: 'Participant', topPct: 100, reward: [{ kind: 'diamonds', amount: 5 }, { kind: 'gold', amount: 2_000 }, { kind: 'dust', amount: 2 }] },
];
/** Largest rank (1-based) that still earns the tier for a field of `total` players. ceil, so rank 1 always gets Top 1%. */
export const tierCutoff = (t: LbTier, total: number): number => Math.max(1, Math.ceil((total * t.topPct) / 100));
export function lbTierFor(rank: number, total: number): LbTier {
  return LB_TIERS.find((t) => rank <= tierCutoff(t, total)) ?? LB_TIERS[LB_TIERS.length - 1]!;
}

/** The 3 seeds a player may submit each UTC day (one per attempt). Fixed per (account, day) so seeds cannot be shopped for. */
export const lbSeed = (accountId: string, day: number, attempt: number): number => hashSeed(txnSeed(accountId, `boss_lb:${day}`, 0), attempt);
export const lbSeeds = (accountId: string, day: number): number[] => Array.from({ length: LB_ATTEMPT_SEEDS }, (_, i) => lbSeed(accountId, day, i));
export const utcDay = (ms: number): number => Math.floor(ms / DAY_MS);
export const dayLabel = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

export const lbMailId = (day: number, accountId: string): string => `${LB_MAIL_PREFIX}${day}:${accountId}`;
export function lbMail(day: number, accountId: string, rank: number, total: number, sentAt: number): MailMsg {
  const tier = lbTierFor(rank, total);
  return {
    id: lbMailId(day, accountId), title: `Boss Trial ranking: ${tier.label}`,
    body: `You placed #${rank} of ${total} in the Daily Boss Trial on ${dayLabel(day)}. Here is your ${tier.label} reward.`,
    reward: { items: tier.reward }, sentAt, expiresAt: sentAt + LB_MAIL_TTL_MS, source: 'server',
  };
}
/** Leaderboard mail must pay exactly one of the published tier rewards, whatever the server sent. */
export function isLbReward(r: Reward | undefined): boolean {
  if (!r) return false;
  const s = JSON.stringify(r.items);
  return LB_TIERS.some((t) => JSON.stringify(t.reward) === s);
}
