import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import { readImportFiles, IMPORT_LIMITS } from './archive.js';

const file = (name, data, relativePath) => {
  const result = new File([data], name);
  if (relativePath) Object.defineProperty(result, 'webkitRelativePath', { value: relativePath });
  return result;
};
const zipped = (entries, level = 6) => zipSync(Object.fromEntries(
  Object.entries(entries).map(([name, text]) => [name, typeof text === 'string' ? strToU8(text) : text]),
), { level });
const u16 = (data, offset) => new DataView(data.buffer, data.byteOffset).getUint16(offset, true);
const u32 = (data, offset) => new DataView(data.buffer, data.byteOffset).getUint32(offset, true);
const set16 = (data, offset, value) => new DataView(data.buffer, data.byteOffset).setUint16(offset, value, true);
const set32 = (data, offset, value) => new DataView(data.buffer, data.byteOffset).setUint32(offset, value, true);
const central = (data) => u32(data, data.length - 6);
const issue = (result, path, message) => assert.ok(result.issues.some((row) => row.path === path && message.test(row.message)), JSON.stringify(result.issues));

test('reads multiple UTF-8 text formats and directory picker paths without changing whitespace', async () => {
  const extensions = ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'txt', 'html', 'htm', 'json'];
  const files = extensions.map((ext) => file(`笔记.${ext}`, '  中文 😀\n\t正文  '));
  files.push(file('text.md', '# Bundle', 'Notes.textbundle/text.md'));
  files.push(file('info.json', '{"version":2}', 'Notes.textbundle/info.json'));
  const result = await readImportFiles(files);
  assert.equal(result.issues.length, 0);
  assert.equal(result.entries.length, 12);
  assert.equal(result.entries[0].text, '  中文 😀\n\t正文  ');
  assert.equal(result.entries[10].path, 'Notes.textbundle/text.md');
  assert.equal(result.entries[11].path, 'Notes.textbundle/info.json');
});

test('keeps archive folders and distinct prefixes for same-name archives and input text', async () => {
  const result = await readImportFiles([
    file('export.zip', zipped({ 'one/note.md': 'first', 'two/note.md': 'second' })),
    file('export.zip', zipped({ 'one/note.md': 'third' })),
    file('note.md', 'standalone'),
  ]);
  assert.deepEqual(result.entries, [
    { path: 'export.zip/one/note.md', text: 'first' },
    { path: 'export.zip/two/note.md', text: 'second' },
    { path: 'export.zip[2]/one/note.md', text: 'third' },
    { path: 'note.md', text: 'standalone' },
  ]);
  assert.equal(result.issues.length, 0);
});

test('opens Bear backups, textpacks and nested native note bundles, preserving info.json', async () => {
  const note = zipped({ 'text.md': '# Hello', 'info.json': '{"type":"net.daringfireball.markdown"}' });
  const result = await readImportFiles([
    file('backup.bear2bk', zipped({ 'A.textbundle/text.md': 'A', 'B.bear': note, 'C/content': 'C' })),
    file('one.textpack', note), file('two.textbundle', note), file('empty.textbundle', 'not a ZIP'),
  ]);
  assert.ok(result.entries.some((row) => row.path === 'backup.bear2bk/B.bear/text.md' && row.text === '# Hello'));
  assert.ok(result.entries.some((row) => row.path === 'backup.bear2bk/C/content' && row.text === 'C'));
  assert.ok(result.entries.some((row) => row.path === 'one.textpack/info.json'));
  assert.ok(result.entries.some((row) => row.path === 'two.textbundle/text.md'));
  issue(result, 'empty.textbundle', /目录|压缩/);
});

test('skips attachments without reading their compressed payload and explains junk files', async () => {
  const bytes = zipped({ 'photo.jpg': new Uint8Array(200000).fill(17), 'note.md': 'keep', '__MACOSX/._note.md': 'junk', '.DS_Store': 'junk' }, 0);
  const firstStart = 30 + u16(bytes, 26) + u16(bytes, 28);
  const firstEnd = firstStart + 200000;
  const source = file('photos.zip', bytes);
  const originalSlice = source.slice.bind(source);
  source.slice = (start, end) => {
    assert.ok(end <= firstStart || start >= firstEnd, `read attachment bytes ${start}..${end}`);
    return originalSlice(start, end);
  };
  const result = await readImportFiles([source]);
  assert.deepEqual(result.entries, [{ path: 'photos.zip/note.md', text: 'keep' }]);
  issue(result, 'photos.zip/photo.jpg', /附件|不支持/);
  issue(result, 'photos.zip/__MACOSX/._note.md', /系统|元数据/);
  issue(result, 'photos.zip/.DS_Store', /系统|元数据/);
});

