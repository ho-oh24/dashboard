// アプリブロック（<script id="app">）のスモークテスト。
// 最小 DOM スタブ + fetch モックで実際に実行し、設定画面 → 一覧表示 → 状態変更 → 起票 → リポジトリ切替を検証する。
import assert from 'node:assert/strict';
import { test, finish, readIndex, extractScript, loadGhClient, makeFetch } from './support/helpers.mjs';
import { makeDocument, makeLocalStorage, textOf, findAll } from './support/dom-stub.mjs';

const data = {
  'octo/demo': {
    issues: [
      {
        number: 1, title: '最初のタスク', body: '本文1', state: 'open', node_id: 'I_1',
        html_url: 'https://github.com/octo/demo/issues/1', comments: 2,
        created_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-12T00:00:00Z',
        labels: [{ name: 'status:ready' }, { name: 'area:core' }, { name: 'prio:high' }],
        milestone: { number: 1, title: 'v1' },
      },
      {
        number: 2, title: '閉じたタスク', body: '', state: 'closed',
        html_url: 'https://github.com/octo/demo/issues/2', comments: 0,
        created_at: '2026-12-09T00:00:00Z', updated_at: '2026-12-10T00:00:00Z', closed_at: '2026-12-10T00:00:00Z',
        labels: [{ name: 'area:win' }],
      },
      {
        number: 3, title: '作業中タスク', body: '本文3', state: 'open',
        html_url: 'https://github.com/octo/demo/issues/3', comments: 0,
        created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-13T00:00:00Z',
        labels: [{ name: 'status:doing' }],
      },
      {
        number: 99, title: 'PRそのもの（一覧からは除外される）', state: 'open',
        html_url: 'https://github.com/octo/demo/pull/99', comments: 0,
        created_at: '2026-12-13T00:00:00Z', updated_at: '2026-12-13T00:00:00Z',
        labels: [], pull_request: { url: 'https://api.github.com/repos/octo/demo/pulls/99' },
      },
    ],
    pulls: [
      {
        number: 30, title: 'Fix #1 something', head: { ref: 'hako/1-x' }, state: 'open', draft: false,
        html_url: 'https://github.com/octo/demo/pull/30', body: 'closes #1',
        created_at: '2026-12-12T00:00:00Z', updated_at: '2026-12-12T01:00:00Z', merged_at: null,
      },
    ],
    milestones: [{ number: 1, title: 'v1', open_issues: 2, closed_issues: 1 }],
    labels: [{ name: 'area:core' }, { name: 'area:win' }, { name: 'status:doing' }, { name: 'prio:high' }, { name: 'bug' }],
  },
  'octo/other': { issues: [], pulls: [], milestones: [], labels: [{ name: 'area:ios' }] },
};

