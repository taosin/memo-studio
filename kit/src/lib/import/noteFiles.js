import { parseDocument } from 'yaml';
import { parseImportDate } from './date.js';

const TEXT_EXTENSION = /\.(?:md|markdown|mdown|mkdn|mkd|mdwn|mdtxt|mdtext|txt)$/i;
const BUNDLE_TEXT = /^(?:text\.(?:md|markdown|mdown|mkdn|mkd|mdwn|mdtxt|mdtext|txt)|text|content)$/i;
const CONTAINER_PATH = /^(.*?\.(?:textbundle|textpack|bear|bearnote)(?:\[\d+\])?)\/(.+)$/i;
const CONTAINER_NAME = /\.(?:textbundle|textpack|bear|bearnote)(?:\[\d+\])?$/i;
const BUNDLE_TYPES = new Set(['net.daringfireball.markdown', 'public.plain-text', 'public.utf8-plain-text', 'public.text']);
const DATE_KEYS = {
  created_at: ['created_at', 'created', 'creationDate', 'createdDate', 'date', 'date created'],
  updated_at: ['updated_at', 'updated', 'modified', 'modificationDate', 'modifiedDate', 'lastmod', 'date modified'],
};
const METADATA_KEYS = new Set(['title', 'tags', 'tag', ...Object.values(DATE_KEYS).flat()]);
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_METADATA_LENGTH = 65_536;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const enabled = value => value === true || value === 1 || value === '1' || value === 'true';

function normalizedPath(path) {
  if (typeof path !== 'string' || !path || /[\0-\x1f]/.test(path)) return null;
  const normalized = path.replaceAll('\\', '/');
  if (normalized.startsWith('/') || /^[a-z]:/i.test(normalized)) return null;
  const parts = normalized.split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.includes('..')) return null;
  return parts.join('/');
}

function tagName(value) {
  if (typeof value !== 'string') return null;
  let name = value.trim();
  if (name.startsWith('#')) name = name.slice(1).replace(/#$/, '');
  return name.trim();
}

function metadataTags(value, warn) {
  if (value === undefined) return [];
  const values = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(values)) { warn('标签元数据应为字符串或字符串数组'); return []; }
  const tags = [];
  for (const item of values) {
    const name = tagName(item);
    if (name === null || /[\0-\x1f]/.test(name)) warn('标签元数据包含无法识别的值');
    else if (name) tags.push(name);
  }
  return tags;
}

function metadataDate(value, warn) {
  // Do not guess Unix/Apple epochs or locale-dependent formats such as 03/04/24.
  const date = parseImportDate(value);
  if (!date) { warn('时间元数据不是有效的 ISO 日期，已忽略'); return; }
  if (date.local) warn('时间元数据未注明时区，按当前设备的本地时区解析');
  return date.iso;
}

function readMetadata(data, warn) {
  const result = {};
  if (own(data, 'title')) {
    if (typeof data.title === 'string') result.title = data.title.trim();
    else warn('标题元数据应为字符串');
  }
  result.tags = metadataTags(data.tags ?? data.tag, warn);
  for (const [target, keys] of Object.entries(DATE_KEYS)) {
    const key = keys.find(key => own(data, key));
    if (key) {
      const date = metadataDate(data[key], warn);
      if (date) result[target] = date;
    }
  }
  return result;
}

function frontMatter(text, warn) {
  const start = /^---[ \t]*\r?\n/.exec(text);
  if (!start) return { content: text, metadata: {} };
  const rest = text.slice(start[0].length);
  const end = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!end) {
    if (/^[\p{L}\w][^\r\n]*:/mu.test(rest)) warn('YAML 前置信息未闭合，已保留原文');
    return { content: text, metadata: {} };
  }
  if (end.index > MAX_METADATA_LENGTH) {
    warn('YAML 前置信息过大，已保留原文');
    return { content: text, metadata: {} };
  }
  try {
    const document = parseDocument(rest.slice(0, end.index), {
      version: '1.2', schema: 'failsafe', uniqueKeys: true, stringKeys: true,
      merge: false, resolveKnownTags: false, prettyErrors: false, logLevel: 'silent',
    });
    if (document.errors.length || document.warnings.length) throw new Error('Invalid YAML');
    const data = document.toJS({ maxAliasCount: 0 });
    if (!object(data)) throw new Error('Expected a metadata mapping');
    let preserve = false;
    const metadata = readMetadata(data, message => { preserve = true; warn(message); });
    const unknown = Object.keys(data).filter(key => !METADATA_KEYS.has(key));
    if (unknown.length) {
      preserve = true;
      warn(`YAML 包含未映射字段（${unknown.slice(0, 5).join('、')}），已保留原元数据区块`);
    }
    return { content: preserve ? text : rest.slice(end.index + end[0].length), metadata };
  } catch {
    warn('YAML 前置信息无效或包含不支持的别名/类型，已保留原文');
    return { content: text, metadata: {} };
  }
}

