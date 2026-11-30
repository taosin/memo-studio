import { Inflate } from 'fflate';

export const IMPORT_LIMITS = Object.freeze({
  sourceFileBytes: 100 * 1024 * 1024, sourceTotalBytes: 200 * 1024 * 1024,
  textFileBytes: 8 * 1024 * 1024, textTotalBytes: 32 * 1024 * 1024,
  inflatedBytes: 100 * 1024 * 1024, textEntries: 2000, archiveEntries: 10000,
  archiveDepth: 3, inputFiles: 10000,
});

const TEXT_EXTENSIONS = /\.(?:md|markdown|mdown|mkd|mkdn|mdwn|mdtxt|mdtext|txt|html?|json)$/i;
const ARCHIVE_EXTENSIONS = /\.(?:zip|textpack|textbundle|bear|bearnote|bearbk|bear2bk)$/i;
const READ_CHUNK = 64 * 1024;
// Small compressed chunks bound each synchronous Inflate output burst, even if
// an archive lies about its expanded size. Rejected output is never retained.
const DEFLATE_CHUNK = 2048;
const DIRECTORY_BYTES = 8 * 1024 * 1024;
const decoder = () => new TextDecoder('utf-8', { fatal: true });
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const uint16 = (bytes, offset) => view(bytes).getUint16(offset, true);
const uint32 = (bytes, offset) => view(bytes).getUint32(offset, true);

class ImportReadError extends Error {}
const fail = (message) => { throw new ImportReadError(message); };
const damaged = () => fail('压缩包结构损坏或不完整，请重新导出');
const displayPath = (path) => String(path || '未命名文件').replace(/[\u0000-\u001f\u007f]/g, '�').slice(0, 1024);

function safePath(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 1024 || /[\u0000-\u001f\u007f]/.test(raw)) fail('文件路径无效或过长');
  const path = raw.normalize('NFC').replace(/\\/g, '/');
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) fail('不支持绝对路径或上级目录路径');
  const parts = path.split('/');
  if (parts.includes('..') || parts.length > 64) fail('不支持上级目录路径或过深的文件路径');
  const clean = parts.filter((part) => part && part !== '.').join('/');
  if (!clean) fail('文件路径无效');
  return clean;
}

function fileKind(path) {
  const parts = path.split('/');
  const name = parts.at(-1);
  if (parts.some((part) => part === '__MACOSX' || part.startsWith('._')) || /^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(name)) return 'junk';
  // Only a known bundle's own assets directory is reserved. Generic Markdown
  // collections may legitimately contain notes under images/ or assets/.
  if (parts.some((part, index) => /\.(?:textbundle|textpack|bear|bearnote)(?:\[\d+\])?$/i.test(part) && /^assets$/i.test(parts[index + 1] || '') && index + 2 < parts.length)) return 'unsupported';
  if (ARCHIVE_EXTENSIONS.test(name)) return 'archive';
  if (TEXT_EXTENSIONS.test(name) || /^(?:content|text)$/i.test(name)) return 'text';
  return 'unsupported';
}

function blobReader(blob) {
  return {
    size: blob.size,
    async read(start, length) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || start + length > blob.size) damaged();
      try {
        const bytes = new Uint8Array(await blob.slice(start, start + length).arrayBuffer());
        if (bytes.length !== length) fail('文件读取不完整，请重新选择文件');
        return bytes;
      } catch (error) {
        if (error instanceof ImportReadError) throw error;
        fail('文件读取失败，请重新选择文件');
      }
    },
  };
}

// Nested archives reuse the bounded inflater chunks without a second full copy.
function chunkReader(chunks, size) {
  const starts = [];
  let offset = 0;
  for (const chunk of chunks) { starts.push(offset); offset += chunk.length; }
  return {
    size,
    async read(start, length) {
      if (start < 0 || length < 0 || start + length > size) damaged();
      const result = new Uint8Array(length);
      let low = 0, high = starts.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (starts[middle] <= start) low = middle + 1;
        else high = middle;
      }
      for (let index = Math.max(0, low - 1); index < chunks.length && starts[index] < start + length; index++) {
        const from = Math.max(start, starts[index]);
        const to = Math.min(start + length, starts[index] + chunks[index].length);
        if (to > from) result.set(chunks[index].subarray(from - starts[index], to - starts[index]), from - start);
      }
      return result;
    },
  };
}