test('rejects traversal and canonical duplicate paths while preserving the first note', async () => {
  const result = await readImportFiles([
    file('unsafe.zip', zipped({ '../escape.md': 'no', '/absolute.md': 'no', 'C:\\escape.md': 'no', 'a/../b.md': 'no', 'safe.md': 'yes', './safe.md': 'duplicate', 'café.md': 'accent', 'cafe\u0301.md': 'duplicate' })),
    file('same.md', 'first'), file('same.md', 'second'),
  ]);
  assert.deepEqual(result.entries.map((row) => row.text), ['yes', 'accent', 'first']);
  assert.equal(result.issues.filter((row) => /路径/.test(row.message) && !/重复/.test(row.message)).length, 4);
  assert.equal(result.issues.filter((row) => /重复/.test(row.message)).length, 3);
});

test('supports ZIP data descriptors and catches repeated members', async () => {
  const parts = [];
  const zip = new Zip((error, chunk) => { assert.ifError(error); parts.push(chunk); });
  for (const text of ['first', 'second']) {
    const member = new ZipPassThrough('same.md'); zip.add(member); member.push(strToU8(text), true);
  }
  zip.end();
  const result = await readImportFiles([file('stream.zip', new Blob(parts))]);
  assert.deepEqual(result.entries, [{ path: 'stream.zip/same.md', text: 'first' }]);
  issue(result, 'stream.zip/same.md', /重复/);
});

test('invalid UTF-8, binary data and unreadable files do not hide valid siblings', async () => {
  const bad = file('unreadable.md', 'bad');
  bad.slice = () => ({ arrayBuffer: async () => { throw new Error('private browser detail'); } });
  const result = await readImportFiles([
    file('utf.md', new Uint8Array([0xc3, 0x28])), file('binary.txt', 'a\0b'), bad,
    file('valid.md', '\ufeff正文'), file('image.png', 'no'),
  ]);
  assert.deepEqual(result.entries, [{ path: 'valid.md', text: '正文' }]);
  issue(result, 'utf.md', /UTF-8/);
  issue(result, 'binary.txt', /二进制/);
  issue(result, 'unreadable.md', /读取/);
  assert.ok(!JSON.stringify(result).includes('private browser detail'));
});

test('malformed, encrypted, unsupported and corrupt members are reported individually', async () => {
  const brokenCRC = zipped({ 'bad.md': 'corrupt', 'good.md': 'ok' }, 0);
  brokenCRC[30 + u16(brokenCRC, 26)] ^= 1;
  const encrypted = zipped({ 'secret.md': 'no' });
  set16(encrypted, 6, u16(encrypted, 6) | 1); set16(encrypted, central(encrypted) + 8, u16(encrypted, central(encrypted) + 8) | 1);
  const unsupported = zipped({ 'odd.md': 'no' });
  set16(unsupported, 8, 99); set16(unsupported, central(unsupported) + 10, 99);
  const mismatched = zipped({ 'mismatch.md': 'no' }); mismatched[30] = 88;
  const result = await readImportFiles([
    file('corrupt.zip', brokenCRC), file('encrypted.zip', encrypted), file('method.zip', unsupported),
    file('mismatch.zip', mismatched), file('truncated.zip', zipped({ 'a.md': 'no' }).slice(0, -4)),
  ]);
  assert.deepEqual(result.entries, [{ path: 'corrupt.zip/good.md', text: 'ok' }]);
  issue(result, 'corrupt.zip/bad.md', /校验|损坏/);
  issue(result, 'encrypted.zip/secret.md', /加密/);
  issue(result, 'method.zip/odd.md', /压缩方式/);
  issue(result, 'mismatch.zip/mismatch.md', /损坏/);
  issue(result, 'truncated.zip', /损坏/);
});

