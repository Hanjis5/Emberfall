import type { Env } from './env';

export const DAY_MS = 86_400_000;
export const now = (env: Env): number => env.NOW?.() ?? Date.now();

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify({ ...(body as object), serverTime: Date.now() }), { status, headers: { 'Content-Type': 'application/json', ...headers } });
export const err = (code: string, status: number, extra: Record<string, unknown> = {}): Response => json({ error: code, ...extra }, status);

/** Parses a JSON object body (max `limit` bytes). Returns null on anything else. */
export async function readJson(req: Request, limit = 2_000_000): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > limit) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
}
export const clientIp = (req: Request): string => req.headers.get('CF-Connecting-IP') ?? req.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ?? 'local';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/** The admin replay skip is a local dev tool. If it is switched on anywhere else the Worker refuses to serve anything. */
export function configProblem(req: Request, env: Env): string | null {
  if (env.SKIP_REPLAY_FOR_ADMIN !== '1') return null;
  const local = env.ENVIRONMENT === 'local' && LOCAL_HOSTS.has(new URL(req.url).hostname);
  return local ? null : 'SKIP_REPLAY_FOR_ADMIN is on but this is not a local environment';
}
/** True when an admin-role account may skip replay: the flag is on (and, by configProblem, we are local). */
export const adminSkipsReplay = (env: Env, role: string): boolean => role === 'admin' && env.SKIP_REPLAY_FOR_ADMIN === '1';
