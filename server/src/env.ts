export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ALLOWED_ORIGINS: string;
  CONTENT_PREFIX: string;
  /** Tests only: injectable clock (ms). Never set in wrangler.toml. */
  NOW?: () => number;
  // secrets (wrangler secret put, deploy time only): GOOGLE_PLAY_SERVICE_ACCOUNT_JSON, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET
}
