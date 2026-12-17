// Prisma 7 生成的 client 使用 .js 後綴的相對匯入，Next 16 Turbopack 不做 .js→.ts 重映射。
// 本腳本在 generate 後把 src/generated/prisma 內「相對匯入」的 .js 後綴移除。
// 搭配：tsc（moduleResolution bundler）與 tsx 皆支援無後綴相對匯入。

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const ROOT = resolve(process.cwd(), 'src/generated/prisma');

const RELATIVE_JS_IMPORT = /(from\s*['"])(\.[^'"]+)\.js(['"])/g;

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full);
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      const source = await readFile(full, 'utf8');
      const fixed = source.replace(RELATIVE_JS_IMPORT, '$1$2$3');
      if (fixed !== source) {
        await writeFile(full, fixed, 'utf8');
        console.log(`fixed: ${full.replace(ROOT + '/', '')}`);
      }
    }
  }
}

await walk(ROOT);
console.log('prisma client imports fixed.');
