import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parse } from 'svelte/compiler';

const tick = () => new Promise((resolve) => setImmediate(resolve));
const script = (source) => source.split('<script>')[1].split('</script>')[0].replace(/^\s*import .*;$/gm, '');
const source = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8');
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function home(url = '/', list = () => [], getNote = (id) => ({ id, content: `原始编辑正文 ${id}` })) {
  let mount;
  let destroy;
  let onNavigate;
  let timerID = 0;
  const timers = new Map();
  const calls = [];
  const noteCalls = [];
  const navigations = [];
  const window = new EventTarget();
  window.location = new URL(url, 'https://memo.test');
  window.innerWidth = 1200;
  const values = new Map([['token', 'test'], ['user', '{"id":1}'], ['memo_draft_v2_1', '未保存草稿']]);
  const context = vm.createContext({
    window, URL, URLSearchParams, Event,
    localStorage: { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
    onMount: (fn) => { mount = fn; }, onDestroy: (fn) => { destroy = fn; },
    afterNavigate: (fn) => { onNavigate = fn; },
    goto: async (url, options) => { navigations.push({ url, options }); await navigate(url); },
    setTimeout: (fn) => { timers.set(++timerID, fn); return timerID; }, clearTimeout: (id) => timers.delete(id),
    notesStore: { set() {} }, tagsStore: { set() {} }, buildHeatmap: () => ({ cells: [], max: 0 }),
    api: {
      listNotes: async (filters) => { const copy = JSON.parse(JSON.stringify(filters)); calls.push(copy); return list(copy); },
      listTags: async () => [], getNote: async (id) => { noteCalls.push(id); return getNote(id); },
      listNotebooks: async () => [], listResources: async () => ({ items: [], total: 0 }),
    },
  });
  vm.runInContext(script(source), context);
  const reactions = [...script(source).matchAll(/^\s*\$: (.*);$/gm)].map((match) => `${match[1]};`).join('\n');
  async function navigate(url, type = 'goto') {
    window.location = new URL(url, window.location);
    onNavigate?.({ to: { url: window.location }, type });
    await tick();
  }
  return {
    calls, noteCalls, navigations, values, window, api: context.api,
    async mount() { const pending = mount(); onNavigate?.({ to: { url: window.location }, type: 'enter' }); await pending; await tick(); },
    navigate,
    destroy: () => destroy(),
    run: (code) => vm.runInContext(code, context),
    set(values) { context.fields = values; for (const key of Object.keys(values)) vm.runInContext(`${key} = fields[${JSON.stringify(key)}]`, context); },
    value(code) { vm.runInContext(reactions, context); return JSON.parse(vm.runInContext(`JSON.stringify(${code})`, context)); },
    async flushTimers() { const pending = [...timers.values()]; timers.clear(); pending.forEach((fn) => fn()); await tick(); },
  };
}

test('each tag exposes a native notes link with correctly encoded query parameters', () => {
  const source = readFileSync(new URL('./tags/+page.svelte', import.meta.url), 'utf8');
  let link;
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.name === 'a' && node.children?.some((child) => child.type === 'Text' && child.data.trim() === '查看笔记')) link = node;
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(parse(source).html);
  assert.ok(link, 'the tag row needs a native 查看笔记 link');
  const expression = link.attributes.find((attr) => attr.name === 'href').value[0].expression;
  const context = vm.createContext({ URLSearchParams, onMount() {}, api: {}, goto() {} });
  vm.runInContext(script(source), context);
  for (const name of ['生活', 'a&b + c/#?=%', '中文 空格']) {
    context.tag = { name };
    const url = new URL(vm.runInContext(source.slice(expression.start, expression.end), context), 'https://memo.test');
    assert.equal(url.pathname, '/');
    assert.equal(url.searchParams.get('tag'), name);
    assert.deepEqual([...url.searchParams.keys()], ['tag']);
  }
});

test('direct tag links initialize one filtered request and retain note editing and drafts', async () => {
  const page = home('/?tag=a%26b+%2B+%E4%B8%AD%E6%96%87&note=7');
  await page.mount();
  assert.deepEqual(page.calls, [{ limit: 50, offset: 0, q: '', tag: 'a&b + 中文' }]);
  assert.deepEqual(page.value('({selectedTag, input, editId, editText, editOpen})'), {
    selectedTag: 'a&b + 中文', input: '未保存草稿', editId: 7, editText: '原始编辑正文 7', editOpen: true,
  });
  page.destroy();
});

