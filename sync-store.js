import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { eventId, newer, validOperation } from './sync.js';

export function historyStore(folder) {
  if (!isAbsolute(folder)) throw new Error('The sync folder must use an absolute path.');
  const history = join(folder, 'history-v1');
  async function ready() {
    if (!(await stat(folder)).isDirectory()) throw new Error('The sync folder is not a directory.');
    await mkdir(history, { recursive: true });
  }
  return {
    async read() {
      await ready();
      const files = (await readdir(history)).filter(name => name.endsWith('.json') && eventId.test(name.slice(0, -5)));
      const winners = new Map();
      for (let index = 0; index < files.length; index += 32) {
        const items = await Promise.all(files.slice(index, index + 32).map(async name => {
          const item = JSON.parse(await readFile(join(history, name), 'utf8'));
          if (!validOperation(item) || item.event + '.json' !== name) throw new Error('Invalid history record.');
          return item;
        }));
        for (const item of items) {
          if (newer(item, winners.get(item.id))) winners.set(item.id, item);
        }
      }
      return [...winners.values()];
    },
    async write(items) {
      if (!Array.isArray(items) || items.length > 100 || !items.every(validOperation)) {
        throw new TypeError('Invalid history changes.');
      }
      await ready();
      for (const item of items) {
        const target = join(history, item.event + '.json');
        try {
          await stat(target);
          continue;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        const temp = join(history, randomUUID() + '.tmp');
        await writeFile(temp, JSON.stringify(item), { flag: 'wx' });
        await rename(temp, target);
      }
    },
  };
}
