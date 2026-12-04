export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ALLOWED_ORIGINS: string;
  CONTENT_PREFIX: string;
  /** '1' pays daily leaderboard rank rewards by mail. Anything else: the board still ranks but nothing is paid. */
  LB_REWARDS?: string;
  /** Tests only: injectable clock (ms). Never set in wrangler.toml. */
  NOW?: () => number;
  // secrets (wrangler secret put, deploy time only): GOOGLE_PLAY_SERVICE_ACCOUNT_JSON, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET
}
