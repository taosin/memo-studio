<script>
  import { api } from "$lib/api.js";
  import { createNotebookNotesLoader } from "$lib/notebookNotes.js";
  import { goto } from "$app/navigation";
  import { onDestroy, onMount } from "svelte";
  import { RadioGroup } from 'bits-ui';
  import ToolDialog from '$lib/components/ui/ToolDialog.svelte';
  import Plus from '@lucide/svelte/icons/plus';

  let notebooks = [];
  let selectedNotebook = null;
  let notePage = { items: [], loading: false, hasMore: false, error: "" };
  const noteLoader = createNotebookNotesLoader(
    (id, limit, offset) => api.listNotebookNotes(id, limit, offset),
    (state) => { notePage = state; },
  );
  let loading = false;
  let listVersion = 0;
  let disposed = false;
  let mutation = '';
  let error = "";
  let toast = "";
  let newName = "";
  let createOpen = false;
  let editId = null;
  let editName = "";
  let editColor = "";

  const PRESET_COLORS = [
    "#21834e",
    "#3b82f6",
    "#f59e0b",
    "#ef4444",
    "#8b5cf6",
    "#ec4899",
    "#06b6d4",
    "#84cc16",
  ];

  let newColor = PRESET_COLORS[0];

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ""), 1500);
  }

  async function load() {
    if (disposed) return;
    const version = ++listVersion;
    loading = true;
    error = "";
    try {
      const response = await api.listNotebooks();
      if (version !== listVersion) return;
      notebooks = Array.isArray(response) ? response : [];
      if (selectedNotebook) {
        const selected = notebooks.find((nb) => nb.id === selectedNotebook.id);
        if (selected) selectedNotebook = selected;
        else selectNotebook(null);
      }
    } catch (e) {
      if (version !== listVersion) return;
      error = e?.message || "加载失败";
      if (String(error).includes("401") || String(error).includes("未登录")) {
        await goto("/login");
      }
    } finally {
      if (version === listVersion) loading = false;
    }
  }

  async function selectNotebook(nb) {
    selectedNotebook = nb;
    await noteLoader.select(nb?.id ?? null);
  }

  async function createNotebook() {
    if (mutation) return;
    const name = String(newName || "").trim();
    if (!name) {
      setToast("请输入笔记本名称");
      return;
    }
    mutation = 'create';
    try {
      await api.createNotebook({
        name,
        color: newColor || PRESET_COLORS[0],
        sort_order: notebooks.length,
      });
      setToast("已创建");
      newName = "";
      newColor = PRESET_COLORS[0];
      createOpen = false;
      await load();
    } catch (e) {
      setToast(e?.message || "创建失败");
    } finally {
      mutation = '';
    }
  }

  function openEdit(nb) {
    if (mutation) return;
    editId = nb.id;
    editName = nb.name;
    editColor = nb.color || PRESET_COLORS[0];
  }

  function cancelEdit() {
    if (mutation) return;
    resetEdit();
  }

  function resetEdit() {
    editId = null;
    editName = "";
    editColor = "";
  }

  async function saveEdit() {
    if (!editId || mutation) return;
    const id = editId;
    const name = String(editName || "").trim();
    if (!name) {
      setToast("笔记本名称不能为空");
      return;
    }
    mutation = 'save';
    try {
      const updated = await api.updateNotebook(id, {
        name,
        color: editColor,
      });
      setToast("已保存");
      if (selectedNotebook?.id === id) selectedNotebook = updated;
      if (editId === id) resetEdit();
      await load();
    } catch (e) {
      setToast(e?.message || "保存失败");
    } finally {
      mutation = '';
    }
  }

  async function deleteNotebook(id) {
    if (mutation) return;
    if (!confirm("确定删除该笔记本吗？笔记不会被删除，仅解除与笔记本的关联。"))
      return;
    mutation = `delete:${id}`;
    try {
      await api.deleteNotebook(id);
      setToast("已删除");
      if (selectedNotebook?.id === id) {
        await selectNotebook(null);
      }
      if (editId === id) resetEdit();
      await load();
    } catch (e) {
      setToast(e?.message || "删除失败");
    } finally { mutation = ''; }
  }

  function openCreate() { if (!mutation) createOpen = true; }
  function closeCreate() { if (!mutation) createOpen = false; }

  function formatDate(d) {
    try {
      return new Date(d).toLocaleString("zh-CN");
    } catch {
      return d;
    }
  }

  function refreshNotes() {
    load();
    if (selectedNotebook) noteLoader.select(selectedNotebook.id);
  }

  function refreshNotebooks(event) {
    if (event.detail?.collection === 'notebooks' && !mutation) refreshNotes();
  }

  onMount(load);
  onDestroy(() => {
    disposed = true;
    listVersion++;
    noteLoader.select(null);
  });
</script>

<svelte:window on:memo-workspace-note-updated={refreshNotes} on:memo-workspace-content-updated={refreshNotebooks} />

