// Build-time flags. `__ADMIN_BUILD__` is a vite `define` (false in production), so code behind it is dead-code eliminated.
export const isAdminAvailable = (): boolean => typeof __ADMIN_BUILD__ !== 'undefined' && __ADMIN_BUILD__;