let pendingFetchGate = null;
const { fetch, calls } = makeFetch(async (call) => {
  if (pendingFetchGate) await pendingFetchGate;
  const u = call.url;
  if (u === 'https://api.github.com/graphql') {
    if (/transferIssue/.test(call.body.query)) return { body: { data: { transferIssue: { issue: { number: 7, url: 'https://github.com/octo/other/issues/7' } } } } };
    return { body: { data: { deleteIssue: { clientMutationId: null } } } };
  }
  const repoM = u.match(/\/repos\/([^/]+\/[^/]+)/);
  const repo = repoM ? repoM[1] : null;
  const d = data[repo] || {};
  if (call.method === 'GET' && /\/repos\/[^/]+\/[^/]+$/.test(u)) return { body: { node_id: 'R_' + repo } };
  if (u.endsWith('/issues?state=all&per_page=100&sort=updated&direction=desc')) return { body: d.issues || [] };
  if (u.endsWith('/pulls?state=all&per_page=50&sort=updated&direction=desc')) return { body: d.pulls || [] };
  if (u.endsWith('/milestones?state=open&per_page=100')) return { body: d.milestones || [] };
  if (u.endsWith('/labels?per_page=100')) return { body: d.labels || [] };
  if (u.endsWith('/timeline?per_page=100')) {
    return { body: [{ event: 'labeled', label: { name: 'status:doing' }, created_at: '2026-12-14T00:00:00Z' }] };
  }
  if (call.method === 'PUT' && u.endsWith('/labels')) return { body: {} };
  if (call.method === 'PATCH' && /\/issues\/\d+$/.test(u)) return { body: {} };
  if (call.method === 'POST' && u.endsWith('/comments')) return { status: 201, body: { id: 1 } };
  if (call.method === 'POST' && /\/repos\/[^/]+\/[^/]+\/issues$/.test(u)) {
    return { status: 201, body: { number: 50, title: 'x', html_url: `https://github.com/${repo}/issues/50` } };
  }
  if (call.method === 'GET' && /\/issues\/\d+$/.test(u)) {
    const num = Number(u.match(/\/issues\/(\d+)$/)[1]);
    return { body: (d.issues || []).find((i) => i.number === num) || { number: num, title: 't', state: 'open', labels: [], node_id: 'I_' + num } };
  }
  if (call.method === 'GET' && u.endsWith('/comments?per_page=100')) return { body: [] };
  return { status: 404, body: { message: 'Not Found: ' + u } };
});

const GH = loadGhClient(fetch, 'SMOKE_TOKEN');
const documentMock = makeDocument();
const ls = makeLocalStorage();
const windowMock = { GH, confirm: () => true };

const appCode = extractScript(readIndex(), 'app');
new Function('window', 'document', 'localStorage', 'requestAnimationFrame', appCode)(
  windowMock, documentMock, ls, (fn) => setTimeout(fn, 0)
);

