import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotebookNotesLoader } from './notebookNotes.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('notebook pagination exposes the 51st note without losing the first page', async () => {
  const calls = [];
  const notes = Array.from({ length: 51 }, (_, i) => ({ id: i + 1 }));
  let state;
  const loader = createNotebookNotesLoader(async (id, limit, offset) => {
    calls.push({ id, limit, offset });
    return notes.slice(offset, offset + limit);
  }, (next) => { state = next; });
  await loader.select(7);
  assert.equal(state.items.length, 50);
  assert.equal(state.hasMore, true);
  await loader.more();
  assert.equal(state.items.length, 51);
  assert.equal(state.items[50].id, 51);
  assert.equal(state.hasMore, false);
  assert.deepEqual(calls, [{ id: 7, limit: 50, offset: 0 }, { id: 7, limit: 50, offset: 50 }]);
});

test('late notebook responses cannot replace a newer selection or reopen a closed list', async () => {
  const requests = [deferred(), deferred(), deferred()];
  let call = 0;
  let state;
  const loader = createNotebookNotesLoader(() => requests[call++].promise, (next) => { state = next; });
  const first = loader.select(1);
  const second = loader.select(2);
  requests[1].resolve([{ id: 20 }]);
  await second;
  requests[0].resolve([{ id: 10 }]);
  await first;
  assert.deepEqual(state.items, [{ id: 20 }]);
  const third = loader.select(3);
  await loader.select(null);
  requests[2].resolve([{ id: 30 }]);
  await third;
  assert.deepEqual(state.items, []);
  assert.equal(state.loading, false);
  assert.equal(state.hasMore, false);
});

test('failed next page preserves notes, retries the same offset, and prevents duplicate requests', async () => {
  let state;
  const next = deferred();
  const calls = [];
  const loader = createNotebookNotesLoader(async (id, limit, offset) => {
    calls.push(offset);
    if (offset === 0) return Array.from({ length: 50 }, (_, i) => ({ id: i + 1 }));
    if (calls.length === 2) return next.promise;
    return [{ id: 51 }];
  }, (value) => { state = value; });
  await loader.select(1);
  const pending = loader.more();
  await loader.more();
  assert.deepEqual(calls, [0, 50]);
  next.reject(new Error('network failed'));
  await pending;
  assert.equal(state.items.length, 50);
  assert.equal(state.error, 'network failed');
  assert.equal(state.hasMore, true);
  await loader.more();
  assert.deepEqual(calls, [0, 50, 50]);
  assert.equal(state.error, '');
  assert.equal(state.items.length, 51);
});

test('switching notebooks invalidates pending load-more errors and starts again at zero', async () => {
  const next = deferred();
  let state;
  let calls = 0;
  const loader = createNotebookNotesLoader(async (id, limit, offset) => {
    calls++;
    if (id === 2) return [{ id: 201 }];
    if (offset) return next.promise;
    return Array.from({ length: 50 }, (_, i) => ({ id: i + 1 }));
  }, (value) => { state = value; });
  await loader.select(1);
  const pending = loader.more();
  assert.equal(calls, 2);
  await loader.select(2);
  next.reject(new Error('old failure'));
  await pending;
  assert.deepEqual(state.items, [{ id: 201 }]);
  assert.equal(state.error, '');
  assert.equal(state.loading, false);
});
