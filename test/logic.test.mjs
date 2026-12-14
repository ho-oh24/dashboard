// Pure ロジック（verify 手順の抽出・status/area/prio 抽出・PR紐づけ・警告判定）のテスト。
import assert from 'node:assert/strict';
import { test, finish, loadGhClient, makeFetch } from './support/helpers.mjs';

const GH = loadGhClient(makeFetch(async () => ({ body: [] })).fetch);

const VERIFY_BODY = [
  '## 背景',
  'xxx',
  '',
  '<!-- hako:verify:start -->',
  '## 確認手順',
  '1. hako.exe を起動する',
  '2. 画像をドロップ → グリッドに出る',
  '<!-- hako:verify:end -->',
].join('\r\n');

await test('extractVerifySteps: マーカー内の確認手順を見出しなしで取り出す（hako 互換）', () => {
  assert.equal(
    GH.extractVerifySteps(VERIFY_BODY),
    '1. hako.exe を起動する\n2. 画像をドロップ → グリッドに出る'
  );
});

await test('extractVerifySteps: セクションが無ければ空文字', () => {
  assert.equal(GH.extractVerifySteps('## 確認手順\n手で書いただけ'), '');
  assert.equal(GH.extractVerifySteps(''), '');
  assert.equal(GH.extractVerifySteps(null), '');
});

await test('extractVerifySteps: end マーカーが無くても最後まで読む', () => {
  assert.equal(GH.extractVerifySteps('<!-- hako:verify:start -->\n## 確認手順\n- a'), '- a');
});

await test('extractStatus: closed が最優先、ラベルは review>merged>doing>ready>hold>memo、無ければ memo', () => {
  assert.equal(GH.extractStatus({ state: 'closed', labels: [{ name: 'status:doing' }] }), 'closed');
  assert.equal(
    GH.extractStatus({ state: 'open', labels: [{ name: 'status:ready' }, { name: 'status:review' }] }),
    'review'
  );
  assert.equal(GH.extractStatus({ state: 'open', labels: ['status:hold'] }), 'hold');
  assert.equal(GH.extractStatus({ state: 'open', labels: [] }), 'memo');
});

await test('extractAreas / extractPrio: area:* と prio:* をラベルから拾う', () => {
  assert.deepEqual(GH.extractAreas([{ name: 'area:core' }, { name: 'status:doing' }, 'area:win']), ['core', 'win']);
  assert.equal(GH.extractPrio([{ name: 'prio:mid' }]), 'mid');
  assert.equal(GH.extractPrio([]), '');
});

await test('extractIssueNumbersFromPr: ブランチ名・タイトルの #番号・本文の closes 系キーワードと #番号', () => {
  const s1 = GH.extractIssueNumbersFromPr({ head: { ref: 'hako/8-board-alerts' }, title: 'Add alerts', body: '' });
  assert.deepEqual([...s1], [8]);
  const s2 = GH.extractIssueNumbersFromPr({
    head: { ref: 'feat/issue-4-foundation' },
    title: 'Fix #12 something',
    body: 'Closes #5\nRefs #6\n関連: #7',
  });
  assert.deepEqual([...s2].sort((a, b) => a - b), [4, 5, 6, 7, 12]);
});

await test('buildPullsByIssue: PR を Issue 番号ごとにまとめる', () => {
  const map = GH.buildPullsByIssue([
    { number: 30, title: 'x #3', head: { ref: 'hako/3-x' }, state: 'open', html_url: 'u30' },
    { number: 31, title: 'y', body: 'closes #3', head: { ref: 'feat' }, state: 'closed', merged_at: '2026-12-01T00:00:00Z', html_url: 'u31' },
  ]);
  assert.equal(map.get(3).length, 2);
  assert.equal(map.get(3)[1].mergedAt, '2026-12-01T00:00:00Z');
  assert.equal(map.has(4), false);
});

await test('buildIssueView: status/areas/prio/verifySteps/マイルストーン/PR をまとめる', () => {
  const v = GH.buildIssueView(
    {
      number: 3,
      title: 't',
      body: VERIFY_BODY,
      state: 'open',
      html_url: 'u',
      comments: 2,
      created_at: 'c',
      updated_at: 'up',
      labels: [{ name: 'status:review' }, { name: 'area:hub' }, { name: 'prio:low' }],
      milestone: { number: 1, title: 'v1' },
    },
    [{ number: 30, state: 'open', merged_at: null }]
  );
  assert.equal(v.status, 'review');
  assert.deepEqual(v.areas, ['hub']);
  assert.equal(v.prio, 'low');
  assert.ok(v.verifySteps.includes('hako.exe'));
  assert.equal(v.milestone.title, 'v1');
  assert.equal(v.pullRequests.length, 1);
  assert.equal(v.commentsCount, 2);
});

