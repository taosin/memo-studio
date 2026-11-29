export function createNotebookNotesLoader(loadPage, onChange) {
  let state = { items: [], loading: false, hasMore: false, error: '' };
  let selectedId = null;
  let version = 0;
  let offset = 0;
  const pageSize = 50;

  function publish(patch) {
    state = { ...state, ...patch };
    onChange(state);
  }

  async function load() {
    const requestVersion = version;
    publish({ loading: true, error: '' });
    try {
      const response = await loadPage(selectedId, pageSize, offset);
      if (requestVersion !== version) return;
      const items = Array.isArray(response) ? response : [];
      offset += items.length;
      // Offset pages can overlap when notes are edited while browsing.
      const byId = new Map(state.items.map((note) => [note.id, note]));
      for (const note of items) byId.set(note.id, note);
      publish({ items: [...byId.values()], hasMore: items.length === pageSize });
    } catch (error) {
      if (requestVersion === version) publish({ error: error?.message || '加载笔记失败' });
    } finally {
      if (requestVersion === version) publish({ loading: false });
    }
  }

  return {
    async select(id) {
      version++;
      selectedId = id;
      offset = 0;
      publish({ items: [], loading: false, hasMore: false, error: '' });
      if (id != null) await load();
    },
    async more() {
      if (selectedId == null || state.loading || !state.hasMore) return;
      await load();
    }
  };
}
