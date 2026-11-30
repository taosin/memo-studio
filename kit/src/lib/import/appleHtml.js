import { parse, serialize } from 'parse5';
import { htmlToMarkdown } from './flomo.js';
import { parseImportDate } from './date.js';

const removed = new Set(['nav', 'header', 'footer', 'aside', 'script', 'style', 'template', 'iframe']);
const media = new Set(['img', 'audio', 'video', 'object', 'embed']);
const attr = (node, name) => node.attrs?.find((item) => item.name === name)?.value || '';
const text = (node) => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');

export function parseAppleHtml(source, path) {
  const notes = [], issues = [];
  const warn = (message) => issues.push({ path, message });
  const document = parse(String(source));
  const pending = [{ node: document, depth: 0 }];
  const nodes = [];
  while (pending.length) {
    const { node, depth } = pending.pop();
    if (depth > 128) {
      warn('HTML 嵌套层级过深，已跳过');
      return { notes, issues };
    }
    nodes.push(node);
    node.childNodes = (node.childNodes || []).filter((child) => !removed.has(child.tagName));
    for (const child of node.childNodes) pending.push({ node: child, depth: depth + 1 });
  }
  const body = nodes.find((node) => node.tagName === 'body');
  const titleNode = nodes.find((node) => node.tagName === 'h1') || nodes.find((node) => node.tagName === 'title');
  const title = titleNode ? text(titleNode).trim() : path.split('/').at(-1).replace(/\.html?$/i, '');
  const hasMedia = nodes.some((node) => media.has(node.tagName));
  if (/^index\.html?$/i.test(path.split('/').at(-1)) &&
      nodes.some((node) => node.tagName === 'a' && /\.html?(?:#.*)?$/i.test(attr(node, 'href'))) &&
      !nodes.some((node) => node.tagName === 'p' && text(node).trim())) {
    warn('检测到导出目录索引，已跳过');
    return { notes, issues };
  }
  const content = htmlToMarkdown(serialize(body));
  if (!content.trim()) {
    warn(hasMedia ? '笔记仅含媒体附件，已跳过' : '笔记正文为空，已跳过');
    return { notes, issues };
  }
  const note = { title, content, content_type: 'markdown' };
  const tagText = (node) => ['code', 'pre', 'head'].includes(node.tagName) ? ' ' :
    node.nodeName === '#text' ? node.value : (node.childNodes || []).map(tagText).join(' ');
  const tags = [...new Set(Array.from(tagText(body).matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)/gu), (match) => match[1]))];
  if (tags.length) note.tags = tags;
  for (const [field, names] of [
    ['created_at', ['created_at', 'creation-date']],
    ['updated_at', ['updated_at', 'modification-date']],
  ]) {
    const meta = nodes.find((node) => node.tagName === 'meta' && names.includes(attr(node, 'name')));
    if (!meta) continue;
    const date = parseImportDate(attr(meta, 'content'));
    if (!date) warn('时间元数据无效，已忽略');
    else {
      note[field] = date.iso;
      if (date.local) warn('时间元数据未注明时区，按当前设备时区读取');
    }
  }
  if (hasMedia) warn('正文已保留，附件未恢复');
  notes.push({ path, note });
  return { notes, issues };
}
