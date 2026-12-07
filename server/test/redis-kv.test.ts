import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RedisKV } from '../src/store/redis-kv.js';
import { ProgressStore } from '../src/store/progress-store.js';

/** A tiny stand-in for the Upstash REST API: MGET and the compare-and-set script. */
function fakeUpstash() {
  const db = new Map<string, string>();
  const calls: string[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer tok');
    const args = JSON.parse(String(init.body)) as string[];
    const cmd = args[0] ?? '';
    calls.push(cmd);
    let result: unknown;
    if (cmd === 'MGET') result = args.slice(1).map((k) => db.get(k) ?? null);
    else if (cmd === 'EVAL') {
      const [k = '', kv = '', data = '', expected = ''] = args.slice(3);
      const cur = db.get(kv) ?? null;
      if (expected === '' ? db.has(k) : cur !== expected) result = 0;
      else { db.set(k, data); db.set(kv, String(Number(cur ?? 0) + 1)); result = 1; }
    } else return new Response(JSON.stringify({ error: 'unknown command' }), { status: 400 });
    return new Response(JSON.stringify({ result }), { status: 200 });
  }) as typeof fetch;
  return { db, calls, fetchFn };
}

test('redis kv: create, compare-and-set, conflicts', async () => {
  const { db, fetchFn } = fakeUpstash();
  const kv = new RedisKV('https://x.upstash.io', 'tok', 'p/', fetchFn);
  assert.equal(await kv.read('a'), null);
  assert.equal(await kv.write('a', '1', null), true);
  assert.equal(await kv.write('a', 'x', null), false, 'create fails when it exists');
  const v1 = await kv.read('a');
  assert.deepEqual(v1, { data: '1', version: '1' });
  assert.equal(await kv.write('a', '2', v1!.version), true);
  assert.equal(await kv.write('a', '3', v1!.version), false, 'stale version is refused');
  assert.equal((await kv.read('a'))!.data, '2');
  assert.ok(db.has('p/a') && db.has('p/a:v'), 'keys are prefixed');
});

test('redis kv: progress merges through it, errors surface', async () => {
  const { fetchFn, calls } = fakeUpstash();
  const store = new ProgressStore(new RedisKV('https://x.upstash.io', 'tok', '', fetchFn));
  await store.merge('ozan', { letters: { а: 4 } });
  await store.merge('ozan', { letters: { б: 2 } });
  assert.deepEqual((await store.get('ozan'))!.progress.letters, { а: 4, б: 2 });
  assert.ok(calls.every((c) => c === 'MGET' || c === 'EVAL'));
  const broken = new RedisKV('https://x.upstash.io', 'tok', '', (async () =>
    new Response(JSON.stringify({ error: 'WRONGPASS' }), { status: 401 })) as unknown as typeof fetch);
  await assert.rejects(broken.read('a'), /WRONGPASS/);
});

test('import from the old store: max per item, lists and words only when missing', async () => {
  const { MemoryKV } = await import('../src/store/kv.js');
  const { ListStore } = await import('../src/store/list-store.js');
  const { importAll } = await import('../src/import.js');
  const old = new MemoryKV(), cur = new MemoryKV();
  const oldStore = new ProgressStore(old), oldLists = new ListStore(old);
  await oldStore.merge('ozan', { letters: { а: 10, б: 6 }, vocab: { писати: 1 } });
  await oldLists.put('ozan', { tr_verbs: { hidden: ['olmak'], added: [] } });
  await old.write('words/custom.json', '{"v":1,"updatedAt":"x","decks":{}}', null);
  const store = new ProgressStore(cur), lists = new ListStore(cur);
  await store.merge('ozan', { vocab: { писати: 2 }, conj: { перевіряти: 2 } });   // saved after the move
  const res = await importAll(old, { kv: cur, store, lists });
  assert.deepEqual(res, { profiles: ['ozan'], lists: ['ozan'], words: 'copied' });
  assert.deepEqual((await store.get('ozan'))!.progress, { letters: { а: 10, б: 6 }, vocab: { писати: 2 }, conj: { перевіряти: 2 } });
  assert.deepEqual((await lists.get('ozan')).lists, { tr_verbs: { hidden: ['olmak'], added: [] } });
  // again: nothing changes, words kept
  const again = await importAll(old, { kv: cur, store, lists });
  assert.equal(again.words, 'kept');
  assert.deepEqual(again.lists, []);
  assert.equal((await store.get('ozan'))!.progress.letters!['а'], 10);
});

test('POST /api/admin/import: needs the password, reports, 502 when the old store fails', async () => {
  const { MemoryKV } = await import('../src/store/kv.js');
  const { ListStore } = await import('../src/store/list-store.js');
  const { buildApp } = await import('../src/create-app.js');
  const { CustomWordsStore } = await import('../src/words.js');
  const { readDecksFromHtml } = await import('../src/source.js');
  const { resolve } = await import('node:path');
  const { withKeys } = await import('../src/keyed.js');
  const decks = withKeys(readDecksFromHtml(resolve('..', 'index.html')));
  const old = new MemoryKV(), kv = new MemoryKV();
  await new ProgressStore(old).merge('ozan', { letters: { а: 10 } });
  const mk = (source: InstanceType<typeof MemoryKV> | { read(): Promise<never>; write(): Promise<never>; list(): Promise<never> }) =>
    buildApp({
      kv, importSource: source as never, store: new ProgressStore(kv), lists: new ListStore(kv),
      words: new CustomWordsStore(kv, decks), decks, adminPassword: 'pw',
      adminHtml: '<!DOCTYPE html>', indexHtml: '<!DOCTYPE html>',
    });
  const app = await mk(old);
  assert.equal((await app.inject({ method: 'POST', url: '/api/admin/import' })).statusCode, 401);
  const ok = await app.inject({ method: 'POST', url: '/api/admin/import', headers: { authorization: 'Bearer pw' } });
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(ok.json().profiles, ['ozan']);
  await app.close();
  const blocked = { read: async () => { throw new Error('403 Forbidden'); }, write: async () => { throw new Error('x'); },
                    list: async () => { throw new Error('Vercel Blob: 403 Your store is blocked'); } };
  const app2 = await mk(blocked as never);
  const res = await app2.inject({ method: 'POST', url: '/api/admin/import', headers: { authorization: 'Bearer pw' } });
  assert.equal(res.statusCode, 502);
  assert.match(res.json().error, /blocked/);
  await app2.close();
});
