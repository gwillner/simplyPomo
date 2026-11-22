import { timingSafeEqual } from 'node:crypto';
import { validOperation } from '../sync.js';

const storageKey = 'simplypomo:history:v1';
const maxBody = 2 * 1024 * 1024;
const mergeScript = `
  for i = 1, #ARGV do
    local candidate = cjson.decode(ARGV[i])
    local raw = redis.call('HGET', KEYS[1], candidate.id)
    local current = raw and cjson.decode(raw)
    if not current or candidate.time > current.time or
      (candidate.time == current.time and candidate.event > current.event) then
      redis.call('HSET', KEYS[1], candidate.id, ARGV[i])
    end
  end
  return #ARGV
`;

function respond(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }).end(JSON.stringify(body));
}

async function readBody(request) {
  if (request.body !== undefined) {
    const body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
    if (Buffer.byteLength(body) > maxBody) throw new RangeError();
    return JSON.parse(body);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBody) throw new RangeError();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createHistoryHandler(env = process.env, fetchRedis = fetch) {
  return async function history(request, response) {
    const secret = env.SIMPLYPOMO_ACCESS_KEY?.trim() ?? '';
    if (!/^[a-f0-9]{64}$/.test(secret)) return respond(response, 503, { error: 'access_key_unconfigured' });

    const authorization = request.headers.authorization ?? '';
    const expected = 'Bearer ' + secret;
    if (typeof authorization !== 'string' || Buffer.byteLength(authorization) !== expected.length ||
      !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))) {
      return respond(response, 401, { error: 'locked' });
    }
    if (!['GET', 'POST'].includes(request.method)) return respond(response, 405, {});

    const credentials = [
      [env.UPSTASH_REDIS_REST_URL?.trim(), env.UPSTASH_REDIS_REST_TOKEN?.trim()],
      [env.KV_REST_API_URL?.trim(), env.KV_REST_API_TOKEN?.trim()],
    ].find(([url, token]) => url?.startsWith('https://') && token);
    if (!credentials) return respond(response, 503, { error: 'redis_unconfigured' });
    const [url, token] = credentials;

    let command;
    if (request.method === 'GET') {
      command = ['HVALS', storageKey];
    } else {
      if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return respond(response, 415, {});
      }
      let records;
      try {
        records = await readBody(request);
      } catch (error) {
        return respond(response, error instanceof RangeError ? 413 : 400, {});
      }
      if (!Array.isArray(records) || !records.length || records.length > 100 || !records.every(validOperation)) {
        return respond(response, 400, {});
      }
      command = ['EVAL', mergeScript, 1, storageKey, ...records.map(item => JSON.stringify(item))];
    }

    try {
      const result = await fetchRedis(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
      });
      if (!result.ok) return respond(response, 503, { error: 'storage_unavailable' });
      const { result: data, error } = await result.json();
      if (error) return respond(response, 503, { error: 'storage_unavailable' });
      if (request.method === 'POST') {
        if (data !== command.length - 4) return respond(response, 503, { error: 'storage_unavailable' });
        return respond(response, 200, { enabled: true });
      }
      if (!Array.isArray(data)) return respond(response, 503, { error: 'storage_unavailable' });
      const records = data.map(value => JSON.parse(value));
      if (!records.every(validOperation)) return respond(response, 503, { error: 'storage_unavailable' });
      return respond(response, 200, { enabled: true, records });
    } catch {
      return respond(response, 503, { error: 'storage_unavailable' });
    }
  };
}

export default createHistoryHandler();