function outsideCode(text) {
  let fence = null;
  return text.split(/\r?\n/).map(line => {
    const marker = /^ {0,3}(`{3,}(?!.*`)|~{3,})/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}(?:`+|~+)[ \t]*$/.test(line)) fence = null;
      return '';
    }
    return fence || /^(?: {4}|\t)/.test(line) ? '' : line;
  }).join('\n').replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, '');
}

function proseOnly(text) {
  return outsideCode(text)
    .replace(/!?\[[^\]\n]*\]\([^\n]*?\)/g, '')
    .replace(/^ {0,3}\[[^\]]+\]:[^\n]*$/gm, '')
    .replace(/<[^>\n]*>/g, '');
}

function inlineTags(text) {
  const prose = proseOnly(text), tags = [];
  for (let index = 0; index < prose.length; index++) {
    if (prose[index] !== '#' || (index && !/[\s([{>]/u.test(prose[index - 1]))) continue;
    const rest = prose.slice(index + 1);
    // Bear's explicit closing # supports spaces, Unicode and nested tag paths.
    const closed = /^([^#\r\n`<>\[\]{}]+)#(?=$|[\s.,;:!?，。；：！？)\]}])/u.exec(rest);
    if (closed && closed[1].trim() === closed[1] && /[\p{L}\p{N}]/u.test(closed[1])) {
      tags.push(closed[1]); index += closed[0].length; continue;
    }
    const bare = /^[\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N}_/-]*/u.exec(rest);
    if (bare) { tags.push(bare[0]); index += bare[0].length; }
  }
  return tags;
}

function titleFrom(content, path) {
  const firstLine = content.trimStart().split(/\r?\n/, 1)[0];
  const heading = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(firstLine);
  return heading?.[1] || path.split('/').at(-1).replace(/\.(?:textbundle|textpack|bearnote|bear|md|markdown|mdown|mkdn|mkd|mdwn|mdtxt|mdtext|txt)(?:\[\d+\])?$/i, '');
}

