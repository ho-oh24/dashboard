// テスト共通ヘルパー（依存なし。node の組み込みのみ使用）
// index.html 内の <script id="gh-client"> ブロックを取り出し、
// fetch をモックした環境で window.GH として評価する。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const INDEX_PATH = path.resolve(here, '..', '..', 'index.html');

export function readIndex() {
  return fs.readFileSync(INDEX_PATH, 'utf8');
}

export function extractScript(html, id) {
  const re = new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`);
  const m = html.match(re);
  if (!m) throw new Error(`script block id="${id}" が index.html に見つかりません`);
  return m[1];
}

export function loadGhClient(fetchImpl, token = 'TEST_TOKEN') {
  const code = extractScript(readIndex(), 'gh-client');
  const windowMock = {};
  const factory = new Function('window', 'fetch', `${code}\nreturn window.GH;`);
  const GH = factory(windowMock, fetchImpl);
  GH.configure({ token });
  return GH;
}

// fetch のモック。handler(call) が { status, body, headers } を返す。
// 呼び出しは calls に記録される。
export function makeFetch(handler) {
  const calls = [];
  const fetchMock = async (url, opts = {}) => {
    const call = {
      url: String(url),
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body !== undefined ? JSON.parse(opts.body) : undefined,
    };
    calls.push(call);
    const r = (await handler(call)) || {};
    const status = r.status ?? 200;
    const headers = r.headers || {};
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: r.statusText || '',
      headers: {
        get: (k) => {
          const key = String(k).toLowerCase();
          const found = Object.keys(headers).find((h) => h.toLowerCase() === key);
          return found !== undefined ? headers[found] : null;
        },
      },
      json: async () => (r.body !== undefined ? r.body : null),
      text: async () => JSON.stringify(r.body !== undefined ? r.body : null),
    };
  };
  return { fetch: fetchMock, calls };
}

const results = [];
export function test(name, fn) {
  results.push({ name, fn });
}

export async function finish(suiteName) {
  let failed = 0;
  for (const r of results) {
    try {
      await r.fn();
      console.log(`ok - ${r.name}`);
    } catch (e) {
      failed++;
      console.error(`not ok - ${r.name}`);
      console.error(e && e.stack ? e.stack : e);
    }
  }
  console.log(`${suiteName}: ${results.length - failed}/${results.length} passed`);
  results.length = 0; // 複数ファイルを同一プロセスで回す場合に備えてリセット
  if (failed > 0) process.exitCode = 1;
}