test('enforces source and declared text limits before reading payloads', async () => {
  let reads = 0;
  const oversized = { name: 'large.zip', size: IMPORT_LIMITS.sourceFileBytes + 1, slice() { reads++; throw Error('must not read'); } };
  const oversizedText = { name: 'large.md', size: IMPORT_LIMITS.textFileBytes + 1, slice() { reads++; throw Error('must not read'); } };
  const bytes = zipped({ 'large.md': 'small', 'ok.md': 'ok' });
  set32(bytes, central(bytes) + 24, IMPORT_LIMITS.textFileBytes + 1);
  const result = await readImportFiles([oversized, oversizedText, file('declared.zip', bytes)]);
  assert.equal(reads, 0);
  assert.deepEqual(result.entries, [{ path: 'declared.zip/ok.md', text: 'ok' }]);
  issue(result, 'large.zip', /100 MiB/);
  issue(result, 'large.md', /8 MiB/);
  issue(result, 'declared.zip/large.md', /8 MiB/);
});

test('actual inflation cannot evade the per-file limit by lying about its declared size', async () => {
  const bytes = zipped({ 'bomb.md': new Uint8Array(IMPORT_LIMITS.textFileBytes + 1).fill(65), 'ok.md': 'ok' });
  set32(bytes, central(bytes) + 24, 1); set32(bytes, 22, 1);
  const result = await readImportFiles([file('bomb.zip', bytes)]);
  assert.deepEqual(result.entries, [{ path: 'bomb.zip/ok.md', text: 'ok' }]);
  issue(result, 'bomb.zip/bomb.md', /大小|8 MiB|损坏/);
});

test('limits retained text bytes across files and reports the first file beyond 2000 notes', async () => {
  const texts = Object.fromEntries(Array.from({ length: IMPORT_LIMITS.textEntries + 1 }, (_, index) => [`${index}.md`, 'ok']));
  texts['bundle/info.json'] = '{"version":2}';
  const countResult = await readImportFiles([file('many.zip', zipped(texts))]);
  assert.equal(countResult.entries.length, IMPORT_LIMITS.textEntries + 1);
  issue(countResult, `many.zip/${IMPORT_LIMITS.textEntries}.md`, /2000/);
  assert.ok(countResult.entries.some((row) => row.path === 'many.zip/bundle/info.json'));
  const chunk = new Uint8Array(IMPORT_LIMITS.textFileBytes).fill(65);
  const totalResult = await readImportFiles(Array.from({ length: 5 }, (_, index) => file(`${index}.md`, chunk)));
  assert.equal(totalResult.entries.length, 4);
  issue(totalResult, '4.md', /32 MiB/);
});

test('allows three archive levels and reports deeper nesting without losing sibling notes', async () => {
  let bytes = zipped({ 'note.md': 'too deep' });
  for (let depth = 3; depth >= 1; depth--) bytes = zipped({ [`level${depth + 1}.zip`]: bytes, [`level${depth}.md`]: `level${depth}` });
  const result = await readImportFiles([file('level1.zip', bytes)]);
  assert.deepEqual(result.entries.map((row) => row.text), ['level3', 'level2', 'level1']);
  issue(result, 'level1.zip/level2.zip/level3.zip/level4.zip', /3 层/);
});

test('rejects overlarge member directories and ZIP64 with a bounded issue list', async () => {
  const many = zipped({ 'note.md': 'ok' });
  set16(many, many.length - 14, IMPORT_LIMITS.archiveEntries + 1);
  set16(many, many.length - 12, IMPORT_LIMITS.archiveEntries + 1);
  const zip64 = zipped({ 'note.md': 'ok' });
  set32(zip64, zip64.length - 6, 0xffffffff);
  const result = await readImportFiles([file('many.zip', many), file('large.zip', zip64)]);
  assert.equal(result.entries.length, 0);
  issue(result, 'many.zip', /10000/);
  issue(result, 'large.zip', /ZIP64/);
});

test('known TextBundle assets never turn their README or metadata into notes', async () => {
  const result = await readImportFiles([file('notes.zip', zipped({
    'Notes.textbundle/text.md': 'keep', 'Notes.textbundle/info.json': '{}',
    'Notes.textbundle/assets/README.md': 'attachment documentation', 'Notes.textbundle/assets/info.json': '{}',
  })), file('direct.textpack', zipped({ 'text.md': 'direct', 'assets/README.md': 'attachment' }))]);
  assert.deepEqual(result.entries.map((row) => row.path), ['notes.zip/Notes.textbundle/text.md', 'notes.zip/Notes.textbundle/info.json', 'direct.textpack/text.md']);
  assert.equal(result.issues.length, 3);
  assert.ok(result.issues.every((row) => /附件/.test(row.message)));
});

