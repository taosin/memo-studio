import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNoteFiles } from './noteFiles.js';
import { readImportFiles } from './archive.js';
import { strToU8, zipSync } from 'fflate';

const entry = (path, text) => ({ path, text });
const bundleInfo = (bear = {}, extra = {}) => JSON.stringify({
  version: 2, type: 'net.daringfireball.markdown', creatorIdentifier: 'net.shinyfrog.bear',
  'net.shinyfrog.bear': { version: '2.0', ...bear }, ...extra,
});

test('Apple Markdown preserves exact multilingual body and uses the exported heading as title', () => {
  const text = '# 旅行计划 🌸\r\n\r\n  保留空格 & <原文>\r\n#旅行 #日本語\r\n';
  const result = parseNoteFiles([entry('Apple Notes/旅行.md', '\uFEFF' + text)], 'apple');
  assert.deepEqual(result.notes, [{ path: 'Apple Notes/旅行.md', note: {
    title: '旅行计划 🌸', content: text, tags: ['旅行', '日本語'], content_type: 'markdown',
  } }]);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.consumedPaths, ['Apple Notes/旅行.md']);
});

test('all supported Markdown suffixes and plain text work without assuming dates from file names', () => {
  const result = parseNoteFiles(['md', 'markdown', 'mdown', 'mkdn', 'mkd', 'txt'].map(ext => entry(`2024-01-02.笔记.${ext}`, '第一行\n第二行')));
  assert.equal(result.notes.length, 6);
  for (const { note } of result.notes) {
    assert.equal(note.title, '2024-01-02.笔记');
    assert.equal(note.content, '第一行\n第二行');
    assert.equal(note.created_at, undefined);
  }
});

test('YAML supports quoted commas, block tags, Unicode, and explicit timezone dates', () => {
  const result = parseNoteFiles([entry('note.md', '---\ntitle: "计划: A,B"\ntags:\n  - "A,B"\n  - "#项目/中文"\n  - "two words"\ncreated: 2024-03-04T10:20:30+08:00\nupdated_at: "2024-03-05T12:00:00Z"\n---\n\n正文 #补充\n')]);
  assert.deepEqual(result.notes[0].note, {
    title: '计划: A,B', content: '\n正文 #补充\n', tags: ['A,B', '项目/中文', 'two words', '补充'],
    created_at: '2024-03-04T02:20:30.000Z', updated_at: '2024-03-05T12:00:00.000Z', content_type: 'markdown',
  });
  assert.deepEqual(result.issues, []);
});

test('YAML flow arrays and multiline titles parse without splitting a tag containing spaces or commas', () => {
  const result = parseNoteFiles([entry('note.md', '---\ntitle: >-\n  第一行\n  第二行\ntags: ["one, two", "two words", "one, two"]\n---\n正文')]);
  assert.equal(result.notes[0].note.title, '第一行 第二行');
  assert.deepEqual(result.notes[0].note.tags, ['one, two', 'two words']);
});

test('invalid, ambiguous, or unsupported front matter stays in the body rather than disappearing', () => {
  const documents = [
    '---\ntitle: [broken\n---\n正文',
    '---\ntitle: first\ntitle: second\n---\n正文',
    '---\ntitle: keep\nauthor: 作者\n---\n正文',
    '---\ntags: &tags [a]\nother: *tags\n---\n正文',
    '---\ncreated: 2024-02-30T00:00:00Z\n---\n正文',
    '---\ntags: [okay, {not: a-tag}]\n---\n正文',
    '---\ntitle: not closed\n正文',
  ];
  for (const text of documents) {
    const result = parseNoteFiles([entry('note.md', text)]);
    assert.equal(result.notes.length, 1);
    assert.equal(result.notes[0].note.content, text);
    assert.ok(result.issues.length > 0);
    assert.equal(result.notes[0].note.created_at, undefined);
  }
});

