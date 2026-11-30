import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { strToU8, zipSync } from 'fflate';
import { prepareFileImport } from './prepare.js';

test('mixed selections recognize four note formats across a ZIP, a Bear backup and a loose file', async () => {
  const bear = zipSync({
    '北极熊.textbundle/text.md': strToU8('# 熊掌记\n\n正文 #观察'),
    '北极熊.textbundle/info.json': strToU8('{"version":2,"type":"net.daringfireball.markdown"}'),
  });
  const mixed = zipSync({
    'Apple/第一条.md': strToU8('# 苹果备忘录\n\n来自备忘录的内容'),
    'flomo.html': strToU8('<div class="memo"><div class="time">2022-04-23T09:12:00Z</div><div class="content"><p>一次散步 #生活/观察</p></div></div>'),
    '笔记.bear2bk': bear,
    '损坏.zip': strToU8('invalid archive'),
  });
  const files = [new File([mixed], '混合备份.zip'), new File(['---\ntitle: Markdown\ntags: [Writing]\n---\n正文'], 'ordinary.md')];
  const { notes, issues } = await prepareFileImport(files);
  assert.equal(notes.length, 4);
  assert.ok(notes.find(({note}) => note.title === '苹果备忘录' && note.content.includes('来自备忘录')));
  assert.ok(notes.find(({note}) => note.title === 'Markdown' && note.tags.includes('Writing')));
  assert.ok(notes.find(({note}) => note.tags?.includes('观察') && note.content.includes('正文')));
  assert.ok(notes.find(({note}) => note.created_at === '2022-04-23T09:12:00.000Z' && note.tags?.includes('生活/观察')));
  assert.ok(issues.some((i) => i.path.includes('损坏')));
  assert.ok(!issues.some((i) => i.path.includes('info.json')));
});

test('JSON shares the API field mapping and a bad row or unrelated HTML does not discard valid notes', async () => {
  const json = { notes: [
    { title: '导出', content: '正文', tags: [{ id: 8, name: '归档' }], resource_ids: [1], pinned: true, user_id: 9 },
    { content: 3 }, { title: '坏日期', created_at: '2025-02-30' }, { title: '', content: '' },
  ] };
  const { notes, issues } = await prepareFileImport([new File([JSON.stringify(json)], 'export.json'), new File(['<p>Other page</p>'], 'other.html')]);
  assert.deepEqual(notes.map(({note}) => note), [{title:'导出', content:'正文', tags:['归档'], pinned:true}]);
  assert.equal(issues.length, 5);
  assert.ok(issues.some(({path, message}) => path === 'other.html' && message.includes('flomo')));
});
