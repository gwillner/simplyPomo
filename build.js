import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';

const dist = new URL('./dist/', import.meta.url);
await mkdir(dist, { recursive: true });
const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
await writeFile(new URL('index.html', dist), html.replace('data-hosted="false"', 'data-hosted="true"'));
for (const name of ['app.js', 'model.js', 'style.css', 'sync.js']) {
  await copyFile(new URL(name, import.meta.url), new URL(name, dist));
}
