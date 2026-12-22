// GitHub API クライアント（index.html の gh-client ブロック）の呼び出し内容テスト。
// fetch をモックし、状態変更・ラベル付け替え・閉じる/開く・削除の呼び出し内容を検証する。
import assert from 'node:assert/strict';
import { test, finish, loadGhClient, makeFetch } from './support/helpers.mjs';

const REPO = 'octo/demo';

function issueFixture(over = {}) {
  return {
    number: 5,
    title: 'テスト Issue',
    state: 'open',
    node_id: 'I_kwDOABCD',
    labels: [
      { name: 'status:ready' },
      { name: 'area:core' },
      { name: 'prio:high' },
      { name: 'bug' },
    ],
    ...over,
  };
}

await test('listIssues: state=all・更新順・100件を GET し、認証ヘッダを付ける', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: [] }));
  const GH = loadGhClient(fetch);
  await GH.listIssues(REPO);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(
    calls[0].url,
    'https://api.github.com/repos/octo/demo/issues?state=all&per_page=100&sort=updated&direction=desc'
  );
  assert.equal(calls[0].headers['Authorization'], 'Bearer TEST_TOKEN');
  assert.equal(calls[0].headers['Accept'], 'application/vnd.github+json');
  assert.equal(calls[0].body, undefined);
});

await test('listPulls / listMilestones / listLabels: 一覧系の URL', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: [] }));
  const GH = loadGhClient(fetch);
  await GH.listPulls(REPO);
  await GH.listMilestones(REPO);
  await GH.listLabels(REPO);
  assert.equal(calls[0].url, 'https://api.github.com/repos/octo/demo/pulls?state=all&per_page=50&sort=updated&direction=desc');
  assert.equal(calls[1].url, 'https://api.github.com/repos/octo/demo/milestones?state=open&per_page=100');
  assert.equal(calls[2].url, 'https://api.github.com/repos/octo/demo/labels?per_page=100');
});

await test('createIssue: status/area/prio のラベルを付けて POST する（順序: status, area, prio）', async () => {
  const { fetch, calls } = makeFetch(async () => ({
    status: 201,
    body: { number: 9, html_url: 'https://github.com/octo/demo/issues/9' },
  }));
  const GH = loadGhClient(fetch);
  const r = await GH.createIssue(REPO, {
    title: '新規タスク',
    body: '本文',
    status: 'ready',
    prio: 'high',
    areas: ['core', 'win'],
    validAreas: ['core', 'win', 'android'],
  });
  assert.equal(r.number, 9);
  const post = calls.find((c) => c.method === 'POST');
  assert.equal(post.url, 'https://api.github.com/repos/octo/demo/issues');
  assert.deepEqual(post.body, {
    title: '新規タスク',
    body: '本文',
    labels: ['status:ready', 'area:core', 'area:win', 'prio:high'],
  });
});

await test('createIssue: closed は選べず memo に落ち、validAreas 外の area と不正な prio は捨てる', async () => {
  const { fetch, calls } = makeFetch(async () => ({ status: 201, body: { number: 10 } }));
  const GH = loadGhClient(fetch);
  await GH.createIssue(REPO, {
    title: 'x',
    status: 'closed',
    prio: 'urgent',
    areas: ['core', 'secret'],
    validAreas: ['core'],
  });
  const post = calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body.labels, ['status:memo', 'area:core']);
});

await test('setIssueStatus(doing): 既存の status:* だけ外して付け替える PUT。開いているので閉じない・コメントもしない', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) return { body: issueFixture() };
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  const r = await GH.setIssueStatus(REPO, 5, 'doing');
  assert.deepEqual(r, { ok: true, number: 5, status: 'doing' });
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.url, `https://api.github.com/repos/${REPO}/issues/5/labels`);
  assert.deepEqual(put.body, { labels: ['area:core', 'prio:high', 'bug', 'status:doing'] });
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
});

