import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { writable, get } from 'svelte/store';

function readScript(relative) {
  const text = readFileSync(new URL(relative, import.meta.url), 'utf8');
  return (text.match(/<script>([\s\S]*?)<\/script>/)?.[1] || text)
    .replace(/^\s*import .*;\s*$/gm, '')
    .replace(/^export /gm, '');
}

function themeContext(storage = new Map(), systemPrefersLight = false) {
  const context = vm.createContext({
    writable, browser: true,
    window: { matchMedia: () => ({ matches: systemPrefersLight }) },
    document: { documentElement: { dataset: {} } },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  vm.runInContext(readScript('./theme.js') + '\nglobalThis.exports = {theme, applyTheme, toggleTheme, setTheme: typeof setTheme === "function" ? setTheme : undefined};', context);
  return context;
}

test('a fresh workspace defaults to dark even with a light OS, and remembers an explicit light preference', () => {
  const storage = new Map();
  const first = themeContext(storage, true);
  assert.equal(get(first.exports.theme), 'dark');
  first.exports.setTheme('light');
  assert.equal(get(themeContext(storage).exports.theme), 'light');
});

test('selecting a theme in settings keeps the toolbar store and next toggle in sync', () => {
  const themeRuntime = themeContext();
  const settings = vm.createContext({
    ...themeRuntime.exports, onMount() {}, onDestroy() {}, setTimeout() {},
    getResourcePageSize: () => 20, saveResourcePageSize: (value) => value,
  });
  vm.runInContext(readScript('../routes/settings/+page.svelte') + '\nglobalThis.chooseTheme = typeof selectTheme === "function" ? selectTheme : setTheme;', settings);
  settings.chooseTheme('light');
  assert.equal(get(themeRuntime.exports.theme), 'light');
  themeRuntime.exports.toggleTheme();
  assert.equal(get(themeRuntime.exports.theme), 'dark');
});

test('blocked browser storage does not prevent loading or switching the theme', () => {
  const blocked = { get() { throw new Error('storage blocked'); }, set() { throw new Error('storage blocked'); } };
  let runtime;
  assert.doesNotThrow(() => { runtime = themeContext(blocked); });
  assert.doesNotThrow(() => runtime.exports.setTheme('light'));
  assert.equal(get(runtime.exports.theme), 'light');
  assert.equal(runtime.document.documentElement.dataset.theme, 'light');
});

test('resource pagination preferences validate values before saving', async () => {
  const storage = new Map();
  global.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const preferences = await import('./preferences.js');
  assert.equal(preferences.getResourcePageSize(), 20);
  preferences.saveResourcePageSize(7);
  assert.equal(preferences.getResourcePageSize(), 7);
  for (const value of [NaN, '', undefined, 4, 101, 7.5, 'broken']) {
    assert.throws(() => preferences.saveResourcePageSize(value));
    assert.equal(preferences.getResourcePageSize(), 7);
  }
  storage.set('memo-page-size', 'NaN');
  assert.equal(preferences.getResourcePageSize(), 20);
  global.localStorage = { getItem() { throw new Error('blocked'); } };
  assert.equal(preferences.getResourcePageSize(), 20);
});

test('repeated merge clicks commit once, and a failed merge retains choices for retry', async () => {
  let resolveMerge;
  const calls = [];
  const runtime = vm.createContext({
    api: {
      mergeTags(source, target) { calls.push([source, target]); return new Promise((resolve) => { resolveMerge = resolve; }); },
      listTags: async () => [{ id: 2, name: '目标' }],
    },
    goto() {}, onMount() {}, setTimeout() {},
  });
  vm.runInContext(readScript('../routes/tags/+page.svelte') + '\nmergeSourceId=1; mergeTargetId=2; mergeOpen=true; globalThis.merge=doMerge; globalThis.state=()=>({mergeOpen,mergeSourceId,mergeTargetId,toast});', runtime);
  const first = runtime.merge();
  const repeated = runtime.merge();
  assert.equal(calls.length, 1);
  resolveMerge();
  await Promise.all([first, repeated]);
  assert.equal(runtime.state().mergeOpen, false);
  assert.equal(runtime.state().toast, '合并成功');

  vm.runInContext('mergeSourceId=1; mergeTargetId=2; mergeOpen=true;', runtime);
  runtime.api.mergeTags = async () => { throw new Error('temporary failure'); };
  await runtime.merge();
  assert.equal(runtime.state().mergeOpen, true);
  assert.equal(runtime.state().mergeSourceId, 1);
  assert.equal(runtime.state().mergeTargetId, 2);
  runtime.api.mergeTags = async () => {};
  await runtime.merge();
  assert.equal(runtime.state().mergeOpen, false);
});
