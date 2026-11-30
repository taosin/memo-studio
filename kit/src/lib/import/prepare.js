import { readImportFiles } from './archive.js';
import { parseAppleHtml } from './appleHtml.js';
import { parseFlomoHtml } from './flomo.js';
import { parseNoteFiles } from './noteFiles.js';
import { parseImportDate } from './date.js';
import { normalizeImportNote } from './payload.js';

function parseJson(text, path, notes, issues) {
  let value;
  try { value = JSON.parse(text); }
  catch { issues.push({ path, message: 'JSON 格式错误' }); return; }
  const list = Array.isArray(value) ? value : value?.notes;
  if (!Array.isArray(list)) {
    issues.push({ path, message: '未找到 Memo Studio 笔记数组' });
    return;
  }
  let hasResources = false;
  list.forEach((raw, index) => {
    const location = path + ' · 第 ' + (index + 1) + ' 条';
    try {
      const note = normalizeImportNote(raw, index);
      if (!note.title?.trim() && !note.content?.trim()) throw new Error('标题和正文均为空');
      if (note.content_type && note.content_type !== 'markdown') throw new Error('不支持此正文格式');
      for (const field of ['created_at', 'updated_at']) {
        if (note[field] === undefined) continue;
        const date = parseImportDate(note[field]);
        if (!date) {
          throw new Error('日期无效，请检查 ' + field);
        }
        note[field] = date.iso;
      }
      hasResources ||= !!(raw.resources?.length || raw.resource_ids?.length || raw.notebook_ids?.length);
      notes.push({ path: location, note });
    } catch (error) { issues.push({ path: location, message: error.message }); }
  });
  if (hasResources) issues.push({ path, message: '附件和笔记本分类需另行整理' });
}

export async function prepareFileImport(files, { appleHtml = false } = {}) {
  const { entries, issues } = await readImportFiles(files);
  const notes = [];
  const parsed = parseNoteFiles(entries);
  const consumed = new Set(parsed.consumedPaths);
  for (const row of parsed.notes) notes.push(row);
  for (const issue of parsed.issues) issues.push(issue);
  for (const { path, text } of entries) {
    if (consumed.has(path)) continue;
    if (/\.html?$/i.test(path)) {
      let result;
      try {
        result = parseFlomoHtml(text, path);
        if (!result && appleHtml) result = parseAppleHtml(text, path);
      }
      catch { issues.push({ path, message: 'HTML 结构无法解析，已跳过此文件' }); continue; }
      if (result) {
        for (const row of result.notes) notes.push(row);
        for (const issue of result.issues) issues.push(issue);
      } else issues.push({ path, message: '未识别为 flomo 导出。如果这是苹果备忘录，请启用 HTML 选项后重新选择文件' });
    } else if (/\.json$/i.test(path)) parseJson(text, path, notes, issues);
    else issues.push({ path, message: '未识别的笔记格式' });
  }
  if (notes.length > 20000) throw new Error('一次最多预览 20000 条笔记，请拆分导出文件后重试');
  return { notes, issues };
}
