// Parsed files stay in memory for the active account while the user switches tools.
const empty = () => ({
  phase: 'idle', names: [], notes: [], excluded: new Set(), issues: [], report: null, error: '', processed: 0,
});

const batchSize = 200;

export function createFileImportSession(publish) {
  let state = empty();
  const set = (change) => { state = { ...state, ...change }; publish(); };
  const busy = () => state.phase === 'reading' || state.phase === 'sending';

  async function prepare(files, parse) {
    if (busy() || !files.length) return;
    set({ ...empty(), phase: 'reading', names: files.map((file) => file.name) });
    try {
      const { notes, issues } = await parse(files);
      set({ phase: 'ready', notes, issues });
    } catch (error) {
      set({ phase: 'ready', error: error?.message || '读取文件失败，请重新选择文件' });
    }
  }

  async function submit(send, currentAccount) {
    if (busy() || !state.notes.length) return;
    const allRows = state.notes;
    const rows = allRows.filter((row) => !state.excluded.has(row));
    if (!rows.length) return;
    const retry = [];
    const report = { created: 0, unresolved: [...(state.report?.unresolved || [])], failures: [] };
    set({ phase: 'sending', error: '', report: null, processed: 0 });
    let error = '';
    for (let start = 0; start < rows.length; start += batchSize) {
      if (!currentAccount()) {
        error = '登录账号已变化。请用原账号返回，继续导入剩余笔记。';
        retry.push(...rows.slice(start));
        break;
      }
      const batch = rows.slice(start, start + batchSize);
      try {
        const response = await send(batch.map(({ note }) => note));
        const errors = response?.errors ?? [];
        const failed = new Set(errors.map(({ index }) => index));
        if (!Number.isInteger(response?.created) || response.created < 0 ||
            response.total !== batch.length || response.created + failed.size !== batch.length ||
            response.failed !== failed.size || errors.length !== failed.size || [...failed].some((i) => !Number.isInteger(i) || i < 1 || i > batch.length)) {
          throw new Error('服务器返回的导入数量异常');
        }
        report.created += response.created;
        for (const { index, message } of errors) {
          const row = batch[index - 1];
          retry.push(row);
          report.failures.push({ path: row.path, message });
        }
        set({ processed: start + batch.length });
      } catch (cause) {
        error = cause?.message || '导入请求中断';
        // A lost response may follow a committed write. Never replay that batch by default.
        if ([400, 401, 403, 413, 429].includes(cause?.status)) retry.push(...batch);
        else report.unresolved.push(...batch.map(({ path, note }) => ({ path, message: note.title || note.content?.slice(0, 60) || '无标题' })));
        retry.push(...rows.slice(start + batch.length));
        break;
      }
    }
    const remaining = new Set([...retry, ...state.excluded]);
    set({ phase: 'ready', notes: allRows.filter((row) => remaining.has(row)), report, error });
  }

  return {
    get state() { return state; },
    busy, prepare, submit,
    select(row, checked) {
      if (busy()) return;
      const excluded = new Set(state.excluded);
      if (checked) excluded.delete(row);
      else excluded.add(row);
      set({ excluded });
    },
    selectAll(checked) {
      if (!busy()) set({ excluded: checked ? new Set() : new Set(state.notes) });
    },
    selectOnly(rows) {
      if (busy()) return;
      const matches = new Set(rows);
      set({ excluded: new Set(state.notes.filter((row) => !matches.has(row))) });
    },
    clear() { if (!busy()) set(empty()); },
  };
}