async function zipDirectory(reader, state) {
  if (reader.size < 22) damaged();
  // Usually the EOCD has no comment, so avoid reading any attachment payload.
  let tail = await reader.read(reader.size - 22, 22);
  let end = 0, tailStart = reader.size - 22;
  if (uint32(tail, 0) !== 0x06054b50 || uint16(tail, 20) !== 0) {
    tailStart = Math.max(0, reader.size - 65557);
    tail = await reader.read(tailStart, reader.size - tailStart);
    end = tail.length - 22;
    while (end >= 0 && (uint32(tail, end) !== 0x06054b50 || end + 22 + uint16(tail, end + 20) !== tail.length)) end--;
    if (end < 0) damaged();
  }
  const count = uint16(tail, end + 10);
  const directorySize = uint32(tail, end + 12);
  const directoryStart = uint32(tail, end + 16);
  if (count === 0xffff || directorySize === 0xffffffff || directoryStart === 0xffffffff) fail('暂不支持 ZIP64 压缩包，请拆分后重新导出');
  if (uint16(tail, end + 4) || uint16(tail, end + 6) || uint16(tail, end + 8) !== count) fail('不支持分卷压缩包，请合并后重新导出');
  if (state.scanned + count > IMPORT_LIMITS.archiveEntries) fail('压缩包内文件总数超过 10000，请拆分后导入');
  state.scanned += count;
  if (directorySize > DIRECTORY_BYTES) fail('压缩包目录信息过大，请拆分后导入');
  if (directoryStart + directorySize !== tailStart + end) damaged();
  const bytes = await reader.read(directoryStart, directorySize);
  const members = [];
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > bytes.length || uint32(bytes, offset) !== 0x02014b50) damaged();
    const nameLength = uint16(bytes, offset + 28);
    const next = offset + 46 + nameLength + uint16(bytes, offset + 30) + uint16(bytes, offset + 32);
    if (next > bytes.length || !nameLength) damaged();
    let name;
    try { name = nameLength <= 4096 ? decoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength)) : ''; }
    catch { name = ''; }
    members.push({
      name, nameBytes: bytes.subarray(offset + 46, offset + 46 + nameLength),
      flags: uint16(bytes, offset + 8), method: uint16(bytes, offset + 10),
      crc: uint32(bytes, offset + 16), compressed: uint32(bytes, offset + 20), size: uint32(bytes, offset + 24),
      disk: uint16(bytes, offset + 34), attributes: uint32(bytes, offset + 38),
      offset: uint32(bytes, offset + 42), directoryStart,
    });
    offset = next;
  }
  if (offset !== bytes.length) damaged();
  return members;
}

const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  crcTable[index] = value >>> 0;
}
function updateCRC(crc, bytes) {
  for (const value of bytes) crc = crcTable[(crc ^ value) & 255] ^ (crc >>> 8);
  return crc;
}

