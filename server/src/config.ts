import { resolve } from 'node:path';

try {
  process.loadEnvFile('.env');
} catch {
  // no .env file — fall back to defaults
}

const env = process.env;
const onVercel = Boolean(env.VERCEL);
const redisUrl = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || '';
const redisToken = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || '';

export const config = {
  port: Number(env.PORT ?? 3000),
  /** On Vercel leave it to the platform (as in Vercel's examples). */
  host: onVercel ? undefined : (env.HOST ?? '127.0.0.1'),
  /**
   * 'redis' = Upstash Redis (used whenever its REST URL + token are set),
   * 'blob' = Vercel Blob, 'file' = JSON files in DATA_DIR (local dev)
   */
  storage: (env.STORAGE ?? (redisUrl && redisToken ? 'redis' : onVercel ? 'blob' : 'file')) as 'redis' | 'blob' | 'file',
  redisUrl,
  redisToken,
  dataDir: resolve(env.DATA_DIR ?? 'data'),
  /** Prefix for blob pathnames / Redis keys, e.g. "dev/" to keep test data apart */
  blobPrefix: env.BLOB_PREFIX ?? '',
  /** Local dev only: serve index.html live from here. On Vercel the bundled copy is used. */
  webRoot: onVercel ? undefined : resolve(env.WEB_ROOT ?? '..'),
  corsOrigin: parseCors(env.CORS_ORIGIN ?? '*'),
  /** Password for /admin (adding words). Unset = admin disabled. */
  adminPassword: env.ADMIN_PASSWORD || undefined,
  /** Local dev only: serve the admin page live from this file. */
  adminFile: onVercel ? undefined : resolve('admin/admin.html'),
  logLevel: env.LOG_LEVEL ?? 'info',
};

function parseCors(value: string): true | string[] {
  if (value.trim() === '*') return true;
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}
