import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyWorkspaceHref, resolveTool, workspaceHref, workspaceAfterLogin } from './workspace.js';
import { api } from './api.js';

const url = (path) => new URL(path, 'http://localhost');

test('switching panes keeps the note filter and does not reopen a previous edit', () => {
  const previous = url('/?tag=%E5%B7%A5%E4%BD%9C%26A&note=42&tool=tags');
  const next = url(workspaceHref(previous, 'resources'));
  assert.equal(next.pathname, '/');
  assert.equal(next.searchParams.get('tag'), '工作&A');
  assert.equal(next.searchParams.get('tool'), 'resources');
  assert.equal(next.searchParams.has('note'), false);
  assert.equal(url(workspaceHref(next)).searchParams.get('tag'), '工作&A');
});

test('a legacy administrator bookmark resolves to a tool available only to administrators', () => {
  const href = legacyWorkspaceHref(url('/admin/users/'));
  assert.equal(href, '/?tool=users');
  const id = url(href).searchParams.get('tool');
  assert.equal(resolveTool(id, false), undefined);
  assert.equal(resolveTool(id, true).label, '用户管理');
  assert.equal(legacyWorkspaceHref(url('/login')), null);
});

test('successful writes refresh the opposite pane, failed writes and reads do not', async (t) => {
  let ok = true;
  t.mock.method(globalThis, 'fetch', async () => ({ok, status: ok ? 200 : 409, json: async () => ({})}));
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const events = [];
  Object.defineProperty(globalThis, 'window', {configurable: true, value: {dispatchEvent(event) { events.push(event.type); }}});
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {getItem: () => 'test-session'}});
  t.after(() => {
    for (const [key, descriptor] of [['window', oldWindow], ['localStorage', oldStorage]]) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await api.listNotes();
  await api.updateNote(3, { content: '更改正文' });
  await api.importNotes([{ content: '追加笔记' }]);
  await api.uploadResource(new Blob(['附件']));
  ok = false;
  await assert.rejects(api.deleteTag(1));
  await assert.rejects(api.uploadResource(new Blob(['附件'])));
  assert.deepEqual(events, ['memo-workspace-note-updated', 'memo-workspace-content-updated', 'memo-workspace-content-updated']);
});

test('signing in follows a bookmarked tool only when available to the account', () => {
  assert.equal(workspaceAfterLogin({}, '?tool=tags'), '/?tool=tags');
  assert.equal(workspaceAfterLogin({}, '?tool=users'), '/');
  assert.equal(workspaceAfterLogin({ must_change_password: true }, '?tool=tags'), '/?tool=profile');
  assert.equal(workspaceAfterLogin({}, '?tool=//example.org'), '/');
});
