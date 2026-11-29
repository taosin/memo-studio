import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8')
  .split('<script>')[1].split('</script>')[0].replace(/^\s*import .*;$/gm, '');

function element(connected = true) {
  return { isConnected: connected, focused: 0, closest: () => null, focus() { this.focused++; } };
}

function runtime() {
  const trigger = element();
  const composer = element();
  const heading = element();
  const values = new Map([['edit-draft', '{"id":7,"content":"草稿"}']]);
  const context = vm.createContext({
    document: { activeElement: trigger }, window: { location: { search: '' } }, URLSearchParams,
    localStorage: { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) },
    onMount() {}, onDestroy() {}, afterNavigate() {}, tick: async () => {}, setTimeout() {}, clearTimeout() {},
    api: { listNotebooks: async () => [], listResources: async () => ({ items: [], total: 0 }), randomReview: async () => [{ content: '回顾正文' }] },
  });
  vm.runInContext(source, context);
  context.composer = composer;
  context.heading = heading;
  vm.runInContext('inputEl = composer; notesHeading = heading; editDraftKey = "edit-draft";', context);
  return {
    trigger, composer, heading, values, context,
    run: (code) => vm.runInContext(code, context),
    state: (expression) => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context)),
    event() {
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      context.event = event;
      return event;
    },
  };
}

test('switching writing and preview preserves exact draft text and focuses the writer on return', async () => {
  const page = runtime();
  page.run('input = "  # 标题\\n<Component> & 原文\\n"');
  await page.run('setComposerMode("preview")');
  assert.deepEqual(page.state('({composerMode, input})'), { composerMode: 'preview', input: '  # 标题\n<Component> & 原文\n' });
  await page.run('setComposerMode("write")');
  assert.equal(page.state('input'), '  # 标题\n<Component> & 原文\n');
  assert.equal(page.composer.focused, 1);
});

test('a manually opened editor restores its invoking control after an explicit cancel', () => {
  const page = runtime();
  page.run('openEdit({id:7, content:"原文"}); onEditOpenChange(false);');
  const event = page.event();
  page.run('restoreEditFocus(event)');
  assert.equal(page.state('editOpen'), false);
  assert.equal(page.values.has('edit-draft'), false);
  assert.equal(event.prevented, true);
  assert.equal(page.trigger.focused, 1);
});

test('keyboard and outside dismissal cannot close an editor during a save', () => {
  const page = runtime();
  page.run('openEdit({id:7, content:"未保存原文"}); saving = true;');
  const event = page.event();
  page.run('guardEditDismiss(event); onEditOpenChange(false);');
  assert.equal(event.prevented, true);
  assert.equal(page.state('editOpen'), true);
  assert.equal(page.values.has('edit-draft'), true);
});

test('dialog focus falls back to the page heading when its original control is gone', () => {
  const page = runtime();
  page.run('openEdit({id:7, content:"原文"})');
  page.trigger.isConnected = false;
  page.event();
  page.run('restoreEditFocus(event)');
  assert.equal(page.heading.focused, 1);
  assert.equal(page.trigger.focused, 0);
});

test('suspending an editor for a workspace tool does not pull focus back into notes', () => {
  const page = runtime();
  page.run('openEdit({id:7, content:"原文"}); suspendedEdit = true; editOpen = false;');
  page.context.window.location.search = '?tool=resources';
  page.event();
  page.run('restoreEditFocus(event)');
  assert.equal(page.trigger.focused + page.heading.focused + page.composer.focused, 0);
  assert.equal(page.values.has('edit-draft'), true);
});

test('an asynchronously opened review restores the original review button', async () => {
  const page = runtime();
  await page.run('randomReview()');
  assert.equal(page.state('reviewOpen'), true);
  page.context.document.activeElement = element();
  page.event();
  page.run('restoreReviewFocus(event)');
  assert.equal(page.trigger.focused, 1);
});

test('loading a random review does not reset a separate timeline request', async () => {
  const page = runtime();
  let resolve;
  page.context.api.randomReview = () => new Promise((done) => { resolve = done; });
  const pending = page.run('randomReview()');
  page.run('loading = true');
  resolve([{ content: '回顾正文' }]);
  await pending;
  assert.equal(page.state('loading'), true);
});

test('closing a review while the next note loads prevents the late response from reopening it', async () => {
  const page = runtime();
  await page.run('randomReview()');
  let resolve;
  page.context.api.randomReview = () => new Promise((done) => { resolve = done; });
  const pending = page.run('randomReview()');
  page.run('onReviewOpenChange(false)');
  resolve([{ content: '后来返回的笔记' }]);
  await pending;
  assert.deepEqual(page.state('({reviewOpen, reviewLoading})'), { reviewOpen: false, reviewLoading: false });
});

test('opening an editor cancels a pending review without leaving its button disabled', async () => {
  const page = runtime();
  let resolve;
  page.context.api.randomReview = () => new Promise((done) => { resolve = done; });
  const pending = page.run('randomReview()');
  page.run('openEdit({id:7, content:"原文"})');
  resolve([{ content: '后来返回的笔记' }]);
  await pending;
  assert.deepEqual(page.state('({reviewOpen, reviewLoading, editOpen})'), { reviewOpen: false, reviewLoading: false, editOpen: true });
});
