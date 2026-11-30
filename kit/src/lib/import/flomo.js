import { parse } from 'parse5';
import { parseImportDate } from './date.js';

const ignored = new Set(['head', 'script', 'style', 'template', 'iframe', 'object', 'embed', 'svg', 'canvas', 'noscript']);
const media = new Set(['img', 'audio', 'video', 'source', 'object', 'embed']);
const blocks = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'figure', 'figcaption', 'address']);
const children = (node) => node?.childNodes || [];
const attr = (node, name) => node?.attrs?.find((attribute) => attribute.name === name)?.value || '';
const hasClass = (node, name) => attr(node, 'class').split(/\s+/).includes(name);

function find(node, predicate) {
  const pending = [node];
  while (pending.length) {
    const current = pending.pop();
    if (predicate(current)) return current;
    const next = children(current);
    for (let index = next.length - 1; index >= 0; index--) pending.push(next[index]);
  }
  return null;
}

function rawText(node) {
  const parts = [];
  find(node, (current) => { if (current?.nodeName === '#text') parts.push(current.value); return false; });
  return parts.join('');
}

function checkDepth(node) {
  const pending = [{ node, depth: 0 }];
  while (pending.length) {
    const current = pending.pop();
    if (current.depth > 128) throw new Error('HTML 嵌套层级过深，已跳过这条笔记');
    for (const child of children(current.node)) pending.push({ node: child, depth: current.depth + 1 });
  }
}

function longestBackticks(text) {
  let longest = 0;
  for (const match of text.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return longest;
}

function clean(text) {
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+\n/g, '\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

function linkTarget(value) {
  const url = value.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(url) || /[\u0000-\u001f\u007f]/.test(url)) return '';
  // Delimiters cannot break out of the Markdown link destination.
  return url.replace(/[\s()<>"`\\]/g, (character) => character === '(' || character === ')'
    ? `%${character.charCodeAt(0).toString(16).toUpperCase()}` : encodeURIComponent(character));
}

function inlineCode(value) {
  const text = value.replace(/\r?\n/g, ' ');
  const longest = longestBackticks(text);
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function formatted(text, marker) {
  if (!text.trim()) return text;
  return text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, before, value, after) => `${before}${marker}${value}${marker}${after}`);
}

function renderList(node, context) {
  const ordered = node.tagName === 'ol';
  const start = Number.parseInt(attr(node, 'start'), 10);
  let index = Number.isFinite(start) ? start : 1;
  return children(node).filter((child) => child.tagName === 'li').map((item) => {
    let body = '';
    for (const child of children(item)) {
      if (child.tagName === 'ul' || child.tagName === 'ol') {
        body = `${body.trimEnd()}\n${renderList(child, context)}\n`;
      } else {
        body += render(child, context);
      }
    }
    const prefix = ordered ? `${index++}. ` : '- ';
    return prefix + clean(body).replace(/\n/g, `\n${' '.repeat(prefix.length)}`);
  }).join('\n');
}

function render(node, context) {
  if (node.nodeName === '#text') return node.value.replace(/[\s\u00a0]+/g, ' ');
  const tag = node.tagName;
  if (ignored.has(tag) || media.has(tag)) return '';
  if (tag === 'br') return '\n';
  if (tag === 'hr') return '\n\n---\n\n';
  if (tag === 'pre') {
    const text = rawText(node).replace(/\r\n?/g, '\n').replace(/\n$/, '');
    const longest = Math.max(2, longestBackticks(text));
    const fence = '`'.repeat(longest + 1);
    const token = `\u0000PRE${context.pre.length}\u0000`;
    context.pre.push(`${fence}\n${text}\n${fence}`);
    return `\n\n${token}\n\n`;
  }
  if (tag === 'code') return inlineCode(rawText(node));
  if (tag === 'ul' || tag === 'ol') return `\n\n${renderList(node, context)}\n\n`;
  const text = children(node).map((child) => render(child, context)).join('');
  if (tag === 'strong' || tag === 'b') return formatted(text, '**');
  if (tag === 'em' || tag === 'i') return formatted(text, '*');
  if (tag === 'del' || tag === 's' || tag === 'strike') return formatted(text, '~~');
  if (tag === 'a') {
    const target = linkTarget(attr(node, 'href'));
    const label = clean(text).replace(/[\[\]]/g, (character) => `\\${character}`);
    return target && label ? `[${label}](${target})` : text;
  }
  if (/^h[1-6]$/.test(tag || '')) return `\n\n${'#'.repeat(Number(tag[1]))} ${clean(text)}\n\n`;
  if (tag === 'blockquote') return `\n\n${clean(text).split('\n').map((line) => line ? `> ${line}` : '>').join('\n')}\n\n`;
  if (tag === 'tr') return `\n${clean(text)}\n`;
  if (tag === 'td' || tag === 'th') return `${text}\t`;
  return blocks.has(tag) ? `\n\n${clean(text)}\n\n` : text;
}

function nodeToMarkdown(node) {
  checkDepth(node);
  const context = { pre: [] };
  return clean(render(node, context)).replace(/\u0000PRE(\d+)\u0000/g, (_, index) => context.pre[Number(index)]);
}

/** Convert inert HTML data to Markdown. No DOM, scripts, media requests or raw HTML elements are used. */
export function htmlToMarkdown(html) {
  return nodeToMarkdown(parse(String(html ?? '')));
}

function memoNodes(document) {
  const result = [];
  const pending = [document];
  while (pending.length) {
    const node = pending.pop();
    if (hasClass(node, 'memo')) result.push(node);
    else if (!ignored.has(node.tagName)) {
      const next = children(node);
      for (let index = next.length - 1; index >= 0; index--) pending.push(next[index]);
    }
  }
  return result;
}

function isBrandedExport(document) {
  const title = rawText(find(document, (node) => node.tagName === 'title'));
  if (!/\bflomo\b/i.test(title)) return false;
  return /导出|export|的笔记/i.test(title) || Boolean(find(document, (node) =>
    hasClass(node, 'memos') || hasClass(node, 'memo-list') || attr(node, 'id') === 'memos' ||
    (node.tagName === 'style' && /\.memo\b/.test(rawText(node)) && /\.content\b/.test(rawText(node)))
  ));
}

function visibleText(node, includeCode = false) {
  if (ignored.has(node.tagName) || media.has(node.tagName) || (!includeCode && (node.tagName === 'code' || node.tagName === 'pre'))) return ' ';
  if (node.nodeName === '#text') return node.value;
  const text = children(node).map((child) => visibleText(child, includeCode)).join('');
  return blocks.has(node.tagName) || node.tagName === 'br' || node.tagName === 'li' ? ` ${text} ` : text;
}

function extractTags(content) {
  return [...new Set(Array.from(visibleText(content).matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)/gu), (match) => match[1]))];
}

