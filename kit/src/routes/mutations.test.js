import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createNotebookNotesLoader } from '../lib/notebookNotes.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const pages = [
  { name: 'tags', create: 'createTag', update: 'updateTag', remove: 'deleteTag', list: 'listTags' },
  { name: 'notebooks', create: 'createNotebook', update: 'updateNotebook', remove: 'deleteNotebook', list: 'listNotebooks' },
];

function pageRuntime(config, handlers) {
  const source = readFileSync(new URL(`./${config.name}/+page.svelte`, import.meta.url), 'utf8')
    .split('<script>')[1].split('</script>')[0].replace(/^\s*import .*;$/gm, '');
  const context = vm.createContext({
    api: { [config.list]: async () => [{ id: 1, name: 'original' }, { id: 2, name: 'other' }], listNotebookNotes: async () => [], ...handlers },
    createNotebookNotesLoader, onMount() {}, onDestroy() {}, goto: async () => {},
    confirm: () => true, setTimeout: () => 0,
  });
  vm.runInContext(source, context);
  return {
    api: context.api,
    run: (code) => vm.runInContext(code, context),
    state: () => JSON.parse(vm.runInContext('JSON.stringify({newName,newColor,createOpen,editId,editName,editColor,toast})', context)),
  };
}

for (const config of pages) {
  test(`${config.name}: duplicate create and competing mutations send only one request; failure keeps the draft`, async () => {
    const pending = deferred();
    const calls = [];
    const page = pageRuntime(config, {
      [config.create]: (data) => { calls.push(['create', data]); return pending.promise; },
      [config.update]: async () => { calls.push(['update']); },
      [config.remove]: async () => { calls.push(['delete']); },
    });
    page.run('newName="draft"; newColor="#123456"; createOpen=true; editId=1; editName="edited";');
    const first = page.run(`${config.create}()`);
    const repeated = page.run(`${config.create}()`);
    const competingSave = page.run('saveEdit()');
    const competingDelete = page.run(`${config.remove}(2)`);
    assert.equal(calls.length, 1);
    pending.reject(new Error('temporary failure'));
    await Promise.all([first, repeated, competingSave, competingDelete]);
    assert.equal(page.state().newName, 'draft');
    assert.equal(page.state().newColor, '#123456');
    assert.equal(page.state().createOpen, true);
    page.api[config.create] = async () => { calls.push(['retry']); };
    await page.run(`${config.create}()`);
    assert.equal(calls.length, 2);
    assert.equal(page.state().createOpen, false);
    assert.equal(page.state().newName, '');
  });

  test(`${config.name}: pending save locks the edit target and failed saves remain retryable`, async () => {
    const pending = deferred();
    const calls = [];
    const page = pageRuntime(config, {
      [config.update]: (id, data) => { calls.push([id, data]); return pending.promise; },
    });
    page.run('openEdit({id:1,name:"edited",color:"#123456"})');
    const first = page.run('saveEdit()');
    const repeated = page.run('saveEdit()');
    page.run('cancelEdit(); openEdit({id:2,name:"other",color:"#000000"});');
    assert.equal(calls.length, 1);
    assert.equal(page.state().editId, 1);
    assert.equal(page.state().editName, 'edited');
    pending.reject(new Error('temporary failure'));
    await Promise.all([first, repeated]);
    assert.equal(page.state().editId, 1);
    assert.equal(page.state().editName, 'edited');
    page.api[config.update] = async (id, data) => { calls.push([id, data]); return { id, ...data }; };
    await page.run('saveEdit()');
    assert.equal(calls.length, 2);
    assert.equal(calls[1][0], 1);
    assert.equal(page.state().editId, null);
  });

  test(`${config.name}: duplicate delete commits once and does not clear another row's draft`, async () => {
    const pending = deferred();
    const calls = [];
    const page = pageRuntime(config, {
      [config.remove]: (id) => { calls.push(id); return pending.promise; },
    });
    page.run('openEdit({id:1,name:"unsaved",color:"#123456"})');
    const first = page.run(`${config.remove}(2)`);
    const repeated = page.run(`${config.remove}(2)`);
    page.run('openEdit({id:3,name:"new selection"})');
    assert.equal(calls.length, 1);
    assert.equal(page.state().editId, 1);
    pending.resolve();
    await Promise.all([first, repeated]);
    assert.equal(page.state().editId, 1);
    assert.equal(page.state().editName, 'unsaved');
  });
}
