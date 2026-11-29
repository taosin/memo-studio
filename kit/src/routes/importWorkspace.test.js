import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createImportTasks } from '../lib/importTasks.js';

const source = readFileSync(new URL('./import/+page.svelte', import.meta.url), 'utf8')
  .split('<script>')[1].split('</script>')[0].replace(/^\s*import .*;$/gm, '');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const firstText = '  [{"content":"第一批"}]\n';
const secondText = '[{"content":"新的草稿"}]';
const success = { created: 1, failed: 0, total: 1 };

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function workspace() {
  const importTasks = createImportTasks();
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  function login(id) {
    storage.setItem('user', JSON.stringify({ id }));
    storage.setItem('token', `token-${id}`);
  }
  login(1);
  const window = new EventTarget();
  const requests = [];
  function page() {
    let mount, destroy;
    const context = vm.createContext({
      localStorage: storage, window, importTasks,
      onMount: (fn) => { mount = fn; }, onDestroy: (fn) => { destroy = fn; },
      goto: async () => {}, setTimeout() {},
      api: { importNotes: (notes) => {
        const response = deferred();
        requests.push({ notes, response, token: storage.getItem('token') });
        return response.promise;
      } },
    });
    vm.runInContext(source, context);
    return {
      async mount() { await mount(); await tick(); },
      destroy() { destroy(); },
      input(value) {
        context.text = value;
        vm.runInContext('jsonText = text; persistDraft()', context);
      },
      submit: () => vm.runInContext('doImport()', context),
      state: () => JSON.parse(vm.runInContext('JSON.stringify({jsonText, loading, error, result})', context)),
    };
  }
  return { storage, login, page, requests };
}

test('returning to a pending import keeps its progress and prevents a second submission', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const pending = old.submit(); old.destroy();
  const current = app.page(); await current.mount();
  assert.equal(current.state().loading, true);
  current.submit();
  assert.equal(app.requests.length, 1);
  app.requests[0].response.resolve(success); await pending; await tick();
  assert.deepEqual(current.state(), { jsonText: '', loading: false, error: '', result: success });
  assert.equal(app.storage.getItem('memo_import_draft_v1_1'), null);
  current.destroy();
});

test('a completed import restores its result without restoring the already imported draft', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const pending = old.submit(); old.destroy();
  app.requests[0].response.resolve(success); await pending;
  const current = app.page(); await current.mount();
  assert.deepEqual(current.state(), { jsonText: '', loading: false, error: '', result: success });
  assert.equal(app.storage.getItem('memo_import_draft_v1_1'), null);
  current.destroy();
});

test('completion preserves a newer draft written after the original submission', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const pending = old.submit(); old.destroy();
  const current = app.page(); await current.mount(); current.input(secondText);
  app.requests[0].response.resolve(success); await pending; await tick();
  assert.equal(current.state().jsonText, secondText);
  assert.equal(app.storage.getItem('memo_import_draft_v1_1'), secondText);
  assert.deepEqual(current.state().result, success);
  current.destroy();
});

test('account switches isolate drafts, pending submissions and completion results', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const first = old.submit(); old.destroy();
  app.login(2);
  const other = app.page(); await other.mount();
  assert.deepEqual(other.state(), { jsonText: '', loading: false, error: '', result: null });
  other.input(secondText); const second = other.submit();
  assert.deepEqual(app.requests.map((request) => request.token), ['token-1', 'token-2']);
  app.requests[0].response.resolve(success); await first; await tick();
  assert.deepEqual(other.state(), { jsonText: secondText, loading: true, error: '', result: null });
  assert.equal(app.storage.getItem('memo_import_draft_v1_2'), secondText);
  app.requests[1].response.resolve({ created: 0, failed: 1, total: 1, errors: [{ index: 1, message: '格式错误' }] });
  await second; other.destroy(); app.login(1);
  const restored = app.page(); await restored.mount();
  assert.deepEqual(restored.state().result, success);
  assert.equal(restored.state().jsonText, '');
  restored.destroy();
});

test('a failed background import restores its error and exact input and can be retried', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const pending = old.submit(); old.destroy();
  app.requests[0].response.reject(new Error('连接断开')); await pending;
  const current = app.page(); await current.mount();
  assert.deepEqual(current.state(), { jsonText: firstText, loading: false, error: '连接断开', result: null });
  const retry = current.submit();
  assert.equal(app.requests.length, 2);
  app.requests[1].response.resolve(success); await retry;
  assert.deepEqual(current.state(), { jsonText: '', loading: false, error: '', result: success });
  current.destroy();
});

test('partial failures remain visible with original input after switching tools', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const pending = old.submit(); old.destroy();
  const partial = { created: 1, failed: 1, total: 2, errors: [{ index: 2, message: '缺少正文' }], warnings: ['附件需重新上传'] };
  app.requests[0].response.resolve(partial); await pending;
  const current = app.page(); await current.mount();
  assert.deepEqual(current.state(), { jsonText: firstText, loading: false, error: '', result: partial });
  assert.equal(app.requests.length, 1);
  current.destroy();
});

test('completion cannot delete a newer stored draft written outside the mounted panel', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  const pending = old.submit(); old.destroy();
  app.storage.setItem('memo_import_draft_v1_1', secondText);
  app.requests[0].response.resolve(success); await pending;
  const current = app.page(); await current.mount();
  assert.equal(current.state().jsonText, secondText);
  assert.equal(app.storage.getItem('memo_import_draft_v1_1'), secondText);
  assert.deepEqual(current.state().result, success);
  current.destroy();
});

test('an old account panel cannot send its draft under a replacement login', async () => {
  const app = workspace();
  const old = app.page(); await old.mount(); old.input(firstText);
  app.login(2);
  await old.submit();
  assert.equal(app.requests.length, 0);
  assert.equal(old.state().loading, false);
  assert.notEqual(old.state().error, '');
  assert.equal(app.storage.getItem('memo_import_draft_v1_1'), firstText);
  assert.equal(app.storage.getItem('memo_import_draft_v1_2'), null);
  old.destroy();
});
