// index.html の静的チェック:単一ファイル・サーバー呼び出し排除・リポジトリ名の非埋め込みなど。
import assert from 'node:assert/strict';
import { test, finish, readIndex, extractScript } from './support/helpers.mjs';

const html = readIndex();

await test('gh-client / app の script ブロックが存在し、両方パースできる', () => {
  for (const id of ['gh-client', 'app']) {
    const code = extractScript(html, id);
    assert.ok(code.length > 100, `${id} が空でないこと`);
    assert.doesNotThrow(() => new Function(code), `${id} の構文エラー`);
  }
});

await test('サーバーへの /api/ 呼び出しが1つも残っていない', () => {
  assert.ok(!html.includes('/api/'), '"/api/" を含むべきではない');
  const app = extractScript(html, 'app');
  assert.ok(!/fetch\(\s*['"`]\/api/.test(app));
});

await test('外部ライブラリを読み込んでいない（script src / link / 外部URLの静的参照なし）', () => {
  assert.ok(!/<script[^>]*\ssrc\s*=/i.test(html), 'script src がある');
  assert.ok(!/<link[^>]*>/i.test(html), 'link タグがある');
  assert.ok(!/(?:src|href)\s*=\s*"https?:/i.test(html), '外部URLの静的参照がある');
});

await test('api.github.com へ直接呼ぶ構成になっている（REST と GraphQL）', () => {
  assert.ok(html.includes('https://api.github.com'));
  assert.ok(html.includes('https://api.github.com/graphql'));
  assert.match(extractScript(html, 'gh-client'), /deleteIssue/);
});

await test('リポジトリ名をページに埋め込んでいない（空の状態から設定で入れる）', () => {
  assert.ok(!html.includes('ho-oh24'));
  assert.ok(!html.includes('tobira'));
});

await test('見出しは固定文言ではなく選択中リポジトリを出す構成になっている', () => {
  assert.ok(!/<h1[^>]*>\s*hako\s*<\/h1>/.test(html));
  const app = extractScript(html, 'app');
  assert.match(app, /app-title.*state\.repo/s);
  assert.match(app, /repo-switch/);
});

await test('viewport メタでスマホ表示に対応している', () => {
  assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1/);
});

await test('localStorage の読み書きが try/catch で包まれている', () => {
  const app = extractScript(html, 'app');
  assert.match(app, /get\(key, fallback\) \{\s*try \{\s*const v = localStorage\.getItem\(key\);/);
  assert.match(app, /try \{ localStorage\.setItem\(key, value\); \} catch \{\}/);
});

await test('タブ構成は hako と同じ（review/merged/doing/ready/memo/hold/closed の順）', () => {
  const app = extractScript(html, 'app');
  const m = app.match(/const TABS = \[([\s\S]*?)\];/);
  assert.ok(m);
  const keys = [...m[1].matchAll(/\["(\w+)"/g)].map((x) => x[1]);
  assert.deepEqual(keys, ['review', 'merged', 'doing', 'ready', 'memo', 'hold', 'closed']);
});

await test('T3スレッド関連・配布バー・自己更新の UI が残っていない', () => {
  for (const word of ['deliver-bar', 'btn-deliver', 'auto-deliver', 'startThread', 'thread-row', 'selfUpdate', 't3-jump']) {
    assert.ok(!html.includes(word), `${word} が残っている`);
  }
});

await test('app スクリプトが参照する要素 id がすべて HTML に存在する', () => {
  const app = extractScript(html, 'app');
  const used = new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]));
  const defined = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  for (const id of used) {
    assert.ok(defined.has(id), `要素 id="${id}" が HTML に無い`);
  }
});

await test('360px で横スクロールが出ない構成（336px超の固定幅なし・折り返しあり）', () => {
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const fixedWide = [...css.matchAll(/(?:^|[^-\w])width:\s*(\d+)px/gm)].map((m) => Number(m[1])).filter((n) => n > 336);
  assert.deepEqual(fixedWide, []);
  assert.match(css, /main\s*\{[^}]*max-width:\s*780px/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.match(css, /flex-wrap:\s*wrap/);
});

await finish('html');