test('date-only and timezone-free metadata are explicitly reported and calendar invalid dates are omitted', () => {
  const result = parseNoteFiles([entry('date.md', '---\ncreated: 2024-03-04\nupdated: 2024-03-05 10:20:30\n---\n正文')]);
  assert.equal(result.notes[0].note.created_at, new Date(2024, 2, 4).toISOString());
  assert.equal(result.notes[0].note.updated_at, new Date(2024, 2, 5, 10, 20, 30).toISOString());
  assert.ok(result.issues.some(i => /时区/.test(i.message)));
});

test('Bear multi-word, nested and escaped tags are distinguished from headings, links, and code', () => {
  const text = '# Heading\n#旅行/日本 #two words# #school projects/biology 101# #2024#\n\\#escaped `#inline` https://example.test/#fragment\n```md\n#fenced\n```\n    #indented\n[link](#anchor)\n';
  const result = parseNoteFiles([entry('Bear.md', text)], 'bear');
  assert.deepEqual(result.notes[0].note.tags, ['旅行/日本', 'two words', 'school projects/biology 101', '2024']);
  assert.equal(result.notes[0].note.content, text);
});

test('nested TextBundle reads exactly one note, companion metadata and inline tags', () => {
  const result = parseNoteFiles([
    entry('Backup/工作/Meeting.textbundle/info.json', bundleInfo({ creationDate: '2023-01-02T03:04:05Z', modificationDate: '2023-02-03T04:05:06Z', 'bear-note-unique-identifier': 'UUID-1' })),
    entry('Backup/工作/Meeting.textbundle/text.markdown', '# 会议\n正文 #项目/会议'),
  ]);
  assert.equal(result.notes.length, 1);
  assert.deepEqual(result.notes[0].note, {
    title: '会议', content: '# 会议\n正文 #项目/会议', tags: ['项目/会议'], content_type: 'markdown',
    created_at: '2023-01-02T03:04:05.000Z', updated_at: '2023-02-03T04:05:06.000Z',
  });
  assert.equal(result.notes[0].note.id, undefined);
  assert.equal(result.consumedPaths.length, 2);
  assert.deepEqual(result.issues, []);
});

test('TextBundle asset text is never imported as a note and local attachment links remain with a warning', () => {
  const text = '# Note\n![photo](assets/photo.png)\n[PDF](assets/a%20file.pdf)\n![[sketch.png]]';
  const result = parseNoteFiles([
    entry('Note.textbundle/text.md', text), entry('Note.textbundle/info.json', bundleInfo()),
    entry('Note.textbundle/assets/readme.md', '# Attachment, not a note'),
    entry('Note.textbundle/assets/extra.textbundle/text.md', 'Nested attachment, not a note'),
  ]);
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].note.content, text);
  assert.equal(result.consumedPaths.length, 4);
  assert.ok(result.issues.some(i => /附件/.test(i.message)));
});

test('V1 bundles without application metadata work, and missing info is recoverable with an issue', () => {
  const result = parseNoteFiles([
    entry('Old.textbundle/info.json', '{"version":1}'), entry('Old.textbundle/text.markdown', '老笔记'),
    entry('Missing.textbundle/text.md', '# 缺少元数据\n正文'),
  ], 'bear');
  assert.equal(result.notes.length, 2);
  assert.equal(result.notes[0].note.title, 'Old');
  assert.ok(result.issues.some(i => i.path === 'Missing.textbundle/text.md' && /info.json/.test(i.message)));
});

test('trashed or encrypted Bear bundles are skipped and archived content is explicitly identified', () => {
  const entries = ['trashed', 'encrypted', 'archived'].flatMap(flag => [
    entry(`${flag}.textbundle/info.json`, bundleInfo({ [flag]: 1 })),
    entry(`${flag}.textbundle/text.md`, flag === 'encrypted' ? '' : '# '+flag),
  ]);
  const result = parseNoteFiles(entries);
  assert.deepEqual(result.notes.map(n => n.note.title), ['archived']);
  assert.equal(result.consumedPaths.length, 6);
  assert.ok(result.issues.some(i => /回收站/.test(i.message)));
  assert.ok(result.issues.some(i => /加密/.test(i.message)));
  assert.ok(result.issues.some(i => /归档/.test(i.message)));
});

