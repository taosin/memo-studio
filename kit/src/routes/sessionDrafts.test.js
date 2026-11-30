import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createImportTasks } from '../lib/importTasks.js';

import { normalizeImportNote } from '../lib/import/payload.js';

const apiSource = readFileSync(new URL('../lib/api.js', import.meta.url), 'utf8').replace(/^import .*;$/gm, '').replace('export const api', 'const api');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const ok = (value) => ({ ok: true, json: async () => value });
const expired = () => ({ ok: false, status: 401, json: async () => ({ error: '凭证已失效' }) });
const serverNote = { id: 7, title: '服务器标题', content: '服务器正文', tags: [] };

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function session() {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  const login = (id) => {
    storage.setItem('token', `token-${id}`);
    storage.setItem('user', JSON.stringify({ id }));
  };
  login(1);
  const window = new EventTarget();
  const redirects = [];
  window.innerWidth = 1200;
  window.location = {
    pathname: '/', search: '',
    assign: (url) => redirects.push({ url, values: new Map(values) }),
  };
  return { values, storage, window, redirects, login, importTasks: createImportTasks() };
}

// Run the actual page handlers and API in one context, including the real
// synchronous auth event. Only browser lifecycle, storage, and transport are fake.
function page(route, state, request = () => null) {
  const source = readFileSync(new URL(route, import.meta.url), 'utf8')
    .split('<script>')[1].split('</script>')[0].replace(/^\s*import .*;$/gm, '');
  const reactions = [...source.matchAll(/^\s*\$: (.*);$/gm)].map((match) => `${match[1]};`).join('\n');
  let mount;
  let destroy;
  const context = vm.createContext({
    normalizeImportNote, localStorage: state.storage, window: state.window, Event, URLSearchParams, importTasks: state.importTasks,
    onMount: (fn) => { mount = fn; }, onDestroy: (fn) => { destroy = fn; },
    afterNavigate() {},
    notesStore: { set() {} }, tagsStore: { set() {} },
    buildHeatmap: () => ({ cells: [], max: 0 }), heatColor() {}, renderMiniMarkdown: (text) => text,
    goto: async () => {}, confirm: () => true, setTimeout: () => 1, clearTimeout() {},
    fetch: async (url, options) => {
      const response = request(url, options);
      if (response) return response;
      if (url === '/api/notes/7') return ok(serverNote);
      if (url === '/api/notebooks') return ok([{ id: 2, name: '已选笔记本' }]);
      if (url.startsWith('/api/resources?')) return ok({ items: [{ id: 3, filename: '关联附件.txt' }], total: 1 });
      return ok([]);
    },
  });
  vm.runInContext(apiSource, context);
  vm.runInContext(source, context);
  const flush = () => vm.runInContext(reactions, context);
  return {
    async mount() { await mount(); await tick(); flush(); },
    destroy() { flush(); destroy(); },
    run(code) { flush(); return vm.runInContext(code, context); },
    async set(values) {
      context.fields = values;
      for (const key of Object.keys(values)) vm.runInContext(`${key} = fields[${JSON.stringify(key)}]`, context);
      await tick();
      flush();
    },
    value(expression) { return JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context)); },
  };
}

test('a completed POST from a destroyed home cannot clear a newer composer draft', async () => {
  const state = session();
  const response = deferred();
  const old = page('./+page.svelte', state, (_, options) => options.method === 'POST' ? response.promise : null);
  await old.mount();
  await old.set({ input: '旧提交正文' });
  old.run('persistDraft()');
  const saving = old.run('submit()');
  old.destroy();
  const current = page('./+page.svelte', state);
  await current.mount();
  await current.set({ input: '  新草稿\n<Component> #保留\n' });
  current.run('persistDraft()');
  response.resolve(ok({ id: 8, content: '旧提交正文' }));
  await saving;
  assert.equal(state.storage.getItem('memo_draft_v2_1'), '  新草稿\n<Component> #保留\n');
  assert.equal(current.value('input'), '  新草稿\n<Component> #保留\n');
  current.destroy();
});