const $ = (id) => documentMock.getElementById(id);
async function until(fn, timeout = 3000) {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > timeout) throw new Error('until: timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

await test('初期表示: 未設定なら設定画面が出てボードは隠れている', () => {
  assert.equal($('settings').hidden, false);
  assert.equal($('board').hidden, true);
  assert.equal($('app-title').textContent, 'issue board');
});

await test('設定を保存すると localStorage に保存され、選択リポジトリの一覧が読み込まれる', async () => {
  $('set-token').value = 'SMOKE_TOKEN';
  $('set-repos').value = 'octo/demo\nocto/other';
  $('btn-save-settings').onclick();
  // loadBoard 完了（issue #1 のカードが描画される）まで待つ
  await until(() => $('list').children.length > 0 && $('list').children[0].id === 'issue-card-1');
  assert.equal(ls.getItem('issueboard:token'), 'SMOKE_TOKEN');
  assert.equal(ls.getItem('issueboard:repos'), 'octo/demo\nocto/other');
  assert.equal(ls.getItem('issueboard:repo'), 'octo/demo');
  assert.equal($('settings').hidden, true);
  assert.equal($('board').hidden, false);
  assert.equal($('app-title').textContent, 'octo/demo');
  assert.ok(documentMock.title.includes('octo/demo'));
  assert.equal($('repo-switch').children.length, 2);
  assert.equal($('area-filters').children.length, 3); // all + area:core + area:win
  assert.equal($('q-areas').children.length, 2);
  assert.equal($('tabs').children.length, 7);
  // PR 一覧は除外され、issues / pulls / milestones / labels の4呼び出しで読み込まれる
  const gets = calls.filter((c) => c.method === 'GET').map((c) => c.url);
  assert.ok(gets.some((u) => u.includes('/repos/octo/demo/issues?state=all')));
  assert.ok(gets.some((u) => u.includes('/repos/octo/demo/pulls?')));
  assert.ok(gets.some((u) => u.includes('/repos/octo/demo/milestones?')));
  assert.ok(gets.some((u) => u.includes('/repos/octo/demo/labels?')));
});

await test('デフォルトタブ(ready)に issue #1 のカードが出る（PRバッジ・prio・マイルストーン・area付き）', () => {
  assert.equal($('list').children.length, 1);
  const card = $('list').children[0];
  assert.equal(card.id, 'issue-card-1');
  const text = textOf(card);
  assert.ok(text.includes('最初のタスク'));
  assert.ok(text.includes('PR #30 Open'));
  assert.ok(text.includes('prio:high'));
  assert.ok(text.includes('v1'));
  assert.ok(text.includes('core'));
});

await test('タブを切り替えると表示が変わる（doing → #3）', () => {
  $('tabs').children[2].onclick(); // doing
  assert.equal($('list').children.length, 1);
  assert.equal($('list').children[0].id, 'issue-card-3');
  assert.equal(ls.getItem('issueboard:tab'), 'doing');
  $('tabs').children[3].onclick(); // ready に戻す
  assert.equal($('list').children[0].id, 'issue-card-1');
});

await test('カードの「移動」セレクトで status 変更が PUT labels（status付け替え）として発行される', async () => {
  const card = $('list').children[0];
  const sel = findAll(card, (n) => n.className === 'status-select')[0];
  assert.ok(sel, 'status-select がある');
  sel.value = 'doing';
  sel.onchange();
  await until(() => calls.some((c) => c.method === 'PUT' && c.url.endsWith('/issues/1/labels')));
  const put = calls.find((c) => c.method === 'PUT' && c.url.endsWith('/issues/1/labels'));
  assert.equal(put.url, 'https://api.github.com/repos/octo/demo/issues/1/labels');
  assert.deepEqual(put.body, { labels: ['area:core', 'prio:high', 'status:doing'] });
});

await test('クイック起票が POST /issues（status:memo のラベル付き）として発行される', async () => {
  $('q-title').value = 'スモーク起票';
  $('q-submit').onclick();
  await until(() => calls.some((c) => c.method === 'POST' && /\/repos\/octo\/demo\/issues$/.test(c.url)));
  const post = calls.find((c) => c.method === 'POST' && /\/repos\/octo\/demo\/issues$/.test(c.url));
  assert.equal(post.body.title, 'スモーク起票');
  assert.deepEqual(post.body.labels, ['status:memo']);
});

await test('詳細を開くとタイトル・本文を書き換えて保存でき、PATCH が発行される', async () => {
  const card = () => $('list').children.find((c) => c.id === 'issue-card-1');
  const detail = findAll(card(), (n) => n.tagName === 'BUTTON' && textOf(n).startsWith('詳細'))[0];
  assert.ok(detail, '詳細ボタンがある');
  detail.onclick();
  await until(() => findAll(card(), (n) => n.className === 'edit-title').length === 1);
  const tIn = findAll(card(), (n) => n.className === 'edit-title')[0];
  const bTa = findAll(card(), (n) => n.className === 'edit-body')[0];
  const editRow = findAll(card(), (n) => (n.className || '').includes('edit-actions'))[0];
  assert.equal(tIn.value, '最初のタスク');
  assert.equal(bTa.value, '本文1');
  assert.equal(editRow.hidden, true, '変更前は保存ボタンを出さない');
  tIn.value = '直したタイトル';
  tIn._listeners.input[0]();
  bTa.value = '直した本文';
  bTa._listeners.input[0]();
  assert.equal(editRow.hidden, false);
  editRow.children[0].onclick();
  await until(() => calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/issues/1')));
  const patch = calls.find((c) => c.method === 'PATCH' && c.url.endsWith('/issues/1'));
  assert.deepEqual(patch.body, { title: '直したタイトル', body: '直した本文' });
});

await test('詳細のラベルチップで status/area/prio 以外のラベルも付け外しできる', async () => {
  await until(() => !$('board').classList.contains('loading'));
  const card = $('list').children.find((c) => c.id === 'issue-card-1');
  const chip = findAll(card, (n) => (n.className || '').includes('label-chip') && textOf(n) === 'bug')[0];
  assert.ok(chip, 'bug ラベルのチップがある');
  const before = calls.length;
  chip.onclick();
  await until(() => calls.slice(before).some((c) => c.method === 'PUT' && c.url.endsWith('/issues/1/labels')));
  const put = calls.slice(before).find((c) => c.method === 'PUT' && c.url.endsWith('/issues/1/labels'));
  assert.deepEqual(put.body, { labels: ['status:ready', 'area:core', 'prio:high', 'bug'] });
});

await test('詳細の「⇄」で設定済みの別リポジトリへ移すと GraphQL transferIssue が発行される', async () => {
  await until(() => !$('board').classList.contains('loading'));
  const card = $('list').children.find((c) => c.id === 'issue-card-1');
  const tsel = findAll(card, (n) => (n.className || '').includes('transfer-select'))[0];
  assert.ok(tsel, '移動先セレクトがある');
  assert.deepEqual(tsel.children.map((o) => o.value), ['', 'octo/other']);
  tsel.value = 'octo/other';
  tsel.onchange();
  await until(() => calls.some((c) => c.url.endsWith('/graphql') && /transferIssue/.test(c.body.query)));
  const gql = calls.find((c) => c.url.endsWith('/graphql') && /transferIssue/.test(c.body.query));
  assert.deepEqual(gql.body.variables, { issue: 'I_1', repo: 'R_octo/other' });
  await until(() => textOf($('toast')).includes('octo/other#7'));
});

await test('更新ボタンをイベント引数付きでクリックしてもエラーにならず再読み込みされる', async () => {
  const before = calls.length;
  await $('btn-reload').onclick({ type: 'click' });
  await until(() => calls.length > before && !$('board').classList.contains('loading'));
  assert.equal($('global-err').hidden, true);
  assert.equal($('global-err').textContent, '');
});

await test('サイドバーでリポジトリを切り替えるとロード中表示（グレーダウン）が出て、完了後に解除される', async () => {
  assert.equal($('sidebar').hidden, false);
  const items = $('repo-switch').children;
  assert.equal(items[0]._attrs['aria-current'], 'true');
  let releaseFetch;
  pendingFetchGate = new Promise((r) => { releaseFetch = r; });
  items[1].onclick();
  assert.equal($('app-title').textContent, 'octo/other');
  assert.equal($('board').classList.contains('loading'), true);
  assert.equal($('board').getAttribute('aria-busy'), 'true');
  assert.equal($('sync-time').textContent, '読込中...');
  pendingFetchGate = null;
  releaseFetch();
  await until(() => !$('board').classList.contains('loading'));
  assert.equal($('board').getAttribute('aria-busy'), 'false');
  assert.ok($('sync-time').textContent.endsWith('更新'));
  assert.equal(ls.getItem('issueboard:repo'), 'octo/other');
  assert.ok(calls.some((c) => c.url.includes('/repos/octo/other/issues?')));
  assert.ok(calls.some((c) => c.url.includes('/repos/octo/other/labels?')));
  assert.equal($('area-filters').children.length, 2); // all + area:ios
  assert.equal($('list').children.length, 1);
  assert.ok(textOf($('list').children[0]).includes('ありません'));
});

await test('PC幅では☰でサイドバーを隠せて、状態が記憶される', () => {
  assert.equal($('btn-sidebar').hidden, false);
  assert.equal($('sidebar').classList.contains('collapsed'), false);
  $('btn-sidebar').onclick();
  assert.equal($('sidebar').classList.contains('collapsed'), true);
  assert.equal(ls.getItem('issueboard:sidebarCollapsed'), '1');
  $('btn-sidebar').onclick();
  assert.equal($('sidebar').classList.contains('collapsed'), false);
  assert.equal(ls.getItem('issueboard:sidebarCollapsed'), '0');
});

await finish('app-smoke');
