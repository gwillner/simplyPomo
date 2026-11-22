import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createHistoryHandler } from './api/history.js';
import { initializeSync, mergeHistory, newer, restoreBackup } from './sync.js';

const key = randomBytes(32).toString('hex');
const env = {
  SIMPLYPOMO_ACCESS_KEY: key,
  UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
  UPSTASH_REDIS_REST_TOKEN: 'test-token',
};
const session = { id: 'abc', date: '2026-11-22', minutes: 25, label: 'Study', source: 'manual', start: null };
const record = (value, time) => ({ event: randomUUID(), id: session.id, session: value, time });

async function request(handler, { method = 'GET', access, body } = {}) {
  const headers = {};
  if (access) headers.authorization = 'Bearer ' + access;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const result = {};
  await handler({ method, headers, body }, {
    writeHead(code, responseHeaders) {
      Object.assign(result, { code, headers: responseHeaders });
      return this;
    },
    end(data) { result.body = JSON.parse(data); },
  });
  return result;
}

test('history is inaccessible without the correct key and fails closed without configuration', async () => {
  let called = false;
  const fetchRedis = async () => { called = true; };
  const handler = createHistoryHandler(env, fetchRedis);
  assert.equal((await request(handler)).code, 401);
  assert.equal((await request(handler, { access: 'bad', method: 'POST', body: [record(session, 0)] })).code, 401);
  const missingKey = await request(createHistoryHandler({}, fetchRedis), { access: key });
  assert.equal(missingKey.code, 503);
  assert.equal(missingKey.body.error, 'access_key_unconfigured');
  const missingRedis = await request(createHistoryHandler({ SIMPLYPOMO_ACCESS_KEY: key }, fetchRedis), { access: key });
  assert.equal(missingRedis.code, 503);
  assert.equal(missingRedis.body.error, 'redis_unconfigured');
  assert.equal(called, false);
});

test('the Vercel integration variables work without duplicating credentials', async () => {
  const handler = createHistoryHandler({
    SIMPLYPOMO_ACCESS_KEY: key,
    UPSTASH_REDIS_REST_URL: 'https://incomplete.invalid',
    KV_REST_API_URL: 'https://vercel-redis.invalid',
    KV_REST_API_TOKEN: 'vercel-token',
  }, async (url, options) => {
    assert.equal(url, 'https://vercel-redis.invalid');
    assert.equal(options.headers.Authorization, 'Bearer vercel-token');
    return Response.json({ result: [] });
  });
  const result = await request(handler, { access: key });
  assert.equal(result.code, 200);
  assert.deepEqual(result.body, { enabled: true, records: [] });
});

test('authenticated API exchanges operations and never caches history', async () => {
  const stored = new Map();
  const handler = createHistoryHandler(env, async (url, options) => {
    assert.equal(url, env.UPSTASH_REDIS_REST_URL);
    assert.equal(options.headers.Authorization, 'Bearer ' + env.UPSTASH_REDIS_REST_TOKEN);
    const command = JSON.parse(options.body);
    if (command[0] === 'HVALS') return Response.json({ result: [...stored.values()].map(JSON.stringify) });
    assert.equal(command[0], 'EVAL');
    assert.equal(command[3], 'simplypomo:history:v1');
    const events = command.slice(4).map(value => JSON.parse(value));
    for (const item of events) {
      if (newer(item, stored.get(item.id))) stored.set(item.id, item);
    }
    return Response.json({ result: events.length });
  });
  assert.equal((await request(handler, { access: key, method: 'POST', body: [record({ ...session, minutes: -1 }, 0)] })).code, 400);
  const created = record(session, 10);
  const deleted = record(null, 20);
  assert.equal((await request(handler, { access: key, method: 'POST', body: [created, deleted] })).code, 200);
  const pulled = await request(handler, { access: key });
  assert.equal(pulled.headers['Cache-Control'], 'no-store');
  assert.deepEqual(pulled.body.records, [deleted]);
});

test('backups preserve session identifiers and do not resurrect deleted entries', () => {
  const empty = initializeSync({ sessions: [], settings: { labels: [] } });
  const backup = { format: 'simplyPomo-history-v1', sessions: [session, session] };
  const restored = restoreBackup(empty, backup);
  assert.deepEqual(restored.sessions, [session]);
  assert.equal(restoreBackup(restored, backup), restored);
  assert.equal(restored.sync.pending[0].time, 0);
  const merged = mergeHistory(restored, [record(null, 20)], new Set(restored.sync.pending.map(item => item.event)));
  assert.deepEqual(merged.sessions, []);
  assert.equal(restoreBackup(merged, backup), merged);
});
