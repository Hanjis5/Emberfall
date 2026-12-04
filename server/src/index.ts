/**
 * Emberfall API Worker (api.hemiller.com). LOCAL CODE: not deployed. Each route below carries its contract.
 * Secrets (deploy time only): PLAY_SERVICE_ACCOUNT_JSON. Must not import app code at build time of this skeleton; the planned shared-engine reuse
 * is described under POST /v1/economy/claim.
 *
 * Conventions
 *  - JSON in/out. `Authorization: Bearer <session token>` on everything except /auth/* and /content/manifest.
 *  - Every JSON response includes `serverTime` (ms epoch) and the `Date` header; the client's OffsetClock syncs to it.
 *  - Errors: { error: '<code>' } with a 4xx/5xx status.
 *  - Roles (admin/support) are read from D1 `admin_roles` per request - the real admin gate.
 */
import type { Env } from './env';
import { getProfile, googleSignIn, login, logout, register, setDisplayName, setTimeZone } from './auth';
import { deleteSave, getSave, listBackups, putSave, restoreBackup } from './save';
import { claim } from './economy';
import { getManifest } from './content';
import { verifyPurchase } from './purchases';
import { getEvents } from './events';
import { finishBossRush, getBossRush, startBossRush } from './bossRush';
import { finishAttack, getBoard, getMe, getOpponents, putDefense, refreshOpponents, startAttack } from './arena';
import { getBoss, getMail, startBoss, submitBoss } from './leaderboard';
import { configProblem, json } from './util';
export type { Env } from './env';

type Handler = (req: Request, env: Env, params: Record<string, string>) => Promise<Response>;
interface Route { method: string; pattern: string; handler: Handler; contract: string }


