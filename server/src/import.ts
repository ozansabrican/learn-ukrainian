import type { KV } from './store/kv.js';
import type { ListStore, Lists } from './store/list-store.js';
import type { Progress, ProgressStore } from './store/progress-store.js';

export interface ImportResult {
  profiles: string[];
  lists: string[];
  words: 'copied' | 'kept' | 'none';
}

/**
 * Copy everything from an old store (Vercel Blob) into the current one.
 * Safe to run more than once: progress keeps the higher points per item,
 * lists and added words are only copied where the new store has none.
 */
export async function importAll(
  source: KV,
  target: { kv: KV; store: ProgressStore; lists: ListStore },
): Promise<ImportResult> {
  if (!source.list) throw new Error('The old store cannot be listed');
  const result: ImportResult = { profiles: [], lists: [], words: 'none' };

  for (const key of await source.list('profiles/')) {
    const m = /^profiles\/([^/]+)\.json$/.exec(key);
    const cur = m && (await source.read(key));
    if (!m?.[1] || !cur) continue;
    const doc = JSON.parse(cur.data) as { progress?: Progress };
    await target.store.mergeMax(m[1], doc.progress ?? {});
    result.profiles.push(m[1]);
  }

  for (const key of await source.list('lists/')) {
    const m = /^lists\/([^/]+)\.json$/.exec(key);
    const cur = m && (await source.read(key));
    if (!m?.[1] || !cur) continue;
    const existing = await target.lists.get(m[1]);
    if (existing.updatedAt) continue;   // already saved in the new store: the newer one wins
    const doc = JSON.parse(cur.data) as { lists?: Lists };
    await target.lists.put(m[1], doc.lists ?? {});
    result.lists.push(m[1]);
  }

  const words = await source.read('words/custom.json');
  if (words) {
    const copied = await target.kv.write('words/custom.json', words.data, null);
    result.words = copied ? 'copied' : 'kept';
  }
  return result;
}
