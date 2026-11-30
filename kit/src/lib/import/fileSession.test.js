import test from 'node:test';
import assert from 'node:assert/strict';
import { createImportTasks } from '../importTasks.js';

function setup(count) {
  const tasks = createImportTasks();
  let account = '1';
  const storage = { getItem: (key) => key === 'user' ? JSON.stringify({ id: account }) : key === 'token' ? 'session' : null, removeItem() {}, setItem() {} };
  const states = new Map();
  const connect = () => {
    const id = account;
    return tasks.connect(id, storage, (s) => states.set(id, s));
  };
  const first = connect();
  const rows = Array.from({ length: count }, (_, i) => ({ path: i + '.md', note: { content: 'Note ' + i } }));
  const prepare = () => first.prepareFiles([{ name: 'export.zip' }], async () => ({ notes: rows, issues: [] }));
  return { first, prepare, connect, switchTo: (id) => { account = id; }, state: () => states.get(account) };
}
const success = (n) => ({ total: n, created: n, failed: 0 });

test('files require confirmation, survive switching panels, and retry only failed records', async () => {
  const app = setup(203);
  await app.prepare();
  app.first.unsubscribe();
  const task = app.connect();
  assert.equal(app.state().files.notes.length, 203);
  const sent = [];
  await task.submitFiles(async (notes) => {
    sent.push(notes.length);
    return notes.length === 3 ? { total: 3, created: 2, failed: 1, errors: [{ index: 2, message: '测试失败' }] } : success(notes.length);
  });
  assert.deepEqual(sent, [200, 3]);
  assert.equal(app.state().files.report.created, 202);
  assert.deepEqual(app.state().files.notes.map((r) => r.path), ['201.md']);
  await task.submitFiles(async (notes) => {
    assert.deepEqual(notes, [{ content: 'Note 201' }]);
    return success(1);
  });
  assert.equal(app.state().files.notes.length, 0);
  task.clearFiles();
  assert.equal(app.state().files.phase, 'idle');
});

test('a lost response leaves the uncertain batch out of retries', async () => {
  const app = setup(401);
  await app.prepare();
  let calls = 0;
  await app.first.submitFiles(async (notes) => {
    if (++calls === 2) throw new Error('连接中断');
    return success(notes.length);
  });
  const { report, notes, error } = app.state().files;
  assert.equal(report.created, 200);
  assert.equal(report.unresolved.length, 200);
  assert.deepEqual(notes.map((r) => r.path), ['400.md']);
  assert.match(error, /连接/);
  await app.first.submitFiles(async (next) => success(next.length));
  assert.equal(app.state().files.report.unresolved.length, 200);
  assert.equal(app.state().files.report.created, 1);
});

test('changed accounts cannot see files or send the next batch', async () => {
  const app = setup(201);
  await app.prepare();
  await app.first.submitFiles(async (notes) => {
    app.switchTo('2'); app.connect();
    return success(notes.length);
  });
  assert.equal(app.state().files.phase, 'idle');
  app.switchTo('1'); app.connect();
  assert.equal(app.state().files.notes.length, 1);
  assert.equal(app.state().files.report.created, 200);
});

test('submitting files locks both file and JSON submissions until completion', async () => {
  const app = setup(1);
  await app.prepare();
  let finish;
  const pending = app.first.submitFiles(() => new Promise((resolve) => { finish = resolve; }));
  assert.equal(app.state().files.phase, 'sending');
  const unexpected = () => assert.fail('duplicate request');
  await app.first.submitFiles(unexpected);
  await app.first.submit(unexpected);
  await app.first.prepareFiles([{ name: 'other.md' }], unexpected);
  app.first.clearFiles();
  finish(success(1));
  await pending;
  assert.equal(app.state().files.report.created, 1);
});

test('unchecked notes remain available without being sent on confirmation or retry', async () => {
  const app = setup(3);
  await app.prepare();
  const rows = app.state().files.notes;
  app.first.selectAllFileNotes(false);
  await app.first.submitFiles(() => assert.fail('no selection'));
  app.first.selectOnlyFileNotes([rows[1]]);
  assert.equal(app.state().files.excluded.size, 2);
  await app.first.submitFiles(async (notes) => { assert.deepEqual(notes, [rows[1].note]); return success(1); });
  assert.deepEqual(app.state().files.notes.map((r) => r.path), ['0.md', '2.md']);
  assert.equal(app.state().files.excluded.size, 2);
  app.first.selectAllFileNotes(true);
  await app.first.submitFiles(async (notes) => success(notes.length));
  assert.equal(app.state().files.notes.length, 0);
});
