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
