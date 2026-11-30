import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlToMarkdown, parseFlomoHtml } from './flomo.js';

const memo = (content, time = '2025-02-03T09:04:05+08:00', extra = '') =>
  `<div class="memo"><div class="time">${time}</div><div class="content">${content}</div>${extra}</div>`;
const exported = (body) => `<!doctype html><html><head><title>flomo · 合成用户的笔记</title></head><body><div class="memos">${body}</div></body></html>`;

test('splits flomo memos without importing page chrome or losing nested tag names', () => {
  const result = parseFlomoHtml(exported(
    memo('<p>第一条 <strong>值得记住</strong></p><p>#读书/心理学 #项目_一 #读书/心理学</p>') +
    memo('<p>第二条<br>下一行</p>', '2025-02-04T12:00:00Z')
  ), '导出/笔记.html');

  assert.deepEqual(result, {
    notes: [
      { path: '导出/笔记.html#memo-1', note: {
        title: '', content: '第一条 **值得记住**\n\n#读书/心理学 #项目_一 #读书/心理学',
        content_type: 'markdown', tags: ['读书/心理学', '项目_一'],
        created_at: '2025-02-03T01:04:05.000Z'
      } },
      { path: '导出/笔记.html#memo-2', note: {
        title: '', content: '第二条\n下一行', content_type: 'markdown',
        created_at: '2025-02-04T12:00:00.000Z'
      } }
    ], issues: []
  });
});

test('recognizes the export structure without requiring a branded title', () => {
  const result = parseFlomoHtml(memo('<p>只有正文</p>'), 'notes.html');
  assert.equal(result.notes[0].note.content, '只有正文');
  assert.equal(parseFlomoHtml('<title>flomo review</title><article>A blog post</article>', 'blog.html'), null);
  assert.equal(parseFlomoHtml('<div class="content">A generic page</div>', 'notes.html'), null);
  assert.equal(parseFlomoHtml('<div class="memo">A generic CSS card</div>', 'notes.html'), null);
});

test('recognizes a legitimate empty export and does not import its header as a note', () => {
  assert.deepEqual(parseFlomoHtml(exported(''), 'empty.html'), { notes: [], issues: [] });
});

test('preserves local wall-clock export times and reports the local timezone assumption once', () => {
  const result = parseFlomoHtml(exported(
    memo('<p>A</p>', '2025-02-03 09:04:05') + memo('<p>B</p>', '2025-02-04 10:05:06')
  ), 'local.html');
  const date = new Date(result.notes[0].note.created_at);
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()], [2025, 1, 3, 9, 4, 5]);
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].path, 'local.html');
  assert.match(result.issues[0].message, /时区/);
});

test('invalid dates keep note text with a precise issue and no fabricated timestamps', () => {
  const result = parseFlomoHtml(exported(
    memo('<p>错误闰日</p>', '2025-02-29 12:00:00') +
    memo('<p>错误月份</p>', '2025-13-01T12:00:00Z') +
    memo('<p>没有日期</p>', '') +
    memo('<p>合法闰日</p>', '2024-02-29T12:00:00Z')
  ), 'dates.html');
  assert.equal(result.notes.length, 4);
  for (const entry of result.notes.slice(0, 3)) assert.equal('created_at' in entry.note, false);
  assert.equal(result.notes[3].note.created_at, '2024-02-29T12:00:00.000Z');
  assert.deepEqual(result.issues.map((issue) => issue.path), ['dates.html#memo-1', 'dates.html#memo-2', 'dates.html#memo-3']);
  assert.ok(result.issues.every((issue) => /时间/.test(issue.message)));
});

test('image-only memos are skipped explicitly while text memos report skipped media', () => {
  const result = parseFlomoHtml(exported(
    memo('<p></p>', undefined, '<div class="files"><img src="file/1.png"></div>') +
    memo('<p>保留文字 <img alt="图例" src="https://example.test/a.png"></p>') +
    memo('<p>音频备注</p>', undefined, '<div class="files"><audio src="file/voice.mp3"></audio></div>')
  ), 'media.html');
  assert.deepEqual(result.notes.map((entry) => entry.note.content), ['保留文字', '音频备注']);
  assert.equal(result.issues.length, 3);
  assert.match(result.issues[0].message, /跳过/);
  assert.ok(result.issues.every((issue) => /附件|媒体|图片/.test(issue.message)));
});

test('missing content and blank records are reported instead of becoming successful imports', () => {
  const result = parseFlomoHtml(exported(
    '<div class="memo"><div class="time">2025-01-01</div></div>' +
    memo('<p> &nbsp; </p>') + memo('<p>完整记录</p>')
  ), 'partial.html');
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].path, 'partial.html#memo-3');
  assert.deepEqual(result.issues.map((issue) => issue.path), ['partial.html#memo-1', 'partial.html#memo-2']);
});

