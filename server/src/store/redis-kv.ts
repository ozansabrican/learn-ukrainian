import type { KV, Versioned } from './kv.js';

/**
 * Upstash Redis over its REST API (no extra dependency). Added to the
 * project from Vercel's Marketplace, which sets KV_REST_API_URL and
 * KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / _TOKEN).
 *
 * Each document is two keys: <key> (the JSON) and <key>:v (a counter used
 * as the version). Writes are compare-and-set in one Lua script, so two
 * devices saving at once can't overwrite each other.
 */
const CAS = `
local cur = redis.call('GET', KEYS[2])
if ARGV[2] == '' then
  if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
elseif cur ~= ARGV[2] then
  return 0
end
redis.call('SET', KEYS[1], ARGV[1])
redis.call('INCR', KEYS[2])
return 1`;

export class RedisKV implements KV {
  constructor(
    private url: string,
    private token: string,
    private prefix = '',
    private fetchFn: typeof fetch = fetch,
  ) {}

  private async cmd<T>(args: (string | number)[]): Promise<T> {
    const res = await this.fetchFn(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const body = (await res.json().catch(() => ({}))) as { result?: T; error?: string };
    if (!res.ok || body.error) throw new Error(`Redis ${args[0]}: ${body.error ?? `HTTP ${res.status}`}`);
    return body.result as T;
  }

  async read(key: string): Promise<Versioned | null> {
    const k = this.prefix + key;
    const [data, version] = await this.cmd<[string | null, string | null]>(['MGET', k, `${k}:v`]);
    if (data === null) return null;
    return { data, version: version ?? '0' };
  }

  async write(key: string, data: string, expected: string | null): Promise<boolean> {
    const k = this.prefix + key;
    const ok = await this.cmd<number>(['EVAL', CAS, 2, k, `${k}:v`, data, expected ?? '']);
    return ok === 1;
  }
}
