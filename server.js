import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { historyStore } from './sync-store.js';

const port = Number(process.env.SIMPLYPOMO_PORT || 4173);
const config = await readFile(new URL('.simplypomo-sync', import.meta.url), 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return '';
});
const folder = (process.env.SIMPLYPOMO_SYNC_FOLDER || config).trim();
const store = folder ? historyStore(folder) : null;
const localHosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);

const files = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/model.js': ['model.js', 'text/javascript'],
  '/sync.js': ['sync.js', 'text/javascript'],
};

function json(response, code, body) {
  response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' }).end(JSON.stringify(body));
}

async function syncRequest(request, response) {
  if (!localHosts.has(request.headers.host)) return json(response, 403, {});
  if (!store) return json(response, 200, { enabled: false });
  try {
    if (request.method === 'GET') return json(response, 200, { enabled: true, records: await store.read() });
    if (request.method !== 'POST') return json(response, 405, {});
    if (request.headers.origin !== 'http://' + request.headers.host ||
      request.headers['content-type'] !== 'application/json') return json(response, 403, {});
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) {
        json(response, 413, {});
        return;
      }
      chunks.push(chunk);
    }
    await store.write(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    return json(response, 200, { enabled: true });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return json(response, 400, {});
    console.error('History folder unavailable:', error.code || error.message);
    return json(response, 503, {});
  }
}

createServer(async (request, response) => {
  if (request.url === '/api/history') return syncRequest(request, response);
  const file = Object.hasOwn(files, request.url) && files[request.url];
  if (!file) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(file[0], import.meta.url));
    response.writeHead(200, { 'Content-Type': file[1] + '; charset=utf-8', 'Cache-Control': 'no-cache' }).end(body);
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => {
  console.log('simplyPomo: http://127.0.0.1:' + port);
  if (store) console.log('History sync folder: ' + folder);
});