await test('setIssueStatus(closed + comment): status:* を全て外し、コメントを POST してから completed で閉じる', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) return { body: issueFixture() };
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  await GH.setIssueStatus(REPO, 5, 'closed', '実機確認OK（ボードから）');
  const put = calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put.body, { labels: ['area:core', 'prio:high', 'bug'] });
  const post = calls.find((c) => c.method === 'POST');
  assert.equal(post.url, `https://api.github.com/repos/${REPO}/issues/5/comments`);
  assert.deepEqual(post.body, { body: '実機確認OK（ボードから）' });
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.equal(patch.url, `https://api.github.com/repos/${REPO}/issues/5`);
  assert.deepEqual(patch.body, { state: 'closed', state_reason: 'completed' });
  // 順序: PUT labels → POST comment → PATCH state
  const order = calls.map((c) => c.method).join(',');
  assert.equal(order, 'GET,PUT,POST,PATCH');
});

await test('setIssueStatus(ready) on closed: status:* を付けて開き直す（state_reason なし）', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) {
      return { body: issueFixture({ state: 'closed', labels: [{ name: 'area:core' }] }) };
    }
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  await GH.setIssueStatus(REPO, 5, 'ready');
  const put = calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put.body, { labels: ['area:core', 'status:ready'] });
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.deepEqual(patch.body, { state: 'open' });
});

await test('setIssueStatus: 既に閉じているのに closed なら PATCH しない', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) {
      return { body: issueFixture({ state: 'closed', labels: [] }) };
    }
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  await GH.setIssueStatus(REPO, 5, 'closed');
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, 0);
});

await test('setIssueStatus: 不正な状態は API を叩く前に拒否する', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: {} }));
  const GH = loadGhClient(fetch);
  await assert.rejects(() => GH.setIssueStatus(REPO, 5, 'bogus'), /不正な状態/);
  assert.equal(calls.length, 0);
});

await test('setIssueLabels: area/prio だけ付け替え、status:* や他ラベルは維持する', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) {
      return {
        body: issueFixture({
          labels: [{ name: 'status:doing' }, { name: 'area:core' }, { name: 'prio:high' }, { name: 'bug' }],
        }),
      };
    }
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  const r = await GH.setIssueLabels(REPO, 5, { areas: ['win'], prio: '', validAreas: ['core', 'win', 'android'] });
  const put = calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put.body, { labels: ['status:doing', 'bug', 'area:win'] });
  assert.deepEqual(r.labels, ['status:doing', 'bug', 'area:win']);
});

await test('setIssueLabels: prio を付けると既存 prio は置き換わる', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) return { body: issueFixture() };
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  await GH.setIssueLabels(REPO, 5, { areas: ['core'], prio: 'low', validAreas: ['core'] });
  const put = calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put.body, { labels: ['status:ready', 'bug', 'area:core', 'prio:low'] });
});

await test('deleteIssue: issue を GET し node_id を取り、GraphQL の deleteIssue mutation を POST する', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) return { body: issueFixture() };
    if (call.url === 'https://api.github.com/graphql') {
      return { body: { data: { deleteIssue: { clientMutationId: null } } } };
    }
    return { status: 404, body: { message: 'Not Found' } };
  });
  const GH = loadGhClient(fetch);
  const r = await GH.deleteIssue(REPO, 5);
  assert.deepEqual(r, { ok: true, number: 5 });
  const g = calls.find((c) => c.url === 'https://api.github.com/graphql');
  assert.equal(g.method, 'POST');
  assert.match(g.body.query, /mutation\(\$id: ID!\)\s*\{\s*deleteIssue\(input:\s*\{\s*issueId:\s*\$id\s*\}\)/);
  assert.deepEqual(g.body.variables, { id: 'I_kwDOABCD' });
  assert.equal(g.headers['Authorization'], 'Bearer TEST_TOKEN');
});

await test('deleteIssue: PR は削除できず GraphQL も呼ばない', async () => {
  const { fetch, calls } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) {
      return { body: issueFixture({ pull_request: { url: '...' } }) };
    }
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  await assert.rejects(() => GH.deleteIssue(REPO, 5), /PR のため削除できません/);
  assert.equal(calls.filter((c) => c.url.includes('graphql')).length, 0);
});

