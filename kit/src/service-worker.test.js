import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const origin = 'https://memo.test';
const asset = '/_app/immutable/app.hash.js';
const source = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8').replace(/^import .*;\s*$/gm, '');
const key = (request) => new URL(typeof request === 'string' ? request : request.url, origin).href;

function worker({ version = 'release-one', data = new Map() } = {}) {
  const handlers = {};
  let network = async (request) => new Response(key(request).endsWith('.js') ? 'old asset' : 'old page');
  let requests = 0;
  const fetch = (...args) => { requests++; return network(...args); };
  const caches = {
    async keys() { return [...data.keys()]; },
    async delete(name) { return data.delete(name); },
    async open(name) {
      if (!data.has(name)) data.set(name, new Map());
      const entries = data.get(name);
      return {
        async match(request) { return entries.get(key(request))?.clone(); },
        async put(request, response) { entries.set(key(request), response.clone()); },
        async addAll(paths) {
          for (const path of paths) entries.set(key(path), (await fetch(path)).clone());
        },
      };
    },
  };
  const self = {
    addEventListener(name, callback) { handlers[name] = callback; },
    skipWaiting: async () => {}, clients: { claim: async () => {} },
  };
  vm.runInNewContext(source, { build: [asset], files: ['/favicon.png'], version, self, location: { origin }, caches, fetch, URL, Response, console });
  return {
    data,
    requests: () => requests,
    network(value) { network = value; },
    async lifecycle(name) {
      let work;
      handlers[name]({ waitUntil(promise) { work = promise; } });
      await work;
    },
    request(path, mode = 'navigate', method = 'GET') {
      let response;
      handlers.fetch({ request: { url: new URL(path, origin).href, mode, method }, respondWith(value) { response = value; } });
      return response;
    },
  };
}

test('online navigation receives fresh HTML even when an older page is cached', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  sw.network(async () => new Response('new page'));
  assert.equal(await (await sw.request('/')).text(), 'new page');
});

test('each build gets a fresh cache and activation preserves other applications', async () => {
  const data = new Map([['unrelated-app-cache', new Map()]]);
  const first = worker({ version: 'release-one', data });
  await first.lifecycle('install');
  const firstNames = [...data.keys()].filter((name) => name !== 'unrelated-app-cache');
  const second = worker({ version: 'release-two', data });
  await second.lifecycle('install');
  assert.equal(data.size, 3, 'the next build must not reuse the previous build cache');
  await second.lifecycle('activate');
  assert.equal(data.has('unrelated-app-cache'), true);
  assert.equal(data.has(firstNames[0]), false);
  assert.equal(data.size, 2);
});

test('offline fallback serves HTML only for navigation, never a missing JavaScript asset', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  for (const entries of sw.data.values()) entries.delete(key(asset));
  sw.network(async () => { throw new Error('offline'); });
  assert.equal(await (await sw.request('/notebooks')).text(), 'old page');
  await assert.rejects(sw.request(asset, 'cors'), /offline/);
});

test('built immutable assets can be read from cache without a network roundtrip', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  const before = sw.requests();
  sw.network(async () => new Response('unexpected replacement'));
  assert.equal(await (await sw.request(asset, 'cors')).text(), 'old asset');
  assert.equal(sw.requests(), before);
});

test('API, uploads, health, cross-origin and mutation requests bypass the worker', async () => {
  const sw = worker();
  await sw.lifecycle('install');
  const before = sw.requests();
  for (const path of ['/api', '/api/memos', '/uploads/a.png', '/health', '/health/detail', 'https://other.test/']) {
    assert.equal(sw.request(path), undefined, path);
  }
  assert.equal(sw.request('/', 'cors', 'POST'), undefined);
  assert.equal(sw.requests(), before);
});
