import { createFileImportSession } from './import/fileSession.js';

// An import belongs to an account, not to the currently mounted tool panel.
export function createImportTasks() {
  const accounts = new Map();

  return {
    connect(userId, storage, receive) {
      const key = `memo_import_draft_v1_${userId}`;
      const readDraft = () => {
        try { return { ok: true, value: storage.getItem(key) || '' }; }
        catch { return { ok: false, value: '' }; }
      };
      let entry = accounts.get(String(userId));
      if (!entry) {
        entry = { jsonText: readDraft().value, loading: false, result: null, error: '', revision: 0, listeners: new Set(), pending: null };
        accounts.set(String(userId), entry);
      } else {
        const saved = readDraft();
        if (saved.ok && saved.value !== entry.jsonText) {
          entry.jsonText = saved.value;
          entry.revision++;
        }
      }
      const snapshot = () => ({ jsonText: entry.jsonText, loading: entry.loading, result: entry.result, error: entry.error, files: entry.files.state });
      const publish = () => entry.listeners.forEach((listener) => listener(snapshot()));
      entry.files ??= createFileImportSession(publish);
      const currentAccount = () => {
        try { return String(JSON.parse(storage.getItem('user') || '{}').id) === String(userId) && !!storage.getItem('token'); }
        catch { return false; }
      };
      const persist = () => {
        try {
          if (entry.jsonText.trim()) storage.setItem(key, entry.jsonText);
          else storage.removeItem(key);
        } catch {}
      };
      entry.listeners.add(receive);
      receive(snapshot());

      return {
        setDraft(value) {
          const next = String(value || '');
          const changed = next !== entry.jsonText;
          if (changed) {
            entry.jsonText = next;
            entry.revision++;
          }
          persist();
          if (changed) publish();
        },
        prepareFiles(files, parse) {
          if (!entry.loading && currentAccount()) return entry.files.prepare(files, parse);
        },
        clearFiles() { entry.files.clear(); },
        selectFileNote(row, checked) { entry.files.select(row, checked); },
        selectAllFileNotes(checked) { entry.files.selectAll(checked); },
        selectOnlyFileNotes(rows) { entry.files.selectOnly(rows); },
        submitFiles(importNotes) {
          if (!entry.loading) return entry.files.submit(importNotes, currentAccount);
        },
        submit(importNotes) {
          if (entry.files.busy()) return;
          if (entry.loading) return entry.pending;
          const submitted = entry.jsonText;
          const revision = entry.revision;
          let notes;
          entry.error = '';
          entry.result = null;
          if (!submitted.trim()) {
            entry.error = '请粘贴导出的 JSON 文件内容或笔记数组';
            publish();
            return;
          }
          try { notes = JSON.parse(submitted); }
          catch (error) {
            entry.error = `JSON 格式错误：${error?.message || '请检查括号与逗号'}`;
            publish();
            return;
          }
          persist();
          entry.loading = true;
          publish();
          entry.pending = (async () => {
            try {
              entry.result = await importNotes(notes);
              if ((entry.result?.created ?? 0) > 0 && (entry.result?.failed ?? 0) === 0 &&
                  entry.revision === revision && entry.jsonText === submitted) {
                // A newer draft may have been saved by another panel or tab.
                const saved = readDraft();
                entry.jsonText = saved.ok && saved.value !== submitted ? saved.value : '';
                entry.revision++;
                if (!saved.ok || saved.value === submitted) persist();
              }
            } catch (error) {
              entry.error = error?.message || '导入失败';
            } finally {
              entry.loading = false;
              entry.pending = null;
              publish();
            }
          })();
          return entry.pending;
        },
        unsubscribe() { entry.listeners.delete(receive); },
      };
    },
  };
}

export const importTasks = createImportTasks();