await test('evaluateAlerts: closed の Issue には警告を出さない', () => {
  assert.deepEqual(GH.evaluateAlerts({ status: 'closed', pullRequests: [] }, { nowMs: 0 }), []);
});

await test('evaluateAlerts: merged/review で確認手順が無ければ no_verify_steps（warn）', () => {
  const now = Date.parse('2026-12-12T13:30:00.000Z');
  const a = GH.evaluateAlerts(
    { status: 'review', verifySteps: '', updatedAt: '2026-12-12T13:00:00.000Z', pullRequests: [] },
    { nowMs: now }
  );
  assert.equal(a.length, 1);
  assert.equal(a[0].code, 'no_verify_steps');
  assert.equal(a[0].severity, 'warn');
  assert.equal(a[0].elapsedMs, 30 * 60 * 1000);
  const withSteps = GH.evaluateAlerts(
    { status: 'merged', verifySteps: '1. x', updatedAt: '2026-12-12T13:00:00.000Z', pullRequests: [] },
    { nowMs: now }
  );
  assert.equal(withSteps.length, 0);
});

await test('evaluateAlerts: doing でマージ済み PR があれば merged_pr_still_doing', () => {
  const now = Date.parse('2026-12-12T13:30:00.000Z');
  const a = GH.evaluateAlerts(
    {
      status: 'doing',
      updatedAt: '2026-12-12T13:00:00.000Z',
      pullRequests: [{ number: 9, mergedAt: '2026-12-12T12:00:00.000Z' }],
    },
    { nowMs: now }
  );
  assert.equal(a.length, 1);
  assert.equal(a[0].code, 'merged_pr_still_doing');
  assert.equal(a[0].elapsedMs, 90 * 60 * 1000);
});

await test('evaluateAlerts: doing の経過は doingSince 基準で 24h=warn / 72h=danger', () => {
  const now = Date.parse('2026-12-15T00:00:00.000Z');
  const warn = GH.evaluateAlerts(
    { status: 'doing', doingSince: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z', pullRequests: [] },
    { nowMs: now }
  );
  assert.equal(warn.length, 1);
  assert.equal(warn[0].code, 'doing_long');
  assert.equal(warn[0].severity, 'warn');
  const danger = GH.evaluateAlerts(
    { status: 'doing', doingSince: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z', pullRequests: [] },
    { nowMs: now }
  );
  assert.equal(danger[0].severity, 'danger');
  const short = GH.evaluateAlerts(
    { status: 'doing', doingSince: '2026-12-14T23:00:00.000Z', updatedAt: '2026-12-14T23:00:00.000Z', pullRequests: [] },
    { nowMs: now }
  );
  assert.equal(short.length, 0);
});

await test('evaluateAlerts: doingSince が無ければ updated_at にフォールバック', () => {
  const now = Date.parse('2026-12-15T00:00:00.000Z');
  const a = GH.evaluateAlerts(
    { status: 'doing', doingSince: null, updatedAt: '2026-12-13T00:00:00.000Z', pullRequests: [] },
    { nowMs: now }
  );
  assert.equal(a[0].code, 'doing_long');
  assert.equal(a[0].elapsedMs, 48 * 60 * 60 * 1000);
});

await test('buildBoardAlerts: danger 優先、同 severity なら経過が長い順', () => {
  const list = GH.buildBoardAlerts([
    { number: 1, title: 'w', status: 'doing', url: 'u', alerts: [{ code: 'x', severity: 'warn', elapsedMs: 60000 }] },
    { number: 2, title: 'd', status: 'doing', url: 'u', alerts: [{ code: 'y', severity: 'danger', elapsedMs: 1000 }] },
    { number: 3, title: 'd2', status: 'doing', url: 'u', alerts: [{ code: 'z', severity: 'danger', elapsedMs: 999999 }] },
  ]);
  assert.deepEqual(list.map((a) => a.issueNumber), [3, 2, 1]);
  assert.equal(list[0].issueTitle, 'd2');
});

await finish('logic');