test('tag selection, clearing, and history update the URL and preserve search, drafts, and other parameters', async () => {
  const page = home('/?note=7&tool=tags#section');
  await page.mount();
  page.set({ input: '新草稿', editText: '未保存编辑', searchQ: '关键词' });
  page.run('scheduleSearch()');
  await page.run('selectTag("中文 & +")');
  assert.equal(page.window.location.searchParams.get('tag'), '中文 & +');
  assert.equal(page.window.location.searchParams.get('note'), '7');
  assert.equal(page.window.location.searchParams.get('tool'), 'tags');
  assert.equal(page.window.location.hash, '#section');
  await page.flushTimers();
  assert.equal(page.calls.length, 2, 'switching tag consumes the pending search without a duplicate reload');
  await page.run('selectTag("中文 & +")');
  assert.equal(page.calls.length, 2, 'selecting the current tag does not reload');
  await page.run('selectTag("")');
  assert.equal(page.window.location.searchParams.has('tag'), false);
  await page.navigate('/?tag=后退&note=7', 'popstate');
  await page.navigate('/?tag=前进&note=7', 'popstate');
  await page.navigate('/?tag=前进&tool=tags', 'goto');
  assert.deepEqual(page.calls.map((call) => call.tag), ['', '中文 & +', '', '后退', '前进']);
  assert.equal(page.calls.slice(1).every((call) => call.q === '关键词' && call.offset === 0), true);
  assert.deepEqual(page.value('({input, editText, searchQ})'), { input: '新草稿', editText: '未保存编辑', searchQ: '关键词' });
  page.destroy();
});

test('same-route tag changes invalidate older page responses and restart pagination at zero', async () => {
  const oldMore = deferred();
  const oldFilter = deferred();
  const rows = Array.from({ length: 50 }, (_, index) => ({ id: index + 1 }));
  const page = home('/?tag=first', ({ tag, offset }) => {
    if (tag === 'first') return offset ? oldMore.promise : rows;
    if (tag === 'second') return oldFilter.promise;
    return [{ id: 99 }];
  });
  await page.mount();
  const more = page.run('loadMore()');
  await page.navigate('/?tag=second');
  await page.navigate('/?tag=third');
  oldMore.resolve([{ id: 51 }]);
  oldFilter.reject(new Error('obsolete filter failed'));
  await more;
  await tick();
  assert.deepEqual(page.calls.map(({ tag, offset }) => ({ tag, offset })), [
    { tag: 'first', offset: 0 }, { tag: 'first', offset: 50 }, { tag: 'second', offset: 0 }, { tag: 'third', offset: 0 },
  ]);
  assert.deepEqual(page.value('({selectedTag, notes, nextOffset, loading, loadingMore, error})'), {
    selectedTag: 'third', notes: [{ id: 99 }], nextOffset: 1, loading: false, loadingMore: false, error: '',
  });
  page.destroy();
});

test('workspace changes refresh filtered notes without changing inputs and stop listening on destroy', async () => {
  const page = home('/?tag=工作');
  await page.mount();
  page.set({ input: '新草稿', editText: '未保存编辑', searchQ: '关键词' });
  page.run('scheduleSearch()');
  page.window.dispatchEvent(new Event('memo-workspace-content-updated'));
  await tick();
  await page.flushTimers();
  assert.deepEqual(page.calls.at(-1), { limit: 50, offset: 0, q: '关键词', tag: '工作' });
  assert.equal(page.calls.length, 2);
  assert.deepEqual(page.value('({input, editText, searchQ})'), { input: '新草稿', editText: '未保存编辑', searchQ: '关键词' });
  page.destroy();
  page.window.dispatchEvent(new Event('memo-workspace-content-updated'));
  await tick();
  assert.equal(page.calls.length, 2);
});

test('same-route note links open a new editor but tool and tag changes never reopen a closed note', async () => {
  const page = home('/?note=7');
  await page.mount();
  page.run('closeEdit()');
  await page.navigate('/?note=7&tool=notebooks');
  await page.navigate('/?note=7&tag=工作');
  assert.equal(page.value('editOpen'), false);
  assert.deepEqual(page.noteCalls, [7]);
  await page.navigate('/?note=9');
  assert.deepEqual(page.value('({editId, editText, editOpen})'), { editId: 9, editText: '原始编辑正文 9', editOpen: true });
  assert.deepEqual(page.noteCalls, [7, 9]);
  page.destroy();
});

test('late note responses cannot replace the editor requested by a newer navigation', async () => {
  const old = deferred();
  const page = home('/', () => [], (id) => id === 7 ? old.promise : { id, content: '新请求' });
  await page.mount();
  await page.navigate('/?note=7');
  await page.navigate('/?note=9');
  old.resolve({ id: 7, content: '旧请求' });
  await tick();
  assert.deepEqual(page.value('({editId, editText})'), { editId: 9, editText: '新请求' });
  page.destroy();
});

