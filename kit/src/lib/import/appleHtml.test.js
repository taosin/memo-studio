import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAppleHtml } from './appleHtml.js';

test('AppleScript body fragments become one note with heading, formatting and nested tags', () => {
  const result = parseAppleHtml('<div><h1>合成苹果笔记</h1></div><div>正文 <b>重点</b><br>第二行</div><div>#读书/笔记 #项目</div>', 'Apple/20251120 合成苹果笔记 [p42].html');
  assert.deepEqual(result, { notes: [{ path: 'Apple/20251120 合成苹果笔记 [p42].html', note: {
    title: '合成苹果笔记', content: '# 合成苹果笔记\n\n正文 **重点**\n第二行\n\n#读书/笔记 #项目',
    content_type: 'markdown', tags: ['读书/笔记', '项目']
  } }], issues: [] });
});

test('title metadata and filename fallbacks do not fabricate file timestamps', () => {
  const withTitle = parseAppleHtml('<html><head><title>A &amp; B</title></head><body><p>Content</p></body></html>', 'note.html');
  assert.equal(withTitle.notes[0].note.title, 'A & B');
  const fallback = parseAppleHtml('<div>没有标题的正文</div>', 'Folder/20251120 随记 [p5].html');
  assert.equal(fallback.notes[0].note.title, '20251120 随记 [p5]');
  assert.equal('created_at' in fallback.notes[0].note, false);
});

test('export navigation and executable HTML are removed from the imported body', () => {
  const result = parseAppleHtml('<title>标题</title><body><nav>首页</nav><header>工具栏</header><h1>正文标题</h1><p onclick="bad()">正文<script>bad()</script></p><aside>目录</aside><footer>版权</footer><a href="javascript:bad()">保留链接文字</a></body>', 'note.html');
  assert.equal(result.notes[0].note.title, '正文标题');
  assert.equal(result.notes[0].note.content, '# 正文标题\n\n正文\n\n保留链接文字');
});

test('list-only index pages are identified but a note named index retains real prose', () => {
  const index = parseAppleHtml('<h1>All Notes</h1><ul><li><a href="one.html">One</a></li><li><a href="two.html">Two</a></li></ul>', 'index.html');
  assert.equal(index.notes.length, 0);
  assert.match(index.issues[0].message, /目录|索引/);
  assert.equal(parseAppleHtml('<h1>Index</h1><p>This is an actual note.</p><a href="https://example.test">Reference</a>', 'index.html').notes.length, 1);
});

test('empty and media-only Apple exports explain why no note was imported', () => {
  for (const content of ['<title>Empty</title><p>&nbsp;</p>', '<title>Photo</title><object type="application/x-apple-msg-attachment" data="cid:photo"></object>']) {
    const result = parseAppleHtml(content, 'empty.html');
    assert.equal(result.notes.length, 0);
    assert.match(result.issues[0].message, /为空|附件|媒体/);
  }
  const mixed = parseAppleHtml('<h1>照片备注</h1><p>文字</p><img src="assets/photo.png">', 'photo.html');
  assert.equal(mixed.notes.length, 1);
  assert.match(mixed.issues[0].message, /附件.*未|未.*附件/);
  assert.doesNotMatch(mixed.notes[0].note.content, /photo\.png|<img/);
});

test('only recognized explicit date metadata is mapped and invalid dates are reported', () => {
  const result = parseAppleHtml('<head><meta name="created_at" content="2025-02-03T09:04:05+08:00"><meta name="updated_at" content="2025-02-30"><meta name="date" content="2025-01-01"></head><body><p>Content</p></body>', 'dates.html');
  assert.equal(result.notes[0].note.created_at, '2025-02-03T01:04:05.000Z');
  assert.equal('updated_at' in result.notes[0].note, false);
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0].message, /时间|日期/);
});

test('local metadata reports its timezone and code or fragment URLs are not tags', () => {
  const result = parseAppleHtml('<meta name="creation-date" content="2025-02-03 09:04:05"><p>#真实/标签 <code>#not-tag</code> https://example.test/#fragment</p>', 'local.html');
  assert.deepEqual(result.notes[0].note.tags, ['真实/标签']);
  assert.match(result.issues[0].message, /时区/);
});

test('deep or malformed input produces a file issue rather than breaking the whole batch', () => {
  const result = parseAppleHtml('<div>'.repeat(12000) + 'text' + '</div>'.repeat(12000), 'deep.html');
  assert.equal(result.notes.length, 0);
  assert.match(result.issues[0].message, /层级|嵌套/);
  assert.equal(parseAppleHtml('<p>未闭合<p>第二段', 'note.html').notes[0].note.content, '未闭合\n\n第二段');
});
