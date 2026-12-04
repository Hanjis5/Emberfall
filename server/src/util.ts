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
