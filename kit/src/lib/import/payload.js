export function normalizeImportNote(note, i) {
  const invalid = () => new Error(`第 ${i + 1} 条笔记格式错误，请检查正文、标签和时间字段`);
  if (!note || typeof note !== 'object' || Array.isArray(note)) throw invalid();
  const item = {};
  for (const key of ['title', 'content', 'created_at', 'updated_at', 'content_type']) {
    if (note[key] !== undefined) {
      if (typeof note[key] !== 'string') throw invalid();
      item[key] = note[key];
    }
  }
  if (note.pinned !== undefined) {
    if (typeof note.pinned !== 'boolean') throw invalid();
    item.pinned = note.pinned;
  }
  if (note.tags != null && !Array.isArray(note.tags)) throw invalid();
  item.tags = [...new Set((note.tags || []).map((tag) => {
    const name = typeof tag === 'string' ? tag : tag?.name;
    if (typeof name !== 'string') throw invalid();
    return name.trim();
  }).filter(Boolean))];
  return item;
}