function hasMedia(memo) {
  return Boolean(find(memo, (node) => media.has(node.tagName) ||
    (hasClass(node, 'files') && children(node).some((child) => child.tagName || rawText(child).trim())) ||
    (node.tagName === 'a' && /^(?:\.?\.?\/)?(?:file|files|assets)\//i.test(attr(node, 'href')))
  ));
}

/** Recognize flomo HTML exports, preserving each source memo as its own import candidate. */
export function parseFlomoHtml(text, path = 'flomo.html') {
  const document = parse(String(text ?? ''));
  const memos = memoNodes(document);
  const branded = isBrandedExport(document);
  if (!branded && !memos.some((memo) => find(memo, (node) => hasClass(node, 'time')) && find(memo, (node) => hasClass(node, 'content')))) return null;

  const notes = [];
  const issues = [];
  let localTimeUsed = false;
  memos.forEach((memo, index) => {
    const memoPath = `${path}#memo-${index + 1}`;
    const contentNode = find(memo, (node) => hasClass(node, 'content'));
    const attachments = hasMedia(memo);
    if (!contentNode) {
      issues.push({ path: memoPath, message: '缺少正文区域，已跳过这条笔记' });
      return;
    }
    let content;
    try { content = nodeToMarkdown(contentNode); }
    catch (error) {
      issues.push({ path: memoPath, message: error?.message || '无法解析正文，已跳过这条笔记' });
      return;
    }
    if (!content.trim() || !visibleText(contentNode, true).trim()) {
      issues.push({ path: memoPath, message: attachments ? '这条笔记只有图片或其他附件，未恢复媒体，已跳过' : '这条笔记的正文为空，已跳过' });
      return;
    }
    const note = { title: '', content, content_type: 'markdown' };
    const tags = extractTags(contentNode);
    if (tags.length) note.tags = tags;
    const timeNode = find(memo, (node) => hasClass(node, 'time'));
    const time = parseImportDate(attr(timeNode, 'datetime') || rawText(timeNode));
    if (time) {
      note.created_at = time.iso;
      localTimeUsed ||= time.local;
    } else {
      issues.push({ path: memoPath, message: '创建时间缺失或无效，将使用导入时间' });
    }
    if (attachments) issues.push({ path: memoPath, message: '已保留文字，图片、音频和其他附件未恢复' });
    notes.push({ note, path: memoPath });
  });
  if (localTimeUsed) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '设备本地时区';
    issues.push({ path, message: `flomo 的时间未注明时区，已按当前设备时区（${zone}）读取` });
  }
  return { notes, issues };
}