await test('deleteIssue: GraphQL errors（権限不足など）は理由つきで失敗する', async () => {
  const { fetch } = makeFetch(async (call) => {
    if (call.method === 'GET' && call.url.endsWith('/issues/5')) return { body: issueFixture() };
    if (call.url === 'https://api.github.com/graphql') {
      return { body: { errors: [{ message: 'Could not resolve to a node with the global id of ...' }] } };
    }
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  await assert.rejects(() => GH.deleteIssue(REPO, 5), /Could not resolve/);
});

await test('closeNotPlanned: 代替案として state_reason=not_planned で閉じる PATCH を送る', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: {} }));
  const GH = loadGhClient(fetch);
  await GH.closeNotPlanned(REPO, 5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].url, `https://api.github.com/repos/${REPO}/issues/5`);
  assert.deepEqual(calls[0].body, { state: 'closed', state_reason: 'not_planned' });
});

await test('addComment / listComments: コメントの POST と GET(per_page=100)', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: [] }));
  const GH = loadGhClient(fetch);
  await GH.listComments(REPO, 5);
  assert.equal(calls[0].url, `https://api.github.com/repos/${REPO}/issues/5/comments?per_page=100`);
  await GH.addComment(REPO, 5, 'メモ');
  assert.deepEqual(calls[1].body, { body: 'メモ' });
  assert.throws(() => GH.addComment(REPO, 5, '   '), /コメントが空です/);
});

await test('fetchDoingSince: timeline の labeled(status:doing) の最新時刻を返す', async () => {
  const { fetch } = makeFetch(async (call) => {
    if (call.url.endsWith('/issues/7/timeline?per_page=100')) {
      return {
        body: [
          { event: 'labeled', label: { name: 'status:doing' }, created_at: '2026-12-10T00:00:00Z' },
          { event: 'labeled', label: { name: 'area:core' }, created_at: '2026-12-12T00:00:00Z' },
          { event: 'labeled', label: { name: 'status:doing' }, created_at: '2026-12-11T00:00:00Z' },
          { event: 'unlabeled', label: { name: 'status:doing' }, created_at: '2026-12-12T01:00:00Z' },
        ],
      };
    }
    return { body: {} };
  });
  const GH = loadGhClient(fetch);
  const since = await GH.fetchDoingSince(REPO, { number: 7 });
  assert.equal(since, '2026-12-11T00:00:00.000Z');
});

await test('fetchDoingSince: 取得失敗時は null（呼び出し側で updated_at にフォールバック）', async () => {
  const { fetch } = makeFetch(async () => ({ status: 403, body: { message: 'Forbidden' } }));
  const GH = loadGhClient(fetch);
  assert.equal(await GH.fetchDoingSince(REPO, { number: 7 }), null);
});

await test('エラー変換: 401 はトークン無効を案内する', async () => {
  const { fetch } = makeFetch(async () => ({ status: 401, body: { message: 'Bad credentials' } }));
  const GH = loadGhClient(fetch);
  await assert.rejects(() => GH.listIssues(REPO), /トークンが無効です \(401: Bad credentials\)/);
});

await test('エラー変換: 403 + x-ratelimit-remaining:0 はレート制限を案内する', async () => {
  const { fetch } = makeFetch(async () => ({
    status: 403,
    body: { message: 'API rate limit exceeded for user ID 1.' },
    headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1765000000' },
  }));
  const GH = loadGhClient(fetch);
  await assert.rejects(() => GH.listIssues(REPO), /レート制限に達しました/);
});

await test('エラー変換: 403（レート制限以外）は権限不足、404 はリポジトリ確認を案内する', async () => {
  const forbidden = makeFetch(async () => ({ status: 403, body: { message: 'Resource not accessible by integration' } }));
  const GH1 = loadGhClient(forbidden.fetch);
  await assert.rejects(() => GH1.listIssues(REPO), /権限不足またはアクセス拒否です \(403/);
  const notFound = makeFetch(async () => ({ status: 404, body: { message: 'Not Found' } }));
  const GH2 = loadGhClient(notFound.fetch);
  await assert.rejects(() => GH2.listIssues(REPO), /見つかりません \(404/);
});

await test('updateIssue: タイトル（前後空白を除く）と本文を PATCH し、渡さない項目は送らない', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: { number: 5 } }));
  const GH = loadGhClient(fetch);
  await GH.updateIssue(REPO, 5, { title: '  新しいタイトル ', body: '本文\n2行目' });
  await GH.updateIssue(REPO, 5, { body: '' });
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].url, 'https://api.github.com/repos/octo/demo/issues/5');
  assert.deepEqual(calls[0].body, { title: '新しいタイトル', body: '本文\n2行目' });
  assert.deepEqual(calls[1].body, { body: '' });
});