test('unsupported, malformed or ambiguous bundle metadata never silently creates a note', () => {
  for (const info of ['broken JSON', bundleInfo({}, { version: 9 }), bundleInfo({}, { type: 'com.example.fountain' })]) {
    const result = parseNoteFiles([entry('Bad.textbundle/info.json', info), entry('Bad.textbundle/text.md', '# Text')]);
    assert.equal(result.notes.length, 0);
    assert.ok(result.issues.length);
  }
  const duplicate = parseNoteFiles([entry('Both.textbundle/info.json', bundleInfo()), entry('Both.textbundle/text.md', 'one'), entry('Both.textbundle/text.txt', 'two')]);
  assert.equal(duplicate.notes.length, 0);
  assert.ok(duplicate.issues.some(i => /多个/.test(i.message)));
});

test('source metadata cannot assign foreign identifiers, relations or overwrite the Markdown body', () => {
  const result = parseNoteFiles([
    entry('N.textbundle/info.json', bundleInfo({ title: '源标题', tags: ['A,B'], id: 1, user_id: 2, resource_ids: [3], content: 'override' })),
    entry('N.textbundle/text.md', '---\ntitle: 前置信息优先\n---\n真实正文'),
  ]);
  assert.deepEqual(result.notes[0].note, { title: '前置信息优先', content: '真实正文', tags: ['A,B'], content_type: 'markdown' });
});

test('local references, reference-style images and app links are reported without rewriting or fetching', () => {
  const content = '[other](../other.md)\n![diagram][d]\n[d]: assets/图.png\n[[另一个笔记]]\n[Bear](bear://x-callback-url/open-note?id=private)';
  const result = parseNoteFiles([entry('note.md', content)]);
  assert.equal(result.notes[0].note.content, content);
  assert.ok(result.issues.some(i => /附件|相对链接/.test(i.message)));
  assert.ok(result.issues.some(i => /笔记链接/.test(i.message)));
});

test('generic JSON, HTML, archives and binary files stay unconsumed for other parsers', () => {
  const paths = ['data.json', 'info.json', 'index.html', 'apple.html', 'all.bear2bk', 'archive.zip', 'image.png', 'note.pdf'];
  const result = parseNoteFiles(paths.map(path => entry(path, 'not note text')));
  assert.deepEqual(result, { notes: [], issues: [], consumedPaths: [] });
});

test('unsafe paths, binary-looking text and duplicate normalized paths are handled explicitly', () => {
  const result = parseNoteFiles([
    entry('../escape.md', 'no'), entry('/absolute.md', 'no'), entry('C:\\absolute.md', 'no'),
    entry('null.md', 'data\0bytes'), entry('./same.md', 'first'), entry('same.md', 'second'),
  ]);
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].note.content, 'first');
  assert.equal(result.notes[0].path, './same.md');
  assert.ok(result.issues.length >= 5);
});

test('empty files are skipped but explicit title-only Markdown metadata can produce a note', () => {
  const result = parseNoteFiles([entry('empty.md', ' \n'), entry('title.md', '---\ntitle: 只有标题\n---\n')]);
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].note.title, '只有标题');
  assert.equal(result.notes[0].note.content, '');
  assert.ok(result.issues.some(i => i.path === 'empty.md'));
});

test('link and image examples inside code do not produce attachment warnings', () => {
  const content = '# Syntax\n`![sample](assets/example.png)`\n```md\n[[Some note]]\n[link](../other.md)\n![sample](assets/photo.png)\n```';
  const result = parseNoteFiles([entry('syntax.md', content)]);
  assert.deepEqual(result.issues, []);
  assert.equal(result.notes[0].note.content, content);
});

test('invalid or backend-incompatible dates never reach the import request', () => {
  for (const date of ['2024-13-01', '2024-01-01T24:01:00Z', '2024-01-01T00:00:00+24:00', '0001-01-01T00:00:00Z', '9999-12-31T23:00:00-02:00', '1700000000']) {
    const result = parseNoteFiles([entry('date.md', `---\ncreated_at: ${date}\n---\n正文`)]);
    assert.equal(result.notes[0].note.created_at, undefined, date);
    assert.ok(result.issues.length, date);
  }
});

