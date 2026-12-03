/**
 * Service-layer admin check. Every cheat calls requireAdmin(session) first, so hiding the UI is not the gate.
 * Local-only caveat: the session lives on-device, so this stops accidents and casual use, not a determined
 * user with device access. The real guarantee arrives with the server (server-side role checks).
 */
import type { Session } from '../services/auth';

export class NotAuthorisedError extends Error {
  constructor() { super('Not authorised: admin role required.'); this.name = 'NotAuthorisedError'; }
}

export function isAdmin(session: Session | null | undefined): boolean {
  return !!session && session.role === 'admin';
}

export function requireAdmin(session: Session | null | undefined): asserts session is Session {
  if (!isAdmin(session)) throw new NotAuthorisedError();
}