<svelte:head>
  <title>笔记本 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-notebooks">
  <div class="card">
    <div class="row">
      <h1 class="title">笔记本</h1>
      <a class="link" href="/">返回首页</a>
    </div>
    <p class="hint">
      将笔记归类到不同笔记本中，便于按主题管理。同一篇笔记可以属于多个笔记本。
    </p>
    <div class="toolbar">
      <button class="btn" on:click={openCreate} disabled={!!mutation}
        ><Plus size={16} />新建笔记本</button
      >
      <span class="muted">共 {notebooks.length} 个笔记本</span>
    </div>

    {#if error}
      <div class="error" role="alert">{error}</div>
    {/if}
    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}

    {#if loading && notebooks.length === 0}
      <div class="muted">加载中…</div>
    {:else if notebooks.length === 0}
      <div class="empty">暂无笔记本，点击「新建笔记本」创建第一个。</div>
    {:else}
      <div class="notebookGrid">
        {#each notebooks as nb (nb.id)}
          <div
            class="notebookCard"
            class:selected={selectedNotebook?.id === nb.id}
          >
            <button
              type="button"
              class="selectNotebook"
              aria-pressed={selectedNotebook?.id === nb.id}
              on:click={() => selectNotebook(nb)}
              disabled={!!mutation}
            >
              <span
                class="dot"
                style="background: {nb.color || 'var(--accent)'}"
                title={nb.color || ""}
              ></span>
              <span class="name">{nb.name}</span>
              <span class="count">{nb.note_count ?? 0} 条笔记</span>
            </button>
              <div class="actions">
                <button class="mini" on:click={() => openEdit(nb)} disabled={!!mutation}>编辑</button>
                <button
                  class="mini danger"
                  disabled={!!mutation}
                  on:click={() => deleteNotebook(nb.id)}>{mutation === `delete:${nb.id}` ? '删除中…' : '删除'}</button
                >
              </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>

  {#if selectedNotebook}
    <div class="card notesCard">
      <div class="row">
        <div class="title">
          <span
            class="dot small"
            style="background: {selectedNotebook.color ||
              'var(--accent)'}"
          ></span>
          {selectedNotebook.name} 中的笔记
        </div>
        <button class="btn ghost" on:click={() => selectNotebook(null)} disabled={!!mutation}
          >关闭</button
        >
      </div>
      {#if notePage.error}
        <div class="error" role="alert">
          {notePage.error}
          <button class="mini" on:click={() => notePage.items.length ? noteLoader.more() : selectNotebook(selectedNotebook)} disabled={notePage.loading}>重试</button>
        </div>
      {/if}
      {#if notePage.loading && notePage.items.length === 0}
        <div class="muted">加载中…</div>
      {:else if notePage.items.length === 0 && !notePage.error}
        <div class="empty">该笔记本下暂无笔记。</div>
      {:else}
        <ul class="noteList">
          {#each notePage.items as note (note.id)}
            <li class="noteItem">
              <a href="/?note={note.id}" class="noteLink">
                <span class="noteTitle">{note.title || "无标题"}</span>
                {#if note.tags?.length}
                  <span class="noteTags">
                    {#each note.tags as t}
                      <span
                        class="tag"
                        style="--tag-color: {t.color || 'var(--accent)'}"
                        >{t.name}</span
                      >
                    {/each}
                  </span>
                {/if}
                <span class="noteDate">{formatDate(note.updated_at)}</span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
      {#if notePage.hasMore}
        <button class="btn ghost loadMore" disabled={notePage.loading} on:click={() => noteLoader.more()}>
          {notePage.loading ? "加载中…" : "加载更多"}
        </button>
      {/if}
    </div>
  {/if}
</div>

<ToolDialog open={createOpen} title="新建笔记本" description="创建分类，按主题整理笔记。" busy={!!mutation} message={toast} onClose={closeCreate}>
    <form on:submit|preventDefault={createNotebook}>
      <label class="label" for="new-nb-name">名称</label>
      <input
        id="new-nb-name"
        class="input"
        bind:value={newName}
        disabled={!!mutation}
        placeholder="例如：工作、学习、生活"
        required
      />
      <label class="label" for="new-nb-color">颜色</label>
      <RadioGroup.Root bind:value={newColor} class="tool-color-group" aria-label="笔记本颜色" disabled={!!mutation}>
        {#each PRESET_COLORS as c}
          <RadioGroup.Item value={c} class="tool-color-choice" style="--swatch: {c}" aria-label={c} />
        {/each}
      </RadioGroup.Root>
      <input
        id="new-nb-color"
        type="text"
        class="input"
        bind:value={newColor}
        disabled={!!mutation}
        placeholder={PRESET_COLORS[0]}
      />
      <div class="modalActions">
        <button type="button" class="btn ghost" on:click={closeCreate} disabled={!!mutation}
          >取消</button
        >
        <button type="submit" class="btn" disabled={!!mutation}>{mutation === 'create' ? "创建中…" : "创建"}</button>
      </div>
    </form>
</ToolDialog>

<ToolDialog open={editId !== null} title="编辑笔记本" description="调整名称和颜色，笔记仍保留在原来的分类中。" busy={!!mutation} message={toast} onClose={cancelEdit}>
  <form on:submit|preventDefault={saveEdit}>
    <label class="label" for="edit-nb-name">名称</label>
    <input id="edit-nb-name" class="input" bind:value={editName} disabled={!!mutation} required />
    <label class="label" for="edit-nb-color">颜色</label>
    <RadioGroup.Root bind:value={editColor} class="tool-color-group" aria-label="笔记本颜色" disabled={!!mutation}>
      {#each PRESET_COLORS as c}
        <RadioGroup.Item value={c} class="tool-color-choice" style="--swatch: {c}" aria-label={c} />
      {/each}
    </RadioGroup.Root>
    <input id="edit-nb-color" class="input" bind:value={editColor} disabled={!!mutation} placeholder={PRESET_COLORS[0]} />
    <div class="modalActions">
      <button type="button" class="btn ghost" on:click={cancelEdit} disabled={!!mutation}>取消</button>
      <button type="submit" class="btn" disabled={!!mutation}>{mutation === 'save' ? '保存中…' : '保存'}</button>
    </div>
  </form>
</ToolDialog>
