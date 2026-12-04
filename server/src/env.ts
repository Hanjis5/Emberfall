export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ALLOWED_ORIGINS: string;
  CONTENT_PREFIX: string;
  /** '1' pays daily leaderboard rank rewards by mail. Anything else: the board still ranks but nothing is paid. */
  LB_REWARDS?: string;
  /** '1' pays Arena rewards (weekly tier mail and daily win gold) by mail. OFF until the owner approves the amounts. */
  ARENA_REWARDS?: string;
  /** '1' lets live-event rewards be claimed (calendar, wheel, merchant, lantern chest, weekend double drops). OFF until the owner approves the numbers. */
  EVENT_REWARDS?: string;
  /** '1' pays Cinders (the event currency) on event claims and opens the Cinder Shop. Separate from EVENT_REWARDS; OFF until the owner approves the amounts. */
  EVENT_SHOP_REWARDS?: string;
  /** '1' lets players pull on the Featured Ultra banner (a gem sink with the premium banner's odds). Needs EVENT_REWARDS too. OFF until the owner approves. */
  FEATURED_BANNER?: string;
  /** '1' pays Boss Rush rewards (milestones as ledgered claims, window placement as mail). Needs EVENT_REWARDS too. OFF until the owner approves the amounts. */
  BOSS_RUSH_REWARDS?: string;
  /** 'local' only for wrangler dev on this machine. Anything else (or unset) is treated as not local. Set to "production" at go-live. */
  ENVIRONMENT?: string;
  /** '1' lets an owner-granted admin account skip economy replay (dev tooling). Default off. The Worker refuses every request if it is on outside a local environment. */
  SKIP_REPLAY_FOR_ADMIN?: string;
  /** Google sign-in: OAuth client id(s) an ID token's `aud` must equal (comma-separated: the Web/server client id the Android app passes as
   * serverClientId). Empty or unset: POST /v1/auth/google answers 503 not_configured. A public value; may be a [vars] entry. */
  GOOGLE_CLIENT_ID?: string;
  /** "mock" (default, also when unset): no real-money purchase is verified or granted online; POST /v1/purchases/verify answers 503 not_configured.
   * "play": verify Google Play purchases with the Play Developer API (needs PLAY_SERVICE_ACCOUNT_JSON). */
  BILLING_MODE?: string;
  /** SECRET (wrangler secret put): the Google Cloud service-account key JSON (client_email, private_key, token_uri) linked to Play Console. */
  PLAY_SERVICE_ACCOUNT_JSON?: string;
  /** Android application id the purchases must belong to. Default com.hemiller.emberfall. */
  PLAY_PACKAGE_NAME?: string;
  /** Tests only: injectable fetch for Google calls (JWKS, OAuth token, Play Developer API). Never set in wrangler.toml. */
  FETCH?: typeof fetch;
  /** Tests only: injectable clock (ms). Never set in wrangler.toml. */
  NOW?: () => number;
  // secrets (wrangler secret put, deploy time only): PLAY_SERVICE_ACCOUNT_JSON. Nothing else is secret.
}
