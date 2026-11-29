import test from 'node:test';
import assert from 'node:assert/strict';

import { api } from './api.js';

function mockLocalStorage(token = '') {
  global.localStorage = {
    getItem(k) {
      if (k === 'token') return token;
      if (k === 'user') return '{}';
      return null;
    },
    setItem() {},
    removeItem() {}
  };
}

test('api.listNotes throws when not logged in', async () => {
  mockLocalStorage('');
  await assert.rejects(() => api.listNotes(), /未登录/);
});

test('api.listNotes uses /api/memos when logged in', async () => {
  mockLocalStorage('tkn');
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return {
      ok: true,
      json: async () => []
    };
  };
  const res = await api.listNotes();
  assert.deepEqual(res, []);
  assert.ok(calls[0].url.endsWith('/api/memos'));
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer tkn');
});

test('editing content does not reset title, pin or attachments', async () => {
  mockLocalStorage('tkn');
  let body;
  global.fetch = async (_, opts) => {
    body = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ id: 7, ...body }) };
  };
  await api.updateNote(7, { content: '保留 <Component> 和 Markdown', tags: ['工作'] });
  assert.deepEqual(body, { content: '保留 <Component> 和 Markdown', tags: ['工作'] });
});

test('listing older notes passes pagination and filters to the server', async () => {
  mockLocalStorage('tkn');
  let url;
  global.fetch = async (value) => {
    url = new URL(value, 'http://localhost');
    return { ok: true, json: async () => [] };
  };
  await api.listNotes({ limit: 50, offset: 50, q: '旅行', tag: '生活' });
  assert.equal(url.searchParams.get('offset'), '50');
  assert.equal(url.searchParams.get('limit'), '50');
  assert.equal(url.searchParams.get('q'), '旅行');
  assert.equal(url.searchParams.get('tag'), '生活');
  assert.equal(url.searchParams.get('tag_mode'), 'exact');
});

test('listing a tag preserves punctuation and whitespace as one exact tag name', async () => {
  mockLocalStorage('tkn');
  let url;
  global.fetch = async (value) => {
    url = new URL(value, 'http://localhost');
    return { ok: true, json: async () => [] };
  };
  await api.listNotes({ tag: 'a,b 中文 & +', q: 'keyword', offset: 50 });
  assert.equal(url.searchParams.get('tag'), 'a,b 中文 & +');
  assert.equal(url.searchParams.get('tag_mode'), 'exact');
  assert.equal(url.searchParams.get('q'), 'keyword');
  await api.listNotes();
  assert.equal(url.searchParams.has('tag_mode'), false);
});

test('import accepts an exported document and keeps text metadata without foreign IDs', async () => {
  mockLocalStorage('tkn');
  let body;
  global.fetch = async (_, opts) => {
    body = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ created: 1, failed: 0, total: 1 }) };
  };
  await api.importNotes({ notes: [{
    id: 99, user_id: 2, title: '', content: '  原文\n',
    tags: [{ id: 3, name: '工作' }, '想法'], pinned: true,
    created_at: '2020-01-01T01:00:00Z', updated_at: '2021-01-01T01:00:00Z',
    content_type: 'markdown', resource_ids: [4], notebook_ids: [5],
  }] });
  assert.deepEqual(body, { notes: [{
    title: '', content: '  原文\n', tags: ['工作', '想法'], pinned: true,
    created_at: '2020-01-01T01:00:00Z', updated_at: '2021-01-01T01:00:00Z',
    content_type: 'markdown',
  }] });
});

test('invalid or oversized imports fail before making any request', async () => {
  mockLocalStorage('tkn');
  global.fetch = async () => { throw new Error('unexpected network request'); };
  await assert.rejects(() => api.importNotes({ bad: [] }), /数组|notes/);
  await assert.rejects(() => api.importNotes([null]), /第 1 条/);
  await assert.rejects(() => api.importNotes([{ content: 3 }]), /第 1 条/);
  await assert.rejects(() => api.importNotes(Array.from({ length: 2001 }, () => ({ content: 'x' }))), /2000/);
});

test('explicit note metadata and notebook clears are sent without inventing other fields', async () => {
  mockLocalStorage('tkn');
  let body;
  global.fetch = async (_, opts) => { body = JSON.parse(opts.body); return {ok:true,json:async()=>body}; };
  await api.updateNote(7, {title:'标题', pinned:false, notebook_ids:[], resource_ids:[2]});
  assert.deepEqual(body, {title:'标题', pinned:false, notebook_ids:[], resource_ids:[2]});
});

test('private attachment download includes the bearer token and returns its bytes', async () => {
  mockLocalStorage('tkn');
  const blob = new Blob(['private data'], {type:'text/plain'});
  global.fetch = async (url, opts) => {
    assert.equal(url, '/api/resources/7/content');
    assert.equal(opts.headers.Authorization, 'Bearer tkn');
    return {ok:true,blob:async()=>blob};
  };
  assert.equal(await api.getResourceBlob(7), blob);
});

test('expired sessions clear stored auth and expose an HTTP status for recovery', async () => {
  const values = new Map([['token', 'expired'], ['user', '{"id":1}']]);
  global.localStorage = {getItem: (k) => values.get(k), removeItem: (k) => values.delete(k)};
  global.fetch = async () => ({ok:false,status:401,json:async()=>({error:'凭证已失效'})});
  await assert.rejects(() => api.getStats(), (e) => e.status === 401 && /失效/.test(e.message));
  assert.equal(values.has('token'), false);
  assert.equal(values.has('user'), false);
});