test('a completed edit from a destroyed home cannot clear a newer edit for the same note', async () => {
  const state = session();
  const response = deferred();
  const old = page('./+page.svelte', state, (_, options) => options.method === 'PUT' ? response.promise : null);
  await old.mount();
  old.run('openEdit({id: 7, content: "旧编辑"})');
  await tick();
  const saving = old.run('saveEdit()');
  old.destroy();
  const current = page('./+page.svelte', state);
  await current.mount();
  await current.set({ editText: '新的未保存编辑' });
  current.run('persistEditDraft()');
  const newerDraft = state.storage.getItem('memo_edit_draft_v1_1');
  response.resolve(ok({ id: 7 }));
  await saving;
  assert.equal(state.storage.getItem('memo_edit_draft_v1_1'), newerDraft);
  assert.equal(current.value('editText'), '新的未保存编辑');
  current.destroy();
});

test('401 persists exact composer and edit data before redirect, then restores only to its account', async () => {
  const state = session();
  const current = page('./+page.svelte', state, (_, options) => options.method === 'PUT' ? expired() : null);
  await current.mount();
  current.run('openEdit({id: 7, content: "原文"})');
  await tick();
  const content = '  <Component> & 原文\n\n#新标签\n';
  await current.set({ input: '  同时未提交的草稿\n', editText: content, editTitle: '未保存标题', editPinned: true,
    editNotebookIDs: [2], editResourceIDs: [3], editManualTags: ['手工标签'] });
  await current.run('saveEdit()');
  assert.equal(state.redirects.length, 1);
  const snapshot = state.redirects[0];
  assert.equal(snapshot.url, '/login?expired=1');
  assert.equal(snapshot.values.has('token'), false);
  assert.equal(snapshot.values.has('user'), false);
  assert.equal(snapshot.values.get('memo_draft_v2_1'), '  同时未提交的草稿\n');
  const saved = JSON.parse(snapshot.values.get('memo_edit_draft_v1_1'));
  assert.deepEqual(saved, { id: 7, title: '未保存标题', content, pinned: true, notebook_ids: [2],
    resources: [{ id: 3, filename: '关联附件.txt' }], tags: [{ name: '手工标签' }, { name: '新标签' }] });
  current.destroy();
  state.login(2);
  const other = page('./+page.svelte', state);
  await other.mount();
  assert.deepEqual(other.value('({input, editOpen})'), { input: '', editOpen: false });
  other.destroy();
  state.login(1);
  const restored = page('./+page.svelte', state);
  await restored.mount();
  assert.deepEqual(restored.value('({input, editOpen, editId, editText, editTitle, editPinned, editNotebookIDs, editResourceIDs, editManualTags})'), {
    input: '  同时未提交的草稿\n', editOpen: true, editId: 7, editText: content, editTitle: '未保存标题',
    editPinned: true, editNotebookIDs: [2], editResourceIDs: [3], editManualTags: ['手工标签'],
  });
  restored.destroy();
});

test('401 preserves exact import input before redirect and restores it only for the same account', async () => {
  const state = session();
  const current = page('./import/+page.svelte', state, (_, options) => options.method === 'POST' ? expired() : null);
  await current.mount();
  const jsonText = '  [\n  { "content": "<Component> & 中文" }\n]\n';
  await current.set({ jsonText });
  await current.run('doImport()');
  assert.equal(state.redirects.length, 1);
  assert.equal(state.redirects[0].values.get('memo_import_draft_v1_1'), jsonText);
  current.destroy();
  state.login(2);
  const other = page('./import/+page.svelte', state);
  await other.mount();
  assert.equal(other.value('jsonText'), '');
  other.destroy();
  state.login(1);
  const restored = page('./import/+page.svelte', state);
  await restored.mount();
  assert.equal(restored.value('jsonText'), jsonText);
  restored.destroy();
});

test('an old 401 cannot expire a replacement login or trigger its draft listeners', async () => {
  const state = session();
  const response = deferred();
  let events = 0;
  state.window.addEventListener('memo-auth-expiring', () => { events++; });
  const current = page('./import/+page.svelte', state, () => response.promise);
  await current.mount();
  const request = current.run('api.getStats()');
  state.login(2);
  response.resolve(expired());
  await assert.rejects(request, (error) => error.status === 401);
  assert.equal(state.storage.getItem('token'), 'token-2');
  assert.equal(events, 0);
  assert.equal(state.redirects.length, 0);
  current.destroy();
});
