// Minimal Cloudflare binding types so the skeleton type-checks without @cloudflare/workers-types.
// Replace with `@cloudflare/workers-types` when the Worker is installed for real.
interface D1PreparedStatement { bind(...v: unknown[]): D1PreparedStatement; first<T = unknown>(): Promise<T | null>; all<T = unknown>(): Promise<{ results: T[] }>; run(): Promise<unknown> }
interface D1Database { prepare(sql: string): D1PreparedStatement; batch(s: D1PreparedStatement[]): Promise<unknown[]> }
interface R2ObjectBody { body: ReadableStream; httpEtag: string }
interface R2Bucket { get(key: string): Promise<R2ObjectBody | null> }