export const routes: Route[] = [
  { method: 'POST', pattern: '/v1/auth/register', contract: 'body {email,password,displayName?,guestSave?} -> 201 {token,expiresAt,accountId,role,displayName,upgraded} | 409 email_taken|display_name_taken|account_exists. guestSave (the guest\'s local save) becomes the first cloud save under the same accountId.',
    handler: (req, env) => register(req, env) },
  { method: 'POST', pattern: '/v1/auth/login', contract: 'body {email,password} -> 200 {token,expiresAt,accountId,role,displayName} | 401 bad_credentials | 429 locked (5 failures / 15 min per email and per IP)',
    handler: (req, env) => login(req, env) },
  { method: 'POST', pattern: '/v1/auth/logout', contract: '-> 204 (deletes the session)', handler: (req, env) => logout(req, env) },
  { method: 'GET', pattern: '/v1/profile', contract: '-> {accountId,email,displayName,role}', handler: (req, env) => getProfile(req, env) },
  { method: 'PUT', pattern: '/v1/profile/name', contract: 'body {displayName} 3-16 letters/digits, filtered -> {displayName} | 400 | 409 display_name_taken', handler: (req, env) => setDisplayName(req, env) },
  { method: 'PUT', pattern: '/v1/profile/tz', contract: 'body {tzOffsetMin} -> {tzOffsetMin,tzChangeAllowedAt} | 429 tz_change_too_soon. Free-energy windows use the stored zone; it can change once every 7 days (registration counts), each change is logged.', handler: (req, env) => setTimeZone(req, env) },
  { method: 'POST', pattern: '/v1/auth/google', contract: 'body {idToken, guestSave?, genesis?, tzOffsetMin?, displayName?} (+ optional Bearer = link to the signed-in account) -> 200 {token,expiresAt,accountId,role,displayName,tzOffsetMin,created:false,linked} | 201 (new account, same reply as register, created:true) | 401 invalid_token{reason}|email_not_verified | 409 link_required|google_linked_elsewhere|google_already_linked | 503 not_configured (GOOGLE_CLIENT_ID empty). The ID token is verified against Google\'s JWKS (RS256), iss, aud, exp/iat.',
    handler: (req, env) => googleSignIn(req, env) },
  { method: 'GET', pattern: '/v1/save', contract: '-> 200 {save, revision} | 404', handler: (req, env) => getSave(req, env) },
  { method: 'PUT', pattern: '/v1/save', contract: 'If-Match: <revision>|* body {save} -> 200 {revision} | 409 {save,revision,conflict} (the save with more progress is kept; the other is backed up)', handler: (req, env) => putSave(req, env) },
  { method: 'GET', pattern: '/v1/save/backups', contract: '-> 200 {backups:[{slot,savedAt,reason}]} (last 3, slot 0 newest)', handler: (req, env) => listBackups(req, env) },
  { method: 'POST', pattern: '/v1/save/backups/:slot/restore', contract: '-> 200 {save,revision}; the current save is backed up first', handler: (req, env, p) => restoreBackup(req, env, p) },
  { method: 'DELETE', pattern: '/v1/save', contract: '-> 204', handler: (req, env) => deleteSave(req, env) },
  { method: 'POST', pattern: '/v1/boss/start', contract: 'body {squad:[heroUid]} -> {seed,day,bossId,expiresAt,attemptsLeft} | 409 no_attempts_left | 409 no_cloud_save | 400 invalid_squad. Issues a random single-use seed and stores the squad and the current save with it (battle_seeds); valid 30 minutes, max 3 per UTC day.', handler: (req, env) => startBoss(req, env) },
  { method: 'POST', pattern: '/v1/leaderboard/boss', contract: 'body {seed} -> {day,bossId,damage,best,improved,rank,total} | 400 invalid_seed | 409 seed_used | 410 seed_expired. seed must be one the server issued to this player and not used. The server replays the squad and save stored with that seed (any squad in the body is ignored); no damage is accepted from the client. Scored on the day the seed was issued.', handler: (req, env) => submitBoss(req, env) },
  { method: 'GET', pattern: '/v1/leaderboard/boss', contract: '?day= (optional, last 7 days) -> {day,bossId,resetsAt,total,rewards,top:[{rank,name,damage,you}] (100),me:{rank,damage,name}|null}', handler: (req, env) => getBoss(req, env) },
  { method: 'GET', pattern: '/v1/mail', contract: '-> {messages:MailMsg[]} (leaderboard rank rewards; claimed on the client through the economy module)', handler: (req, env) => getMail(req, env) },
  { method: 'GET', pattern: '/v1/arena/me', contract: '-> {unlocked, rating, tier, attacksLeft, defense, log, ...} | {unlocked:false}. Arena unlocks when the server\'s record shows stage 3-5 cleared.', handler: (req, env) => getMe(req, env) },
  { method: 'PUT', pattern: '/v1/arena/defense', contract: 'body {squad:[heroUid]} -> {defense}. Heroes and gear are frozen from the server\'s own state when this is called.', handler: (req, env) => putDefense(req, env) },
  { method: 'GET', pattern: '/v1/arena/opponents', contract: '-> {opponents:[{id,name,rating,tier,bot,power,heroes}] (3, near your rating, bots marked), refreshAvailable}', handler: (req, env) => getOpponents(req, env) },
  { method: 'POST', pattern: '/v1/arena/refresh', contract: '-> same as opponents | 409 refresh_used. One free refresh a UTC day.', handler: (req, env) => refreshOpponents(req, env) },
  { method: 'POST', pattern: '/v1/arena/start', contract: 'body {opponent, squad:[heroUid]} -> {seed, expiresAt, attacksLeft, attacker, defender, opponent}. Locks both snapshots, the ratings and a single-use seed (30 min). 5 a day, 2 per opponent, opponent must be on today\'s list.', handler: (req, env) => startAttack(req, env) },
  { method: 'POST', pattern: '/v1/arena/finish', contract: 'body {seed} -> {result,turns,ratingBefore,rating,delta,tier}. The server replays the locked fight; an unfinished attack is a loss when the seed expires.', handler: (req, env) => finishAttack(req, env) },
  { method: 'GET', pattern: '/v1/arena/leaderboard', contract: '-> {week,weekEndsAt,total,top (100),me}. Weekly board by rating.', handler: (req, env) => getBoard(req, env) },
  { method: 'GET', pattern: '/v1/events', contract: '-> {events:[{id,type,start,end,config,live}] active now in SERVER time, upcoming:[...], rewardsLive}. Event claims are economy txns carrying one of these instances.', handler: (req, env) => getEvents(req, env) },
  { method: 'GET', pattern: '/v1/bossrush', contract: '-> {event|null, next, rewardsLive, unlocked, attemptsLeft, attemptsPerDay, resetsAt, startsCloseAt, stages, milestones:[{stages,reward,cinders,reached,claimed}], best:{stages,score,turns,rank}|null, total, top (100), tiers}. Boss Rush window by SERVER time.', handler: (req, env) => getBossRush(req, env) },
  { method: 'POST', pattern: '/v1/bossrush/start', contract: 'body {squad:[heroUid]} -> {seed,event,expiresAt,attemptsLeft,squad} | 409 event_closed|event_closing|no_attempts_left | 403 boss_rush_locked | 400 invalid_squad. Spends one of today\'s attempts (3 per UTC day, never bought); locks the squad from the server\'s own state and a single-use seed (30 min).', handler: (req, env) => startBossRush(req, env) },
  { method: 'POST', pattern: '/v1/bossrush/finish', contract: 'body {seed} -> {event,result:{stagesCleared,turns,turnsToClear,score,stages},improved,best,total} | 400 invalid_seed | 409 seed_used | 410 seed_expired. The server replays the locked run; nothing else in the body is read.', handler: (req, env) => finishBossRush(req, env) },
  { method: 'POST', pattern: '/v1/economy/claim', contract: 'body {txns: EconomyTxn[], squad?} -> 200 {accepted:nonce[], skipped, rejected:{nonce,kind,reason}|null, nonce, save}. Replays each txn from the server\'s own state (nonce, seed from the cloud account id, clock, result and deltas); stage clears and boss settles also replay the battle; purchases, promo codes and admin edits are rejected (unsupported_online).', handler: (req, env) => claim(req, env) },
  { method: 'POST', pattern: '/v1/purchases/verify', contract: 'body {sku, purchaseToken, packageName?} -> 200 VerifiedReceipt {sku,receiptId (Play orderId),provider:"google_play",verifiedBy:"server",at} + {acknowledged,test,nonce,txn,save} | 402 purchase_pending|purchase_cancelled|purchase_not_found | 409 order_replayed|receipt_in_use|already_granted{receipt,save}|already_consumed|already_acknowledged|account_mismatch|grant_refused | 400 unknown_sku|wrong_package | 503 not_configured (BILLING_MODE not "play" or PLAY_SERVICE_ACCOUNT_JSON missing). Google Play Developer API purchases.products.get, orderId unique in purchases, granted as a server-originated purchase txn in the ledger, then consumed/acknowledged.',
    handler: (req, env) => verifyPurchase(req, env) },
  { method: 'GET', pattern: '/v1/content/manifest', contract: '?appVersion=&contentVersion=&sha256= (all optional, no auth) -> 200 {version,url,sha256,minAppVersion,parts:{heroes|enemies|chapters|quests|bonds:{count,sha256}}[,match,action:ok|download|update_app]} | 426 update_required (appVersion below minAppVersion). Describes the pack the server replays with (the bundled one); url is relative to https://files.hemiller.com/.',
    handler: (req, env) => getManifest(req, env) },
];

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/'), b = path.split('/');
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.startsWith(':')) params[a[i]!.slice(1)] = decodeURIComponent(b[i]!);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

function cors(req: Request, env: Env, res: Response): Response {
  const origin = req.headers.get('Origin') ?? '';
  const h = new Headers(res.headers);
  if (env.ALLOWED_ORIGINS.split(',').includes(origin)) {
    h.set('Access-Control-Allow-Origin', origin); h.set('Vary', 'Origin');
    h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-Match');
    h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    h.set('Access-Control-Expose-Headers', 'Date, ETag');
  }
  return new Response(res.body, { status: res.status, headers: h });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const bad = configProblem(req, env);
    if (bad) { console.error(`refusing to serve: ${bad}`); return new Response(JSON.stringify({ error: 'misconfigured' }), { status: 500, headers: { 'Content-Type': 'application/json' } }); }
    if (req.method === 'OPTIONS') return cors(req, env, new Response(null, { status: 204 }));
    const path = new URL(req.url).pathname;
    let pathMatched = false;
    for (const r of routes) {
      const params = match(r.pattern, path);
      if (!params) continue;
      pathMatched = true;
      if (r.method === req.method) return cors(req, env, await r.handler(req, env, params));
    }
    return cors(req, env, json({ error: pathMatched ? 'method_not_allowed' : 'not_found' }, pathMatched ? 405 : 404));
  },
};