await test('updateIssue: 空のタイトルや変更なしは API を叩く前に拒否する', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: {} }));
  const GH = loadGhClient(fetch);
  assert.throws(() => GH.updateIssue(REPO, 5, { title: '   ' }), /タイトルが空です/);
  assert.throws(() => GH.updateIssue(REPO, 5, {}), /変更がありません/);
  assert.equal(calls.length, 0);
});

await test('toggleIssueLabel: 指定ラベルだけ付け外しし、status/area/prio は維持する', async () => {
  const { fetch, calls } = makeFetch(async (c) => (c.method === 'GET' ? { body: issueFixture() } : { body: [] }));
  const GH = loadGhClient(fetch);
  await GH.toggleIssueLabel(REPO, 5, 'bug', false);
  await GH.toggleIssueLabel(REPO, 5, 'enhancement', true);
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.equal(puts[0].url, 'https://api.github.com/repos/octo/demo/issues/5/labels');
  assert.deepEqual(puts[0].body, { labels: ['status:ready', 'area:core', 'prio:high'] });
  assert.deepEqual(puts[1].body, { labels: ['status:ready', 'area:core', 'prio:high', 'bug', 'enhancement'] });
});

await test('transferIssue: issue と移動先の node_id を取り、GraphQL の transferIssue（ラベルを作って引き継ぐ）を POST する', async () => {
  const { fetch, calls } = makeFetch(async (c) => {
    if (c.url.endsWith('/repos/octo/demo/issues/5')) return { body: issueFixture() };
    if (c.url.endsWith('/repos/octo/other')) return { body: { node_id: 'R_other' } };
    if (c.url === 'https://api.github.com/graphql') {
      return { body: { data: { transferIssue: { issue: { number: 12, url: 'https://github.com/octo/other/issues/12' } } } } };
    }
    return { status: 404, body: {} };
  });
  const GH = loadGhClient(fetch);
  const r = await GH.transferIssue(REPO, 5, 'octo/other');
  assert.deepEqual(r, { ok: true, repo: 'octo/other', number: 12, url: 'https://github.com/octo/other/issues/12' });
  const gql = calls.find((c) => c.url === 'https://api.github.com/graphql');
  assert.equal(gql.method, 'POST');
  assert.match(gql.body.query, /transferIssue\(input: \{ issueId: \$issue, repositoryId: \$repo, createLabelsIfMissing: true \}\)/);
  assert.deepEqual(gql.body.variables, { issue: 'I_kwDOABCD', repo: 'R_other' });
});

await test('transferIssue: 同じリポジトリ・不正な名前・PR は GraphQL を呼ばずに拒否する', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: issueFixture({ pull_request: {} }) }));
  const GH = loadGhClient(fetch);
  await assert.rejects(() => GH.transferIssue(REPO, 5, 'octo/demo'), /同じリポジトリ/);
  await assert.rejects(() => GH.transferIssue(REPO, 5, 'bad name'), /移動先が不正/);
  await assert.rejects(() => GH.transferIssue(REPO, 5, 'octo/other'), /PR のため移せません/);
  assert.ok(!calls.some((c) => c.url.endsWith('/graphql')));
});

await test('トークン未設定なら fetch を呼ばずにエラー', async () => {
  const { fetch, calls } = makeFetch(async () => ({ body: [] }));
  const GH = loadGhClient(fetch, '');
  await assert.rejects(() => GH.listIssues(REPO), /アクセストークンが設定されていません/);
  assert.equal(calls.length, 0);
});

await finish('gh-client');