function referenceIssues(content, warn) {
  const prose = outsideCode(content);
  const destinations = [...prose.matchAll(/\]\(\s*<?([^\s)>]+)/g), ...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm)].map(match => match[1]);
  if (/!\[/.test(prose) || /<(?:img|audio|video|object)\b/i.test(prose) ||
      destinations.some(url => !/^(?:https?:|mailto:|#)/i.test(url) && !/^bear:/i.test(url))) {
    warn('包含附件或相对链接：已保留原引用，附件文件不会上传，也不会自动重建链接');
  }
  if (/\[\[[^\]\n]+\]\]/.test(prose) || destinations.some(url => /^bear:/i.test(url))) {
    warn('包含 Bear/wiki 笔记链接：已保留原文，无法自动关联到导入后的笔记');
  }
}

/**
 * Parse already-decoded UTF-8 files. Archive extraction and HTML/JSON import belong
 * to the caller. consumedPaths uses each original path, including handled bundle
 * companions, so dispatchers do not mistake assets or info.json for more notes.
 * Format references: https://textbundle.org/spec/ and https://bear.app/faq/export-your-notes/
 */
export function parseNoteFiles(entries, source = 'auto') {
  const notes = [], issues = [], consumed = new Set(), indexed = [], seen = new Set(), bundles = new Map();
  const issue = (path, message) => issues.push({ path, message });
  if (!Array.isArray(entries)) return { notes, issues: [{ path: '', message: '文件列表格式无效' }], consumedPaths: [] };
  if (!['auto', 'markdown', 'apple', 'apple-notes', 'bear'].includes(source)) return { notes, issues, consumedPaths: [] };
  // A directory picker may expose an expanded TextPack without its extension.
  // Require affirmative format metadata; a generic sibling info.json is not enough.
  const roots = new Set();
  for (const entry of entries) {
    const path = normalizedPath(entry?.path);
    if (!path || CONTAINER_PATH.test(path) || !/(?:^|\/)info\.json$/i.test(path) ||
        typeof entry.text !== 'string' || entry.text.length > MAX_METADATA_LENGTH) continue;
    try {
      const info = JSON.parse(entry.text.replace(/^\uFEFF/, ''));
      if (object(info) && [1, 2].includes(info.version) &&
          (BUNDLE_TYPES.has(info.type) || object(info['net.shinyfrog.bear']) || info.creatorIdentifier === 'net.shinyfrog.bear')) {
        roots.add(path.slice(0, path.lastIndexOf('/') + 1));
      }
    } catch { /* Other JSON importers may understand this file. */ }
  }
  for (const [index, entry] of entries.entries()) {
    const original = typeof entry?.path === 'string' ? entry.path : '';
    const path = normalizedPath(original);
    let bundle = path && CONTAINER_PATH.exec(path);
    if (!bundle && path) {
      const root = [...roots].find(root => path.startsWith(root) &&
        (/^info\.json$/i.test(path.slice(root.length)) || BUNDLE_TEXT.test(path.slice(root.length)) || /^assets\//i.test(path.slice(root.length))));
      if (root !== undefined) bundle = [path, root.replace(/\/$/, ''), path.slice(root.length)];
    }
    // Leave other formats for the dispatcher's JSON/HTML/archive handlers.
    if (!TEXT_EXTENSION.test(original) && !bundle && !CONTAINER_NAME.test(original)) continue;
    consumed.add(original);
    if (!path) { issue(original, '文件路径无效或越出导入目录，已跳过'); continue; }
    if (seen.has(path)) { issue(original, '文件路径重复，已保留首次出现的文件'); continue; }
    seen.add(path);
    const file = { path, original, text: entry.text, index };
    if (bundle) {
      const group = bundles.get(bundle[1]) || [];
      group.push({ ...file, relative: bundle[2] });
      bundles.set(bundle[1], group);
    } else if (TEXT_EXTENSION.test(path)) indexed.push(file);
    else issue(original, 'TextBundle 需要选择展开后的文件夹，正文应为 text.md 或 text.markdown');
  }

  const addNote = (file, bundleMetadata = {}, fallbackPath = file.path) => {
    const warn = message => issue(file.original, message);
    if (typeof file.text !== 'string' || file.text.includes('\0')) { warn('文件不是可读取的 UTF-8 文本，已跳过'); return; }
    if (file.text.length > MAX_TEXT_BYTES || new TextEncoder().encode(file.text).byteLength > MAX_TEXT_BYTES) {
      warn('文本文件超过 8 MiB，内容过大，已跳过；请拆分后导入'); return;
    }
    const text = file.text.replace(/^\uFEFF/, '');
    const parsed = frontMatter(text, warn);
    const metadata = { ...bundleMetadata, ...parsed.metadata };
    if (!parsed.content.trim() && !metadata.title?.trim()) { warn('文件没有正文或明确标题，已跳过空笔记'); return; }
    const tags = [...new Set([...(bundleMetadata.tags || []), ...(parsed.metadata.tags || []), ...inlineTags(parsed.content)])];
    const note = { title: metadata.title || titleFrom(parsed.content, fallbackPath), content: parsed.content, content_type: 'markdown' };
    if (tags.length) note.tags = tags;
    for (const key of Object.keys(DATE_KEYS)) if (metadata[key]) note[key] = metadata[key];
    referenceIssues(parsed.content, warn);
    notes.push({ note, path: file.original, index: file.index });
  };

  const bearIdentifiers = new Set();
  for (const [bundlePath, files] of bundles) {
    const bodies = files.filter(file => BUNDLE_TEXT.test(file.relative));
    const infoFiles = files.filter(file => file.relative.toLowerCase() === 'info.json');
    const path = bodies[0]?.original || infoFiles[0]?.original || files[0].original;
    const warn = message => issue(path, message);
    if (bodies.length !== 1) { warn(bodies.length ? 'TextBundle 包含多个正文文件，无法确定应导入哪一个' : 'TextBundle 缺少受支持的 text.md/text.markdown/text.txt 正文'); continue; }
    if (infoFiles.length > 1) { warn('TextBundle 包含多个 info.json，已跳过'); continue; }
    let info = {};
    if (!infoFiles.length) warn('TextBundle 缺少 info.json，仅导入可读取的正文');
    else {
      try {
        if (typeof infoFiles[0].text !== 'string' || infoFiles[0].text.length > MAX_METADATA_LENGTH) throw new Error();
        info = JSON.parse(infoFiles[0].text.replace(/^\uFEFF/, ''));
        if (!object(info) || ![1, 2].includes(info.version)) throw new Error();
      } catch { warn('TextBundle info.json 无效或版本不受支持，已跳过'); continue; }
      if (info.type && !BUNDLE_TYPES.has(info.type)) {
        warn('TextBundle 正文类型不受支持，已跳过'); continue;
      }
    }
    const bear = info['net.shinyfrog.bear'];
    if (bear !== undefined && !object(bear)) { warn('Bear 元数据结构无效，已跳过'); continue; }
    if (!TEXT_EXTENSION.test(bodies[0].relative) && !bear) { warn('无扩展名正文缺少可识别的 Bear 元数据，已跳过'); continue; }
    if (bear && (enabled(bear.trashed) || enabled(bear.isTrashed))) { warn('Bear 笔记位于回收站，已跳过'); continue; }
    if (bear && (enabled(bear.encrypted) || enabled(bear.isEncrypted))) { warn('Bear 笔记已加密，无法读取，已跳过'); continue; }
    if (bear && (enabled(bear.archived) || enabled(bear.isArchived))) warn('Bear 归档笔记将作为普通笔记导入，不保留归档状态');
    const identifier = bear?.['bear-note-unique-identifier'];
    if (typeof identifier === 'string' && identifier) {
      if (bearIdentifiers.has(identifier)) warn('发现相同 Bear 标识的其他文件，已保留供预览确认；重复导入会创建多条笔记');
      bearIdentifiers.add(identifier);
    }
    if (files.some(file => file.relative.toLowerCase().startsWith('assets/'))) warn('TextBundle 附件目录仅保留正文中的引用，不会把附件文件作为笔记导入');
    addNote(bodies[0], bear ? readMetadata(bear, warn) : {}, bundlePath || bodies[0].path);
  }
  for (const file of indexed) addNote(file);
  notes.sort((a, b) => a.index - b.index);
  return { notes: notes.map(({ note, path }) => ({ note, path })), issues, consumedPaths: [...consumed] };
}