test('duplicate Bear source identifiers are warned about without silently removing versions', () => {
  const result = parseNoteFiles(['A', 'B'].flatMap(name => [
    entry(`${name}.textbundle/info.json`, bundleInfo({ 'bear-note-unique-identifier': 'same-source-id' })),
    entry(`${name}.textbundle/text.md`, `# ${name}\n${name} 的版本`),
  ]));
  assert.equal(result.notes.length, 2);
  assert.ok(result.issues.some(i => /相同 Bear 标识/.test(i.message)));
});

test('oversized text is explicitly skipped without truncating an imported note', () => {
  const result = parseNoteFiles([entry('large.md', 'a'.repeat(8 * 1024 * 1024 + 1))]);
  assert.equal(result.notes.length, 0);
  assert.ok(result.issues.some(i => /过大/.test(i.message)));
});

test('direct TextPack and native Bear container roots retain companion metadata', () => {
  for (const prefix of ['one.textpack/', 'one.textpack[2]/', 'nested.zip/A.bear/', 'B.bearnote/']) {
    const result = parseNoteFiles([
      entry(prefix + 'info.json', bundleInfo({ title: '原始标题', creationDate: '2024-01-01T00:00:00Z' })),
      entry(prefix + 'text.md', '正文'),
    ]);
    assert.equal(result.notes.length, 1, prefix);
    assert.equal(result.notes[0].note.title, '原始标题', prefix);
    assert.equal(result.notes[0].note.created_at, '2024-01-01T00:00:00.000Z', prefix);
    assert.equal(result.consumedPaths.length, 2, prefix);
  }
});

test('expanded root packages are recognized only by affirmative TextBundle metadata', () => {
  const recognized = parseNoteFiles([entry('info.json', bundleInfo({ creationDate: '2024-02-03T04:05:06Z' })), entry('text.markdown', '# Root')]);
  assert.equal(recognized.notes[0].note.created_at, '2024-02-03T04:05:06.000Z');
  assert.deepEqual(recognized.consumedPaths, ['info.json', 'text.markdown']);
  const generic = parseNoteFiles([entry('info.json', '{"version":2,"title":"Generic data"}'), entry('text.md', '# Real Markdown')]);
  assert.deepEqual(generic.consumedPaths, ['text.md']);
  assert.equal(generic.notes[0].note.title, 'Real Markdown');
});

test('extensionless Bear note text needs a recognized container and remains plain source content', () => {
  const result = parseNoteFiles([
    entry('old.bear/info.json', bundleInfo()), entry('old.bear/text', '# Legacy\n正文'),
    entry('unrelated/content', 'Do not guess this is a note'),
  ]);
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].note.title, 'Legacy');
  assert.ok(!result.consumedPaths.includes('unrelated/content'));
});

test('actual root and nested ZIP payloads pass from bounded reader to parser with dates and flags', async () => {
  const zipped = values => zipSync(Object.fromEntries(Object.entries(values).map(([path, value]) => [path, typeof value === 'string' ? strToU8(value) : value])));
  const root = zipped({ 'text.md': '# Direct', 'info.json': bundleInfo({ creationDate: '2024-06-01T10:00:00+08:00' }) });
  const trashed = zipped({ 'text.md': '# Deleted', 'info.json': bundleInfo({ trashed: true }) });
  const backup = zipped({
    'Inner.bearnote': root,
    'Trash.bear': trashed,
    'Other.textbundle/text.markdown': '# Other',
    'Other.textbundle/info.json': bundleInfo(),
  });
  const read = await readImportFiles([new File([root], 'direct.textpack'), new File([backup], 'all.bear2bk')]);
  const result = parseNoteFiles(read.entries, 'bear');
  assert.deepEqual(read.issues, []);
  assert.equal(result.notes.length, 3);
  assert.deepEqual(result.notes.map(n => n.note.title), ['Direct', 'Direct', 'Other']);
  assert.equal(result.notes[0].note.created_at, '2024-06-01T02:00:00.000Z');
  assert.equal(result.notes[1].note.created_at, result.notes[0].note.created_at);
  assert.ok(result.issues.some(i => /回收站/.test(i.message)));
  assert.equal(result.consumedPaths.length, read.entries.length);
});
