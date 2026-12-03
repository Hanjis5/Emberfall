// Bump CONTENT_VERSION whenever anything in src/data/* changes in a way players should download.
export const CONTENT_VERSION = 1;
/** Oldest app build (integer "content API level") able to read this pack. Raise only on structural changes to ContentPack. */
export const MIN_APP_VERSION = 1;
/** Content API level this app build understands (compared against pack.minAppVersion). */
export const APP_VERSION = 1;