test('nested memo-like markup in content does not create extra records', () => {
  const result = parseFlomoHtml(exported(memo('<div class="memo"><p>引用文字</p></div>')), 'nested.html');
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].note.content, '引用文字');
});

test('tag detection respects text boundaries, nested markup, and code or URL fragments', () => {
  const result = parseFlomoHtml(exported(memo('<p><span>#阅读/<b>书摘</b></span> #项目_一</p><p><code>#不是标签</code> https://example.test/#anchor C#语言</p>')), 'tags.html');
  assert.deepEqual(result.notes[0].note.tags, ['阅读/书摘', '项目_一']);
});

test('converts inline formatting, links and decoded entities without double-escaping', () => {
  assert.equal(htmlToMarkdown('<p>A &amp; B <strong>粗体</strong> <em>斜体</em><br>下一行</p><p><a href="https://example.test/?a=1&amp;b=2">A &amp; B</a> <code>x &lt; y</code></p>'),
    'A & B **粗体** *斜体*\n下一行\n\n[A & B](https://example.test/?a=1&b=2) `x < y`');
});

test('preserves ordered and nested lists plus paragraphs and preformatted lines', () => {
  assert.equal(htmlToMarkdown('<ul><li>一级<ul><li>子项</li></ul></li><li>第二项</li></ul><ol start="3"><li>第三项</li><li>第四项</li></ol><pre><code>a  b\n  c</code></pre>'),
    '- 一级\n  - 子项\n- 第二项\n\n3. 第三项\n4. 第四项\n\n```\na  b\n  c\n```');
  assert.equal(htmlToMarkdown('<h2>小标题</h2><blockquote><p>第一段</p><p>第二段</p></blockquote>'), '## 小标题\n\n> 第一段\n>\n> 第二段');
});

test('HTML is parsed as data and unsafe nodes, image fetches and link schemes are not emitted', () => {
  const result = htmlToMarkdown('<html><head><title>不要导入</title><style>body{color:red}</style></head><body><p onclick="evil()">安全<script>evil()</script></p><a href="java&#x73;cript:evil()">点此</a><a href="data:text/html,evil">数据</a><iframe src="https://example.test">框架</iframe><img src="https://example.test/private"><p><a href="https://example.test/a(b)?x=1&quot; onmouseover=&quot;evil()">正常链接</a></p></body></html>');
  assert.doesNotMatch(result, /evil\(\)|javascript:|data:|<script|<iframe|<img|不要导入|color:red|框架/);
  assert.match(result, /^安全/);
  assert.match(result, /点此数据/);
  assert.match(result, /\[正常链接\]\(https:\/\/example\.test\/a%28b%29\?x=1%22%20onmouseover=%22evil%28%29\)/);
});

test('malformed but parseable HTML keeps Unicode paragraphs', () => {
  assert.equal(htmlToMarkdown('<p>中文😀<p>第二段 &amp; café<br>尾行'), '中文😀\n\n第二段 & café\n尾行');
});

test('spaces inside inline formatting do not merge neighboring words', () => {
  assert.equal(htmlToMarkdown('<p>Hello<strong> bold </strong>world <em> italic </em>end</p>'), 'Hello **bold** world  *italic* end');
});

test('empty formatting and whitespace-only code do not turn blank memos into imports', () => {
  const result = parseFlomoHtml(exported(memo('<p><code> </code><strong> </strong></p>')), 'blank.html');
  assert.equal(result.notes.length, 0);
  assert.match(result.issues[0].message, /正文为空/);
});

test('deeply nested unsupported memos are reported without losing other records', () => {
  const nested = '<div>'.repeat(12000) + '过深' + '</div>'.repeat(12000);
  const result = parseFlomoHtml(exported(memo(nested) + memo('<p>正常记录</p>')), 'deep.html');
  assert.deepEqual(result.notes.map((row) => row.note.content), ['正常记录']);
  assert.equal(result.issues[0].path, 'deep.html#memo-1');
  assert.match(result.issues[0].message, /层级|嵌套/);
  assert.throws(() => htmlToMarkdown(nested), /层级|嵌套/);
});

test('code with many backtick runs does not exhaust the argument stack', () => {
  const content = 'a` '.repeat(150000);
  const output = htmlToMarkdown(`<pre>${content}</pre>`);
  assert.equal(output, `\`\`\`\n${content}\n\`\`\``);
});
