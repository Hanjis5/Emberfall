/**
 * The ONLY entry point to admin/cheat code. UI must load it as:
 *     if (__ADMIN_BUILD__) { const admin = await import('../admin'); ... }
 * so production bundles (mode=production => __ADMIN_BUILD__ === false) contain none of it. `scripts/verify-release.mjs`
 * builds in production mode and fails if admin strings leak into dist/. Service-layer role checks stay in guard.ts.
 */
export { isAdminAvailable } from '../core/build';
export * from './guard';
export * from './cheats';
export { renderAdminPanel } from './panel';
export type { AdminPanelContext } from './panel';
