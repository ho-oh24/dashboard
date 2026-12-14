// `node test/*.mjs` のエントリポイント。
// node は glob 先頭のファイルだけを実行するため、このファイル（先頭に来る名前）が
// test/ 配下の *.test.mjs をすべて import して回す。各ファイルは単独実行も可能。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(here).filter((f) => f.endsWith('.test.mjs')).sort();
for (const f of files) {
  console.log(`--- ${f} ---`);
  await import(pathToFileURL(path.join(here, f)).href);
}