test('opening a note manually invalidates a pending note link and protects the new edit', async () => {
  const old = deferred();
  const page = home('/', () => [], () => old.promise);
  await page.mount();
  await page.navigate('/?note=7');
  page.run('openEdit({id:9, content:"手动打开"})');
  page.set({ editText: '刚输入的未保存编辑' });
  old.resolve({ id: 7, content: '旧链接返回' });
  await tick();
  assert.deepEqual(page.value('({editId, editText})'), { editId: 9, editText: '刚输入的未保存编辑' });
  page.destroy();
});

test('mounting a workspace tool does not take focus from the tool', async () => {
  let focused = 0;
  const page = home('/?tool=tags');
  page.set({ inputEl: { focus: () => { focused++; } } });
  await page.mount();
  assert.equal(focused, 0);
  page.destroy();
});

test('visiting an editor tool suspends the draft and returning restores it without fetching the note again', async () => {
  const page = home('/?note=7&tag=工作#edit');
  await page.mount();
  page.set({ editText: '尚未保存的新正文', editTitle: '新标题' });
  const toolURL = page.run('toolURL("resources")');
  const url = new URL(toolURL, 'https://memo.test');
  assert.equal(url.searchParams.get('tool'), 'resources');
  assert.equal(url.searchParams.get('note'), '7');
  assert.equal(url.searchParams.get('tag'), '工作');
  assert.equal(url.hash, '#edit');
  await page.navigate(toolURL);
  assert.equal(page.value('editOpen'), false);
  assert.equal(JSON.parse(page.values.get('memo_edit_draft_v1_1')).content, '尚未保存的新正文');
  await page.navigate('/?note=7&tag=工作');
  assert.deepEqual(page.value('({editOpen, editText, editTitle})'), { editOpen: true, editText: '尚未保存的新正文', editTitle: '新标题' });
  assert.deepEqual(page.noteCalls, [7]);
  page.destroy();
});

test('tag counts refresh on note writes and older responses cannot overwrite the new counts', async () => {
  const source = readFileSync(new URL('./tags/+page.svelte', import.meta.url), 'utf8');
  const first = deferred();
  let mount;
  let calls = 0;
  const window = new EventTarget();
  const context = vm.createContext({
    window, URLSearchParams, onMount: (fn) => { mount = fn; }, setTimeout() {}, goto: async () => {},
    api: { listTags: async () => ++calls === 1 ? first.promise : [{ id: 1, name: '工作', note_count: 2 }] },
  });
  vm.runInContext(script(source), context);
  const cleanup = mount();
  window.dispatchEvent(new Event('memo-workspace-note-updated'));
  await tick();
  first.resolve([{ id: 1, name: '工作', note_count: 1 }]);
  await tick();
  assert.equal(vm.runInContext('tags[0].note_count', context), 2);
  window.dispatchEvent(new Event('memo-workspace-content-updated'));
  await tick();
  assert.equal(calls, 3, 'an import completing in another pane must refresh tag counts');
  cleanup();
  window.dispatchEvent(new Event('memo-workspace-note-updated'));
  window.dispatchEvent(new Event('memo-workspace-content-updated'));
  await tick();
  assert.equal(calls, 3);
});

test('returning from tools removes deleted notebook selections but keeps the edit content', async () => {
  const page = home('/?note=7', () => [], (id) => ({ id, content: '原文', notebook_ids: [1, 2] }));
  page.api.listNotebooks = async () => [{ id: 1 }, { id: 2 }];
  await page.mount();
  page.set({ editText: '尚未保存正文' });
  await page.navigate('/?tool=notebooks');
  page.api.listNotebooks = async () => [{ id: 2 }];
  await page.navigate('/');
  assert.deepEqual(page.value('({editNotebookIDs, editText, editOpen, editOptionsReady})'), {
    editNotebookIDs: [2], editText: '尚未保存正文', editOpen: true, editOptionsReady: true,
  });
  page.destroy();
});

test('selected attachments stay visible after refreshing a paginated list so they can be deselected', async () => {
  const page = home('/?note=7');
  await page.mount();
  page.set({ resourceChoices: [{ id: 88, filename: '已选附件.txt' }], editResourceIDs: [88] });
  await page.navigate('/?tool=resources');
  await page.navigate('/');
  assert.deepEqual(page.value('availableResources'), [{ id: 88, filename: '已选附件.txt' }]);
  assert.deepEqual(page.value('editResourceIDs'), [88]);
  page.destroy();
});
