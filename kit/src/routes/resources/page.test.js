import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Execute the page's actual request handlers without requiring a browser DOM.
const source = readFileSync(new URL('./+page.svelte', import.meta.url), 'utf8')
  .split('<script>')[1].split('</script>')[0].replace(/^\s*import .*;$/gm, '');
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function resourcePage(api, pageSize = 20) {
  let mount;
  let destroy;
  const context = vm.createContext({
    api, getResourcePageSize: () => pageSize,
    onMount: (fn) => { mount = fn; }, onDestroy: (fn) => { destroy = fn; },
    goto: async () => {}, confirm: () => true,
    setTimeout: () => 0, URL,
  });
  vm.runInContext(source, context);
  return {
    async mount() { mount(); await tick(); },
    destroy,
    notify: () => vm.runInContext("refreshResources({ detail: { collection: 'resources' } })", context),
    load: (page) => vm.runInContext(`load(${page})`, context),
    async changePage(page) { vm.runInContext(`changePage(${page})`, context); await tick(); },
    retry: () => vm.runInContext('retryLoad()', context),
    delete: (id) => vm.runInContext(`deleteOne(${id})`, context),
    state: () => JSON.parse(vm.runInContext('JSON.stringify({ page, items, total, loading, error })', context)),
  };
}

test('a pending resource deletion updates the reopened panel without reloading the retired panel', async () => {
  const request = deferred();
  let listReads = 0;
  let rows = [{ id: 1 }];
  const api = {
    listResources: async () => { listReads++; return { items: rows, total: rows.length }; },
    deleteResource: () => request.promise,
  };
  const previous = resourcePage(api);
  await previous.mount();
  const deletion = previous.delete(1);
  previous.destroy();
  const current = resourcePage(api);
  await current.mount();
  rows = [];
  current.notify();
  request.resolve();
  await deletion;
  await tick();
  assert.equal(listReads, 3);
  assert.deepEqual(current.state().items, []);
});

test('failed resource page keeps displayed items and page, and retry requests the same offset', async () => {
  const next = deferred();
  const calls = [];
  const page = resourcePage({
    listResources: async (limit, offset) => {
      calls.push({ limit, offset });
      if (calls.length === 1) return { items: [{ id: 1 }], total: 15 };
      if (calls.length === 2) return next.promise;
      return { items: [{ id: 6 }], total: 15 };
    },
  }, 5);
  await page.mount();
  await page.changePage(1);
  assert.equal(page.state().page, 0, 'a pending page must not change the displayed page number');
  await page.changePage(2);
  assert.equal(calls.length, 2, 'another page click must not start a duplicate request while loading');
  next.reject(new Error('network failed'));
  await tick();
  assert.deepEqual(page.state(), { page: 0, items: [{ id: 1 }], total: 15, loading: false, error: 'network failed' });
  await page.retry();
  assert.deepEqual(calls, [{ limit: 5, offset: 0 }, { limit: 5, offset: 5 }, { limit: 5, offset: 5 }]);
  assert.deepEqual(page.state(), { page: 1, items: [{ id: 6 }], total: 15, loading: false, error: '' });
});

test('late resource page errors cannot replace a newer page or its retry state', async () => {
  const requests = [deferred(), deferred()];
  let call = 0;
  const page = resourcePage({ listResources: () => requests[call++].promise });
  const old = page.load(1);
  const latest = page.load(2);
  requests[1].resolve({ items: [{ id: 41 }], total: 60 });
  await latest;
  requests[0].reject(new Error('stale failure'));
  await old;
  assert.deepEqual(page.state(), { page: 2, items: [{ id: 41 }], total: 60, loading: false, error: '' });
  await page.retry();
  assert.equal(call, 2, 'a stale failure must not create a retry target');
});

test('late successful resource requests cannot overwrite newer data', async () => {
  const requests = [deferred(), deferred()];
  let call = 0;
  const page = resourcePage({ listResources: () => requests[call++].promise });
  const old = page.load(1);
  const latest = page.load(0);
  requests[1].resolve({ items: [{ id: 1 }], total: 60 });
  await latest;
  requests[0].resolve({ items: [{ id: 21 }], total: 60 });
  await old;
  assert.deepEqual(page.state(), { page: 0, items: [{ id: 1 }], total: 60, loading: false, error: '' });
});

test('deleting the final resource on the last page commits the clamped page only after it loads', async () => {
  const clamped = deferred();
  const offsets = [];
  let deleted = false;
  const page = resourcePage({
    deleteResource: async () => { deleted = true; },
    listResources: async (_, offset) => {
      offsets.push(offset);
      if (!deleted) return { items: [{ id: 41 }], total: 41 };
      if (offset === 40) return { items: [], total: 40 };
      return clamped.promise;
    },
  });
  await page.load(2);
  const deletion = page.delete(41);
  await tick();
  assert.equal(page.state().page, 2, 'clamping must not commit before the replacement page succeeds');
  assert.equal(page.state().total, 41);
  clamped.resolve({ items: [{ id: 21 }], total: 40 });
  await deletion;
  assert.deepEqual(offsets, [40, 40, 20]);
  assert.deepEqual(page.state(), { page: 1, items: [{ id: 21 }], total: 40, loading: false, error: '' });
});

test('failed clamp after deletion preserves the displayed page and retries the valid page', async () => {
  const offsets = [];
  let deleted = false;
  let failed = false;
  const page = resourcePage({
    deleteResource: async () => { deleted = true; },
    listResources: async (_, offset) => {
      offsets.push(offset);
      if (!deleted) return { items: [{ id: 41 }], total: 41 };
      if (offset === 40) return { items: [], total: 40 };
      if (!failed) { failed = true; throw new Error('clamp failed'); }
      return { items: [{ id: 21 }], total: 40 };
    },
  });
  await page.load(2);
  await page.delete(41);
  assert.deepEqual(page.state(), { page: 2, items: [{ id: 41 }], total: 41, loading: false, error: 'clamp failed' });
  await page.retry();
  assert.deepEqual(offsets, [40, 40, 20, 20]);
  assert.equal(page.state().page, 1);
  assert.equal(page.state().total, 40);
  assert.equal(page.state().error, '');
});