async function extractMember(reader, member, state) {
  if (member.disk) fail('不支持分卷压缩包');
  if ([member.offset, member.size, member.compressed].includes(0xffffffff)) fail('暂不支持 ZIP64 压缩包');
  if (member.flags & 0x41) fail('无法读取加密文件，请在原应用解密后重新导出');
  if (member.method !== 0 && member.method !== 8) fail('不支持此 ZIP 压缩方式，请使用普通 ZIP 格式重新导出');
  if (member.offset + 30 > member.directoryStart) damaged();
  const header = await reader.read(member.offset, 30);
  if (uint32(header, 0) !== 0x04034b50 || uint16(header, 6) !== member.flags || uint16(header, 8) !== member.method) damaged();
  const nameLength = uint16(header, 26);
  const start = member.offset + 30 + nameLength + uint16(header, 28);
  if (nameLength !== member.nameBytes.length || start + member.compressed > member.directoryStart) damaged();
  const nameBytes = await reader.read(member.offset + 30, nameLength);
  if (!nameBytes.every((byte, index) => byte === member.nameBytes[index])) damaged();
  if (!(member.flags & 8) && (uint32(header, 14) !== member.crc || uint32(header, 18) !== member.compressed || uint32(header, 22) !== member.size)) damaged();
  if (member.method === 0 && member.compressed !== member.size) damaged();
  if (member.method === 8 && member.compressed === 0) damaged();
  const chunks = [];
  let size = 0, crc = -1;
  const receive = (chunk) => {
    size += chunk.length;
    state.inflated += chunk.length;
    if (state.inflated > IMPORT_LIMITS.inflatedBytes) fail('本批文件解压总量超过 100 MiB，请拆分后导入');
    if (size > member.size) fail('解压后的文件大小与目录不符，文件可能已损坏');
    if (chunk.length) { crc = updateCRC(crc, chunk); chunks.push(chunk); }
  };
  const inflater = member.method === 8 ? new Inflate(receive) : null;
  const chunkSize = inflater ? DEFLATE_CHUNK : READ_CHUNK;
  for (let offset = 0; offset < member.compressed; offset += chunkSize) {
    const chunk = await reader.read(start + offset, Math.min(chunkSize, member.compressed - offset));
    try {
      if (inflater) inflater.push(chunk, offset + chunk.length === member.compressed);
      else receive(chunk);
    } catch (error) {
      if (error instanceof ImportReadError) throw error;
      fail('压缩数据损坏，无法解压此文件');
    }
  }
  if (size !== member.size || (crc ^ -1) >>> 0 !== member.crc) fail('文件大小或 CRC 校验失败，文件可能已损坏');
  return chunkReader(chunks, size);
}

async function textFromReader(reader) {
  const utf8 = decoder();
  const parts = [];
  try {
    for (let offset = 0; offset < reader.size; offset += READ_CHUNK) {
      const bytes = await reader.read(offset, Math.min(READ_CHUNK, reader.size - offset));
      const text = utf8.decode(bytes, { stream: true });
      if (text.includes('\0')) fail('检测到二进制内容，已跳过此文本文件');
      parts.push(text);
    }
    parts.push(utf8.decode());
  } catch (error) {
    if (error instanceof ImportReadError) throw error;
    fail('文本不是有效的 UTF-8 编码，请转换为 UTF-8 后导入');
  }
  return parts.join('');
}