test('generic collection folders named images or assets still contain legitimate notes', async () => {
  const result = await readImportFiles([file('notes.zip', zipped({
    'Images/摄影计划.md': 'photography', 'projects/assets/清单.md': 'assets plan',
    'attachments/README.md': 'attachments documentation', '_attachments/info.json': '{}',
  })), file('旅行.md', 'travel', 'images/旅行.md')]);
  assert.equal(result.entries.length, 5);
  assert.deepEqual(result.issues, []);
});

test('empty notes, archive comments and deflated CRC checks work without an unchecked extraction', async () => {
  const valid = zipped({ 'empty.md': '', 'text.md': 'text' });
  const commented = new Uint8Array(valid.length + 4); commented.set(valid); commented.set(strToU8('test'), valid.length);
  set16(commented, valid.length - 2, 4);
  const corrupt = zipped({ 'bad.md': 'bad', 'good.md': 'good' });
  set32(corrupt, 14, 123); set32(corrupt, central(corrupt) + 16, 123);
  const result = await readImportFiles([file('comment.zip', commented), file('crc.zip', corrupt)]);
  assert.deepEqual(result.entries.map((row) => row.text), ['', 'text', 'good']);
  issue(result, 'crc.zip/bad.md', /校验/);
});

test('source total and top-level count have explicit bounds without reading oversized batches', async () => {
  const hugeEmptyZip = (name) => ({
    name, size: IMPORT_LIMITS.sourceFileBytes,
    slice(start, end) {
      assert.equal(end - start, 22);
      const bytes = new Uint8Array(22); set32(bytes, 0, 0x06054b50); set32(bytes, 16, this.size - 22);
      return new Blob([bytes]);
    },
  });
  // An empty directory needs no data read; the sparse fixture only serves EOCD.
  const inputs = [hugeEmptyZip('one.zip'), hugeEmptyZip('two.zip'), hugeEmptyZip('three.zip')];
  for (const input of inputs) {
    const read = input.slice.bind(input);
    input.slice = (start, end) => end === start ? new Blob([]) : read(start, end);
  }
  const total = await readImportFiles(inputs);
  assert.equal(total.issues.length, 1);
  issue(total, 'three.zip', /200 MiB/);
  const count = await readImportFiles(Array.from({ length: IMPORT_LIMITS.inputFiles + 1 }, () => file('image.jpg', '')));
  assert.equal(count.entries.length, 0);
  assert.ok(count.issues.length <= IMPORT_LIMITS.archiveEntries + 1);
  assert.match(count.issues.at(-1).message, /省略|10000/);
});

test('nested archive bytes share one inflated limit even when their attachments are skipped', async () => {
  const largeNested = zipped({ 'image.jpg': new Uint8Array(25 * 1024 * 1024), 'text.md': 'tiny' }, 0);
  const outer = zipped(Object.fromEntries(Array.from({ length: 4 }, (_, index) => [`${index}.zip`, largeNested])));
  const result = await readImportFiles([file('nested.zip', outer)]);
  assert.equal(result.entries.length, 3);
  issue(result, 'nested.zip/3.zip', /100 MiB/);
});

test('the same selected File cannot be imported twice under separate archive prefixes', async () => {
  const selected = file('notes.zip', zipped({ 'note.md': 'once' }));
  const result = await readImportFiles([selected, selected]);
  assert.deepEqual(result.entries, [{ path: 'notes.zip/note.md', text: 'once' }]);
  issue(result, 'notes.zip', /重复/);
});

test('a nonexistent DEFLATE stream is corrupt even for a declared empty note', async () => {
  const bytes = zipped({ 'empty.md': '' }, 0);
  set16(bytes, 8, 8); set16(bytes, central(bytes) + 10, 8);
  const result = await readImportFiles([file('empty.zip', bytes)]);
  assert.deepEqual(result.entries, []);
  issue(result, 'empty.zip/empty.md', /损坏/);
});