/** Read browser Files only; all archive paths remain labels, never filesystem paths. */
export async function readImportFiles(files) {
  const entries = [], issues = [], seenPaths = new Set(), archivePrefixes = new Set();
  const state = { scanned: 0, inflated: 0, source: 0, textBytes: 0, textCount: 0 };
  const addIssue = (path, message) => {
    if (issues.length < IMPORT_LIMITS.archiveEntries) issues.push({ path: displayPath(path), message });
    else if (issues.length === IMPORT_LIMITS.archiveEntries) issues.push({ path: '本批文件', message: '问题数量过多，后续问题已省略，请拆分后导入' });
  };
  const report = (path, error) => addIssue(path, error instanceof ImportReadError ? error.message : '文件读取失败，请重新选择或导出');
  const checkText = (path, size) => {
    if (size > IMPORT_LIMITS.textFileBytes) fail('单个文本文件超过 8 MiB，请拆分后导入');
    if (state.textBytes + size > IMPORT_LIMITS.textTotalBytes) fail('本批文本总量超过 32 MiB，请拆分后导入');
    if (state.textCount >= IMPORT_LIMITS.textEntries && !/(?:^|\/)info\.json$/i.test(path)) fail('一次最多读取 2000 个笔记文件，请拆分后导入');
  };
  const saveText = async (path, reader) => {
    checkText(path, reader.size);
    const text = await textFromReader(reader);
    entries.push({ path, text });
    state.textBytes += reader.size;
    if (!/(?:^|\/)info\.json$/i.test(path)) state.textCount++;
  };
  const reserve = (path) => {
    if (seenPaths.has(path)) fail('文件路径重复，已保留首次出现的文件');
    seenPaths.add(path);
  };
  const archivePrefix = (path) => {
    let prefix = path, suffix = 2;
    while (archivePrefixes.has(prefix)) prefix = `${path}[${suffix++}]`;
    archivePrefixes.add(prefix);
    return prefix;
  };
  const skip = (path, kind) => {
    if (kind === 'junk') { addIssue(path, '已跳过系统生成的元数据文件'); return true; }
    if (kind === 'unsupported') { addIssue(path, '不支持此附件或文件格式，已跳过'); return true; }
    return false;
  };
  const readArchive = async (reader, prefix, depth) => {
    if (depth > IMPORT_LIMITS.archiveDepth) fail('压缩包嵌套超过 3 层，请先解压再导入');
    let members;
    try { members = await zipDirectory(reader, state); }
    catch (error) {
      if (/\.textbundle(?:\[\d+\])?$/i.test(prefix) && error instanceof ImportReadError) fail('TextBundle 需选择目录中的文件，或压缩为 ZIP 后导入');
      throw error;
    }
    const localNames = new Set();
    for (const member of members) {
      let path = `${prefix}/${displayPath(member.name)}`;
      try {
        if (!member.name) fail('文件名不是有效的 UTF-8，或文件路径过长');
        const relative = safePath(member.name);
        path = `${prefix}/${relative}`;
        if (member.name.endsWith('/') || (member.attributes & 0x10)) continue;
        if (((member.attributes >>> 16) & 0xf000) === 0xa000) fail('已跳过符号链接文件');
        if (localNames.has(relative)) fail('文件路径重复，已保留首次出现的文件');
        localNames.add(relative);
        const kind = fileKind(path);
        if (skip(path, kind)) continue;
        reserve(path);
        if (kind === 'archive') {
          if (depth >= IMPORT_LIMITS.archiveDepth) fail('压缩包嵌套超过 3 层，请先解压再导入');
          if (member.size > IMPORT_LIMITS.sourceFileBytes) fail('单个压缩包超过 100 MiB，请拆分后导入');
        } else checkText(path, member.size);
        if (state.inflated + member.size > IMPORT_LIMITS.inflatedBytes) fail('本批文件解压总量超过 100 MiB，请拆分后导入');
        const content = await extractMember(reader, member, state);
        if (kind === 'archive') await readArchive(content, archivePrefix(path), depth + 1);
        else await saveText(path, content);
      } catch (error) { report(path, error); }
    }
  };

  const selectedFiles = new Set();
  let count = 0;
  for (const file of files || []) {
    let path = displayPath(file?.webkitRelativePath || file?.name);
    if (++count > IMPORT_LIMITS.inputFiles) { addIssue('本批文件', '一次最多选择 10000 个文件，请拆分后导入'); break; }
    try {
      if (selectedFiles.has(file)) fail('文件重复选择，已跳过');
      selectedFiles.add(file);
      path = safePath(file?.webkitRelativePath || file?.name);
      if (!Number.isSafeInteger(file.size) || file.size < 0 || typeof file.slice !== 'function') fail('无法读取所选文件');
      const kind = fileKind(path);
      if (skip(path, kind)) continue;
      if (file.size > IMPORT_LIMITS.sourceFileBytes) fail('单个源文件超过 100 MiB，请拆分后导入');
      if (state.source + file.size > IMPORT_LIMITS.sourceTotalBytes) fail('所选源文件总量超过 200 MiB，请拆分后导入');
      state.source += file.size;
      if (kind === 'archive') {
        path = archivePrefix(path);
        await readArchive(blobReader(file), path, 1);
      } else {
        reserve(path);
        await saveText(path, blobReader(file));
      }
    } catch (error) { report(path, error); }
  }
  return { entries, issues };
}
