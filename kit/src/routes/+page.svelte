<script>
  import { onDestroy, onMount, tick } from 'svelte';
  import { Dialog } from 'bits-ui';
  import PenLine from '@lucide/svelte/icons/pen-line';
  import Eye from '@lucide/svelte/icons/eye';
  import Search from '@lucide/svelte/icons/search';
  import Hash from '@lucide/svelte/icons/hash';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Shuffle from '@lucide/svelte/icons/shuffle';
  import Copy from '@lucide/svelte/icons/copy';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import Pin from '@lucide/svelte/icons/pin';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import X from '@lucide/svelte/icons/x';
  import Check from '@lucide/svelte/icons/check';
  import Plus from '@lucide/svelte/icons/plus';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import { api } from '$lib/api.js';
  import { buildHeatmap } from '$lib/heatmap.js';
  import { renderMiniMarkdown } from '$lib/miniMarkdown.js';
  import { notesStore, tagsStore } from '$lib/stores.js';
  import { afterNavigate, goto } from '$app/navigation';

  let input = '';
  let notes = []; // 当前展示数据（可能来自搜索）
  let tags = [];

  let selectedTag = '';
  let searchQ = '';
  let loading = false;
  let saving = false;
  let draftKey = '';
  let editDraftKey = '';
  let loadingMore = false;
  let hasMore = false;
  let nextOffset = 0;
  let requestVersion = 0;
  const pageSize = 50;
  let error = '';
  let toast = '';

  let heat = { cells: [], max: 0 };

  let inputEl;
  let notesHeading;
  let editInputEl;
  let composerMode = 'write';
  let filtersOpen = false;
  let editReturnFocus;
  let reviewReturnFocus;
  let reviewVersion = 0;
  let reviewSkipRestore = false;
  let reviewOpen = false;
  let reviewLoading = false;
  let reviewText = '';
  let editOpen = false;
  let editId = null;
  let editText = '';
  let editManualTags = [];
  let editTitle = '';
  let editPinned = false;
  let editNotebookIDs = [];
  let editResourceIDs = [];
  let editResources = [];
  let notebooks = [];
  let resourceChoices = [];
  let resourceOffset = 0;
  let resourceTotal = 0;
  let editLoading = false;
  let editError = '';
  let editOptionsReady = false;
  let editVersion = 0;

  let debounceTimer;
  let draftTimer;
  let disposed = false;
  let mounted = false;
  let requestedNoteID = null;
  let noteNavigationVersion = 0;
  let suspendedEdit = false;

  async function setComposerMode(mode) {
    composerMode = mode;
    if (mode === 'write') { await tick(); inputEl?.focus(); }
  }

  function currentFocus() {
    if (typeof document === 'undefined') return null;
    const element = document.activeElement;
    return element !== document.body && element !== document.documentElement ? element : null;
  }

  function restoreDialogFocus(event, target, skip = false) {
    event.preventDefault();
    if (disposed || skip) return;
    if (target?.isConnected && !target.disabled && !target.closest('[hidden], [inert], [aria-hidden="true"]')) target.focus();
    else notesHeading?.focus();
  }

  function restoreEditFocus(event) { restoreDialogFocus(event, editReturnFocus, suspendedEdit); }
  function restoreReviewFocus(event) { restoreDialogFocus(event, reviewReturnFocus, reviewSkipRestore); }
  function guardEditDismiss(event) { if (saving) event.preventDefault(); }
  function onEditOpenChange(open) { if (!open) closeEdit(); }

  async function copyNote(note) {
    try { await navigator.clipboard.writeText(note.content || ''); setToast('已复制笔记'); }
    catch { setToast('暂时无法复制，请选择正文手动复制'); }
  }

  function persistDraft() {
    if (!draftKey) return;
    try { localStorage.setItem(draftKey, String(input || '')); } catch {}
  }


  function persistEditDraft() {
    if (!editDraftKey || !editOpen || !editId) return;
    try {
      localStorage.setItem(editDraftKey, JSON.stringify({
        id: editId, title: editTitle, content: editText, pinned: editPinned,
        notebook_ids: editNotebookIDs,
        resources: availableResources.filter((r) => editResourceIDs.includes(r.id)),
        tags: [...new Set([...editManualTags, ...extractTags(editText)])].map((name) => ({ name })),
      }));
    } catch {}
  }

  function preserveSessionDrafts() { persistDraft(); persistEditDraft(); }

  function clearEditDraft(id) {
    try {
      const saved = JSON.parse(localStorage.getItem(editDraftKey) || 'null');
      if (saved?.id === id) localStorage.removeItem(editDraftKey);
    } catch {}
  }

  function extractTags(text) {
    const matches = String(text || '').match(/#([\p{L}\p{N}_-]+)/gu) || [];
    return [...new Set(matches.map((m) => m.slice(1)))];
  }

  function setToast(msg) {
    toast = msg;
    if (!msg) return;
    setTimeout(() => {
      if (toast === msg) toast = '';
    }, 1800);
  }

  async function reload() {
    if (disposed) return;
    const version = ++requestVersion;
    loading = true;
    loadingMore = false;
    error = '';
    try {
      const [ns, ts] = await Promise.all([
        api.listNotes({ limit: pageSize, offset: 0, q: searchQ.trim(), tag: selectedTag }),
        api.listTags(true)
      ]);
      if (version !== requestVersion) return;
      notes = Array.isArray(ns) ? ns : [];
      nextOffset = notes.length;
      hasMore = notes.length === pageSize;
      tags = Array.isArray(ts) ? ts : [];
      notesStore.set(notes);
      tagsStore.set(tags);
      heat = buildHeatmap(notes, 98);
    } catch (e) {
      if (version !== requestVersion) return;
      error = e?.message || '加载失败';
    } finally {
      if (version === requestVersion) loading = false;
    }
  }

  async function loadMore() {
    if (loading || loadingMore || !hasMore) return;
    const version = requestVersion;
    loadingMore = true;
    error = '';
    try {
      const page = await api.listNotes({ limit: pageSize, offset: nextOffset, q: searchQ.trim(), tag: selectedTag });
      if (version !== requestVersion) return;
      const rows = Array.isArray(page) ? page : [];
      nextOffset += rows.length;
      hasMore = rows.length === pageSize;
      const seen = new Set(notes.map((n) => n.id));
      notes = [...notes, ...rows.filter((n) => !seen.has(n.id))];
      notesStore.set(notes);
      heat = buildHeatmap(notes, 98);
    } catch (e) {
      if (version === requestVersion) error = e?.message || '加载失败，请重试';
    } finally {
      if (version === requestVersion) loadingMore = false;
    }
  }

  function selectTag(tag) {
    if (tag === selectedTag) return;
    clearTimeout(debounceTimer);
    const url = new URL(window.location.href);
    if (tag) url.searchParams.set('tag', tag);
    else url.searchParams.delete('tag');
    return goto(`${url.pathname}${url.search}${url.hash}`, { keepFocus: true, noScroll: true });
  }

  function toolURL(tool) {
    const params = new URLSearchParams(window.location.search);
    params.set('tool', tool);
    return `/?${params}${window.location.hash || ''}`;
  }

  function noteIDFrom(params) {
    const value = params.get('note');
    const id = value && /^\d+$/.test(value) ? Number(value) : null;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  function savedEditDraft() {
    try { return JSON.parse(localStorage.getItem(editDraftKey) || 'null'); } catch { return null; }
  }

  async function loadRequestedEdit(id) {
    const version = ++noteNavigationVersion;
    const saved = savedEditDraft();
    try {
      const note = await api.getNote(id);
      if (disposed || version !== noteNavigationVersion) return;
      openEdit(saved?.id === note.id ? { ...note, ...saved } : note);
      if (saved?.id === note.id) setToast('已恢复未保存的编辑，请确认后保存');
      if (new URLSearchParams(window.location.search).get('tool')) {
        suspendedEdit = editOpen;
        editOpen = false;
      }
    } catch (e) {
      if (!disposed && version === noteNavigationVersion) error = e?.message || '笔记不存在或无权限；未保存编辑仍保留在此设备';
    }
  }

  function refreshWorkspaceNotes() {
    clearTimeout(debounceTimer);
    reload();
  }

  afterNavigate(({ to }) => {
    if (!mounted || disposed || !to) return;
    reviewVersion++;
    reviewLoading = false;
    if (reviewOpen) { reviewSkipRestore = true; reviewOpen = false; }
    const tag = to.url.searchParams.get('tag') || '';
    if (tag !== selectedTag) {
      selectedTag = tag;
      refreshWorkspaceNotes();
    }
    const noteID = noteIDFrom(to.url.searchParams);
    const noteChanged = noteID !== requestedNoteID;
    if (noteChanged) {
      requestedNoteID = noteID;
      noteNavigationVersion++;
      if (noteID) { persistEditDraft(); loadRequestedEdit(noteID); }
    }
    if (to.url.searchParams.get('tool')) {
      if (editOpen) {
        persistEditDraft();
        suspendedEdit = true;
        editOpen = false;
        editVersion++;
      }
    } else if (suspendedEdit && (!noteChanged || !noteID)) {
      suspendedEdit = false;
      editOpen = true;
      loadEditOptions();
    }
  });

  async function submit() {
    if (saving) return;
    const text = String(input || '');
    if (!text.trim()) return;
    saving = true;
    error = '';
    try {
      const tgs = extractTags(text);
      // 乐观更新：先塞一条到顶部，提升体感
      const optimistic = {
        id: `tmp_${Date.now()}`,
        content: text,
        created_at: new Date().toISOString(),
        tags: tgs.map((name) => ({ id: `tmp_${name}`, name, color: 'rgba(34,197,94,0.6)' }))
      };
      notes = [optimistic, ...notes];
      heat = buildHeatmap(notes, 98);

      const created = await api.createNote({ content: text, tags: tgs });
      if (disposed) return;
      notes = notes.map((n) => n.id === optimistic.id ? created : n);
      notesStore.set(notes);
      input = '';
      composerMode = 'write';
      clearTimeout(draftTimer);
      try { if (localStorage.getItem(draftKey) === text) localStorage.removeItem(draftKey); } catch {}
      setToast('已保存');
      await reload();
    } catch (e) {
      notes = notes.filter((n) => !String(n.id).startsWith('tmp_'));
      heat = buildHeatmap(notes, 98);
      error = e?.message || '保存失败';
    } finally {
      saving = false;
    }
  }

  async function doSearch() {
    clearTimeout(debounceTimer);
    await reload();
  }

  function scheduleSearch() {
    // 注意：不要用 `$:` 里读写 debounceTimer，会造成自触发循环导致闪烁/崩溃
    clearTimeout(debounceTimer);
    requestVersion++;
    loadingMore = false;
    hasMore = false;
    debounceTimer = setTimeout(() => {
      doSearch();
    }, 300);
  }

  function clearSearch() {
    searchQ = '';
    scheduleSearch();
  }

  function onReviewOpenChange(open) {
    reviewOpen = open;
    if (!open) {
      reviewVersion++;
      reviewLoading = false;
    }
  }

  async function randomReview() {
    if (reviewLoading || saving) return;
    const version = ++reviewVersion;
    if (!reviewOpen) reviewReturnFocus = currentFocus();
    reviewSkipRestore = false;
    reviewLoading = true;
    error = '';
    try {
      const r = await api.randomReview({ limit: 1, tag: selectedTag || '' });
      if (disposed || version !== reviewVersion) return;
      if (Array.isArray(r) && r[0]) {
        reviewText = String(r[0].content || r[0].title || '').slice(0, 1200);
        reviewOpen = true;
      } else {
        setToast('没有可回顾的笔记');
      }
    } catch (e) {
      if (!disposed && version === reviewVersion) error = e?.message || '回顾失败';
    } finally {
      if (version === reviewVersion) reviewLoading = false;
    }
  }

  async function loadEditOptions(moreResources = false) {
    const version = ++editVersion;
    if (!moreResources) {
      // Keep selected rows visible when the first page is refreshed after visiting a tool.
      editResources = [...new Map([...editResources, ...resourceChoices].map((r) => [r.id, r])).values()]
        .filter((r) => editResourceIDs.includes(r.id));
    }
    editLoading = true;
    editError = '';
    editOptionsReady = false;
    try {
      const [nbs, resources] = await Promise.all([
        moreResources ? Promise.resolve(notebooks) : api.listNotebooks(),
        api.listResources(50, moreResources ? resourceOffset : 0),
      ]);
      if (version !== editVersion) return;
      notebooks = Array.isArray(nbs) ? nbs : [];
      const existingNotebooks = new Set(notebooks.map((nb) => nb.id));
      editNotebookIDs = editNotebookIDs.filter((id) => existingNotebooks.has(id));
      const rows = resources?.items || [];
      resourceChoices = moreResources ? [...resourceChoices, ...rows] : rows;
      resourceOffset = (moreResources ? resourceOffset : 0) + rows.length;
      resourceTotal = resources?.total || 0;
      editOptionsReady = true;
    } catch (e) { if (version === editVersion) editError = e?.message || '加载分类和附件失败'; }
    finally { if (version === editVersion) editLoading = false; }
  }

  function openEdit(note) {
    if (!note || saving || String(note.id ?? '').startsWith('tmp_')) return;
    if (!editOpen && !suspendedEdit) editReturnFocus = currentFocus();
    noteNavigationVersion++;
    reviewVersion++;
    reviewLoading = false;
    editId = note.id;
    editText = note.content || '';
    editTitle = note.title || '';
    editPinned = !!note.pinned;
    editNotebookIDs = [...(note.notebook_ids || [])];
    editResources = note.resources || [];
    editResourceIDs = editResources.map((r) => r.id);
    const inlineTags = new Set(extractTags(editText));
    editManualTags = (note.tags || []).map((t) => t.name).filter((name) => name && !inlineTags.has(name));
    suspendedEdit = false;
    editOpen = true;
    loadEditOptions();
  }

  function closeEdit() {
    if (saving) return;
    clearEditDraft(editId);
    suspendedEdit = false;
    editOpen = false;
    noteNavigationVersion++;
    editVersion++;
  }

  $: availableResources = [...new Map([...editResources, ...resourceChoices].map((r) => [r.id, r])).values()];

  async function saveEdit() {
    if (saving || editLoading || !editOptionsReady) return;
    const text = String(editText || '');
    if (!editId) return;
    if (!text.trim() && !editTitle.trim()) {
      setToast('标题和内容不能同时为空');
      return;
    }
    saving = true;
    error = '';
    try {
      const tgs = [...new Set([...editManualTags, ...extractTags(text)])];
      await api.updateNote(editId, { title: editTitle, content: text, tags: tgs, pinned: editPinned, notebook_ids: editNotebookIDs, resource_ids: editResourceIDs });
      if (disposed) return;
      clearEditDraft(editId);
      setToast('已更新');
      suspendedEdit = false;
      editOpen = false;
      editId = null;
      await reload();
    } catch (e) {
      editError = e?.message || '更新失败';
    } finally {
      saving = false;
    }
  }

  async function removeNote(noteId) {
    if (saving || !confirm('确定删除这条笔记吗？')) return;
    saving = true;
    error = '';
    try {
      await api.deleteNote(noteId);
      setToast('已删除');
      await reload();
    } catch (e) {
      error = e?.message || '删除失败';
    } finally {
      saving = false;
    }
  }

  $: filtered = notes.filter((n) => {
    if (!selectedTag) return true;
    const ns = (n.tags || []).map((t) => t.name);
    return ns.includes(selectedTag);
  });

  onDestroy(() => {
    disposed = true;
    if (draftTimer) persistDraft();
    persistEditDraft();
    if (typeof window !== 'undefined') {
      window.removeEventListener('memo-auth-expiring', preserveSessionDrafts);
      window.removeEventListener('memo-workspace-content-updated', refreshWorkspaceNotes);
    }
    requestVersion++;
    editVersion++;
    noteNavigationVersion++;
    clearTimeout(debounceTimer);
    clearTimeout(draftTimer);
  });

  onMount(async () => {
    // 未登录：跳转登录页
    try {
      const t = localStorage.getItem('token') || '';
      if (!t) {
        await goto('/login');
        return;
      }
    } catch {
      await goto('/login');
      return;
    }

    // 草稿按账号隔离，避免切换账号后显示他人的未提交内容。
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      draftKey = user.id ? `memo_draft_v2_${user.id}` : '';
      editDraftKey = user.id ? `memo_edit_draft_v1_${user.id}` : '';
      const draft = draftKey ? localStorage.getItem(draftKey) || '' : '';
      if (String(input || '').trim() === '' && String(draft).trim() !== '') {
        input = draft;
      }
    } catch {}

    window.addEventListener('memo-auth-expiring', preserveSessionDrafts);
    window.addEventListener('memo-workspace-content-updated', refreshWorkspaceNotes);
    const params = new URLSearchParams(window.location.search);
    selectedTag = params.get('tag') || '';
    requestedNoteID = noteIDFrom(params);
    mounted = true;
    const noteID = requestedNoteID || savedEditDraft()?.id;
    await Promise.all([reload(), noteID ? loadRequestedEdit(noteID) : Promise.resolve()]);
    if (!disposed && !editOpen && !new URLSearchParams(window.location.search).get('tool')) inputEl?.focus();
  });
</script>

<svelte:head><title>我的笔记 - Memo Studio</title></svelte:head>

<section class="notes-page" aria-labelledby="notes-heading">
  <header class="page-heading">
    <div>
      <h1 id="notes-heading" bind:this={notesHeading} tabindex="-1">我的笔记</h1>
    </div>
    <button class="button subtle review-button" on:click={randomReview} disabled={loading || saving || reviewLoading}>
      <Shuffle size={16} aria-hidden="true" /> 随机回顾
    </button>
  </header>

  <section class="composer" aria-label="写笔记">
    <div class="composer-top">
      <span class="composer-label"><PenLine size={17} aria-hidden="true" /> 新建笔记</span>
      <div class="editor-switch" role="group" aria-label="编辑模式">
        <button class:active={composerMode === 'write'} aria-pressed={composerMode === 'write'} on:click={() => setComposerMode('write')}>
          <PenLine size={14} aria-hidden="true" /> 写作
        </button>
        <button class:active={composerMode === 'preview'} aria-pressed={composerMode === 'preview'} on:click={() => setComposerMode('preview')}>
          <Eye size={14} aria-hidden="true" /> 预览
        </button>
      </div>
    </div>
    {#if composerMode === 'write'}
      <textarea
        class="composer-input"
        aria-label="写一条笔记"
        bind:value={input}
        bind:this={inputEl}
        rows="3"
        placeholder="记录想法… 使用 #标签 分类。"
        disabled={saving}
        on:input={() => {
          clearTimeout(draftTimer);
          draftTimer = setTimeout(persistDraft, 250);
        }}
        on:keydown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            submit();
          }
        }}
      ></textarea>
    {:else}
      <div class="markdown-preview" aria-label="Markdown 预览">
        {#if input.trim()}{@html renderMiniMarkdown(input)}{:else}<p class="preview-empty">暂无内容。切换到写作后开始记录。</p>{/if}
      </div>
    {/if}
    <div class="composer-footer">
      <span class="writing-hint">支持 Markdown <span class="keyboard-hint">· Ctrl / ⌘ + Enter</span></span>
      <button class="button primary" on:click={submit} disabled={saving || !input.trim()}>
        {#if saving}<RefreshCw size={15} class="spinning" aria-hidden="true" />{:else}<Plus size={17} aria-hidden="true" />{/if}
        {saving ? '保存中…' : '保存笔记'}
      </button>
    </div>
  </section>

  <div class="find-notes">
    <form class="search-bar" role="search" on:submit|preventDefault={doSearch}>
      <label class="search-field">
        <Search size={17} aria-hidden="true" />
        <input aria-label="搜索笔记" bind:value={searchQ} placeholder="搜索笔记…" on:input={scheduleSearch} />
        {#if searchQ}<button type="button" class="icon-button" aria-label="清空搜索" on:click={clearSearch}><X size={15} aria-hidden="true" /></button>{/if}
      </label>
      <button class="button subtle search-submit" type="submit" disabled={loading || saving}>搜索</button>
      <button class="icon-button refresh-button" type="button" on:click={reload} disabled={loading || saving} aria-label="刷新笔记" title="刷新笔记"><RefreshCw size={17} aria-hidden="true" /></button>
    </form>

    <details class="filter-panel" bind:open={filtersOpen}>
      <summary>
        <span class="filter-label"><Hash size={15} aria-hidden="true" /> 标签与记录</span>
        <span class="filter-summary">{selectedTag ? `#${selectedTag}` : '全部笔记'}</span>
        <ChevronDown size={15} class="disclosure-icon" aria-hidden="true" />
      </summary>
      <div class="filter-content">
        <div class="filter-tags" role="group" aria-label="按标签筛选">
          <button class="tag-filter" class:selected={!selectedTag} aria-pressed={!selectedTag} on:click={() => selectTag('')}>全部</button>
          {#each tags as tag (tag.id)}
            <button class="tag-filter" class:selected={selectedTag === tag.name} aria-pressed={selectedTag === tag.name} on:click={() => selectTag(tag.name)} title={tag.name}>
              <span>#{tag.name}</span>{#if typeof tag.note_count === 'number'}<span class="tag-count">{tag.note_count}</span>{/if}
            </button>
          {/each}
          {#if tags.length === 0}<span class="quiet">在正文中加入 #标签，就能在这里找到它。</span>{/if}
        </div>
        <div class="activity">
          <div class="activity-heading"><span>记录足迹</span><span>已加载的近 98 天</span></div>
          <div class="heatmap" role="img" aria-label="近 98 天已加载笔记的记录频率">
            {#each heat.cells as cell (cell.date)}
              <span class="heat-cell" title={`${cell.date} · ${cell.count} 条`} style={`--heat-strength:${cell.count ? 20 + 80 * cell.count / heat.max : 0}%`}></span>
            {/each}
          </div>
        </div>
      </div>
    </details>
    {#if selectedTag}
      <div class="active-filter"><span>正在查看 <strong>#{selectedTag}</strong></span><button on:click={() => selectTag('')} aria-label="清除标签筛选"><X size={13} aria-hidden="true" /> 清除</button></div>
    {/if}
  </div>

  {#if error}<div class="feedback error" role="alert">{error}</div>{/if}
  {#if toast}<div class="feedback toast" role="status"><Check size={16} aria-hidden="true" />{toast}</div>{/if}

  <section class="timeline" aria-label="笔记时间线" aria-busy={loading}>
    <div class="timeline-heading"><h2>{selectedTag || searchQ.trim() ? '筛选结果' : '最近的记录'}</h2><span>{loading ? '正在加载' : `${filtered.length} 条已加载`}</span></div>
    {#if loading}
      <div class="empty-state loading-state" role="status"><RefreshCw size={22} class="spinning" aria-hidden="true" /><p>正在加载笔记…</p></div>
    {:else if filtered.length === 0}
      <div class="empty-state">
        <div class="empty-icon"><PenLine size={24} aria-hidden="true" /></div>
        <h3>{selectedTag || searchQ.trim() ? '没有匹配的笔记' : '还没有笔记'}</h3>
        {#if searchQ.trim()}
          <p>试试原文中的完整词或短句，也可以清除搜索条件。</p>
        {:else}
          <p>{selectedTag ? '清除标签筛选可查看全部笔记。' : '在上方写下内容，创建第一条笔记。'}</p>
        {/if}
      </div>
    {:else}
      <div class="note-list">
        {#each filtered as note (note.id)}
          <article class="note-card" class:pinned={note.pinned} on:dblclick={(event) => {
            if (!event.target.closest('a,button')) openEdit(note);
          }}>
            <div class="note-meta">
              <time datetime={note.created_at}>{new Date(note.created_at).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
              {#if note.pinned}<span class="pin-label"><Pin size={12} aria-hidden="true" /> 置顶</span>{/if}
              {#if String(note.id).startsWith('tmp_')}<span class="quiet">保存中…</span>{/if}
            </div>
            {#if note.title}<h3 class="note-title">{note.title}</h3>{/if}
            <div class="note-body">{@html renderMiniMarkdown(note.content)}</div>
            <div class="note-footer">
              {#if note.tags?.length || note.resources?.length || note.notebook_ids?.length}
                <div class="note-footer-context">
                  {#if note.tags?.length}
                    <div class="note-tags" aria-label="笔记标签">
                      {#each note.tags as tag (tag.id)}
                        <button on:click={() => selectTag(tag.name)} title={`查看 #${tag.name} 的笔记`}>#{tag.name}</button>
                      {/each}
                    </div>
                  {/if}
                  {#if note.resources?.length || note.notebook_ids?.length}
                    <div class="note-relations">
                      {#if note.resources?.length}<span><Paperclip size={13} aria-hidden="true" /> {note.resources.length} 个附件</span>{/if}
                      {#if note.notebook_ids?.length}<span><BookOpen size={13} aria-hidden="true" /> {note.notebook_ids.length} 个笔记本</span>{/if}
                    </div>
                  {/if}
                </div>
              {/if}
              <div class="note-actions" aria-label="笔记操作">
                <button on:click={() => copyNote(note)}><Copy size={13} aria-hidden="true" /> 复制</button>
                {#if !String(note.id).startsWith('tmp_')}
                  <button on:click={() => openEdit(note)} disabled={saving}><Pencil size={13} aria-hidden="true" /> 编辑</button>
                  <button class="danger-action" on:click={() => removeNote(note.id)} disabled={saving}><Trash2 size={13} aria-hidden="true" /> 删除</button>
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>
    {/if}
    {#if !loading && notes.length > 0}
      <footer class="timeline-footer">
        <span>已加载 {notes.length} 条</span>
        {#if hasMore}<button class="button subtle" on:click={loadMore} disabled={loadingMore}><ArrowDown size={15} aria-hidden="true" />{loadingMore ? '加载中…' : '加载更多'}</button>{:else}<span>已显示全部结果</span>{/if}
      </footer>
    {/if}
  </section>
</section>

<Dialog.Root open={reviewOpen} onOpenChange={onReviewOpenChange}>
  <Dialog.Portal>
    <Dialog.Overlay class="memo-dialog-overlay" />
    <Dialog.Content class="memo-dialog memo-review-dialog" onCloseAutoFocus={restoreReviewFocus}>
      <div class="dialog-header">
        <Dialog.Title class="memo-dialog-title">随机回顾</Dialog.Title>
        <Dialog.Close class="memo-dialog-close" aria-label="关闭随机回顾"><X size={19} aria-hidden="true" /></Dialog.Close>
      </div>
      <Dialog.Description class={selectedTag ? 'memo-dialog-description' : 'memo-visually-hidden'}>{selectedTag ? `标签：#${selectedTag}` : '随机选取的笔记正文'}</Dialog.Description>
      <div class="review-body">{reviewText}</div>
      <div class="dialog-footer">
        <Dialog.Close class="memo-dialog-secondary">关闭</Dialog.Close>
        <button class="button primary" on:click={randomReview} disabled={reviewLoading || saving}><Shuffle size={15} aria-hidden="true" />{reviewLoading ? '加载中…' : '再来一条'}</button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<Dialog.Root open={editOpen} onOpenChange={onEditOpenChange}>
  <Dialog.Portal>
    <Dialog.Overlay class="memo-dialog-overlay" />
    <Dialog.Content class="memo-dialog" onCloseAutoFocus={restoreEditFocus} onEscapeKeydown={guardEditDismiss} onInteractOutside={guardEditDismiss} onOpenAutoFocus={(event) => { event.preventDefault(); editInputEl?.focus(); }}>
      <div class="dialog-header">
        <Dialog.Title class="memo-dialog-title">编辑笔记</Dialog.Title>
        <Dialog.Close class="memo-dialog-close" disabled={saving} aria-label="关闭编辑"><X size={19} aria-hidden="true" /></Dialog.Close>
      </div>
      <Dialog.Description class="memo-visually-hidden">修改笔记正文、标签、笔记本与附件。</Dialog.Description>
      <div class="edit-fields">
        <label class="edit-label">标题 <span>可选</span><input class="edit-title" bind:value={editTitle} maxlength="200" disabled={saving} placeholder="给这条笔记起个名字" /></label>
        <label class="edit-label">正文<textarea class="edit-body" aria-label="笔记正文" bind:this={editInputEl} disabled={saving} bind:value={editText} rows="5" placeholder="继续写下你的想法… 支持 #标签" on:keydown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); saveEdit(); } }}></textarea></label>
        <label class="pin-choice"><input type="checkbox" bind:checked={editPinned} disabled={saving} /><Pin size={14} aria-hidden="true" /> 置顶这条笔记</label>
        {#if editError}<div class="feedback error" role="alert">{editError}<button class="inline-action" on:click={() => loadEditOptions()}>重试</button></div>{/if}
        {#if editLoading}<p class="quiet" role="status">正在加载分类和附件…</p>{/if}
        <fieldset class="association-field" disabled={saving || editLoading}>
          <legend><BookOpen size={14} aria-hidden="true" /> 笔记本</legend>
          <div class="association-choices">{#each notebooks as notebook (notebook.id)}<label class="association-choice"><input type="checkbox" bind:group={editNotebookIDs} value={notebook.id} /> {notebook.name}</label>{/each}</div>
          {#if !saving && !editLoading}<a class="association-link" href={toolURL('notebooks')}><Plus size={13} aria-hidden="true" />新建笔记本</a>{/if}
        </fieldset>
        <fieldset class="association-field" disabled={saving || editLoading}>
          <legend><Paperclip size={14} aria-hidden="true" /> 附件</legend>
          <div class="association-choices">{#each availableResources as resource (resource.id)}<label class="association-choice"><input type="checkbox" bind:group={editResourceIDs} value={resource.id} /> {resource.filename}</label>{/each}</div>
          <div class="association-links">
            {#if resourceOffset < resourceTotal}<button class="inline-action" on:click={() => loadEditOptions(true)}>加载更多附件</button>{/if}
            {#if !saving && !editLoading}<a class="association-link" href={toolURL('resources')}><Plus size={13} aria-hidden="true" />上传附件</a>{/if}
          </div>
        </fieldset>
      </div>
      <div class="dialog-footer">
        <button class="button subtle" on:click={closeEdit} disabled={saving}>取消</button>
        <button class="button primary" on:click={saveEdit} disabled={saving || editLoading || !editOptionsReady}><Check size={16} aria-hidden="true" />{saving ? '保存中…' : '保存修改'}</button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  .notes-page { container-type: inline-size; width: 100%; max-width: 840px; min-width: 0; margin-inline: auto; color: var(--text); }
  .page-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  h1 { margin: 0; font-family: var(--font-display); font-size: clamp(22px, 4.5cqi, 26px); font-weight: 650; line-height: 1.3; letter-spacing: -.03em; outline: none; }
  h1:focus-visible { outline: 2px solid var(--accent); outline-offset: 5px; border-radius: 3px; }
  button, a, input, textarea, summary { -webkit-tap-highlight-color: transparent; }
  button { font: inherit; }
  button:disabled { cursor: not-allowed; opacity: .5; }
  button:focus-visible, a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .button { display: inline-flex; align-items: center; justify-content: center; gap: 7px; flex-shrink: 0; min-height: 32px; padding: 6px 11px; border: 1px solid transparent; border-radius: 9px; font-size: 12px; font-weight: 600; line-height: 1.4; cursor: pointer; transition: background .16s, border-color .16s; }
  .primary { background: var(--accent); color: var(--on-accent); box-shadow: 0 2px 5px color-mix(in srgb, var(--accent) 15%, transparent); }
  .primary:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 90%, var(--text)); }
  .subtle { color: var(--text); background: var(--panel); border-color: var(--border); }
  .subtle:hover:not(:disabled) { border-color: var(--border-2); background: var(--panel-2); }
  .review-button { color: var(--accent); background: transparent; border-color: var(--border); }
  .composer { overflow: hidden; background: var(--panel); border: 1px solid var(--border-2); border-radius: 12px; box-shadow: var(--shadow); }
  .composer-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 13px 2px; }
  .composer-label { display: flex; align-items: center; gap: 9px; color: var(--text); font-size: 12px; font-weight: 600; }
  .composer-label :global(svg) { color: var(--accent); }
  .editor-switch { display: flex; padding: 3px; gap: 2px; background: var(--panel-2); border-radius: 8px; flex-shrink: 0; }
  .editor-switch button { display: flex; align-items: center; gap: 5px; background: transparent; color: var(--muted); border: 0; border-radius: 5px; padding: 5px 8px; font-size: 11px; cursor: pointer; }
  .editor-switch button.active { color: var(--accent); background: var(--panel); box-shadow: 0 1px 3px color-mix(in srgb, var(--text) 8%, transparent); }
  .composer-input { display: block; width: 100%; height: 88px; min-height: 88px; padding: 9px 14px; resize: vertical; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 14px; line-height: 1.65; outline: none; box-sizing: border-box; }
  .composer-input::placeholder { color: var(--muted); opacity: .75; }
  .composer-input:focus { box-shadow: inset 3px 0 var(--accent); }
  .markdown-preview { min-height: 88px; padding: 9px 14px; box-sizing: border-box; font-size: 14px; line-height: 1.65; overflow-wrap: anywhere; }
  .markdown-preview :global(p) { margin: 0 0 9px; }
  .note-body :global(p) { margin: 0; white-space: pre-wrap; }
  :is(.markdown-preview, .note-body) :global(ul) { margin: 0; padding-left: 22px; }
  :is(.markdown-preview, .note-body) :global(code) { border-radius: 4px; padding: 2px 5px; background: var(--panel-2); font-size: .9em; }
  :is(.markdown-preview, .note-body) :global(a) { color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
  .preview-empty { color: var(--muted); }
  .composer-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; border-top: 1px solid var(--border); padding: 7px 12px; }
  .writing-hint { color: var(--muted); font-size: 10px; line-height: 1.5; }
  .find-notes { margin: 14px 0 10px; }
  .search-bar { display: flex; align-items: center; gap: 8px; }
  .search-field { display: flex; align-items: center; flex: 1; min-width: 0; gap: 9px; height: 35px; border: 1px solid var(--border); background: var(--panel); border-radius: 9px; padding: 0 11px; color: var(--muted); }
  .search-field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
  .search-field input { width: 100%; min-width: 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; font-size: 12px; }
  .search-field input::placeholder { color: var(--muted); }
  .icon-button { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 28px; height: 28px; padding: 0; background: transparent; color: var(--muted); border: 0; border-radius: 6px; cursor: pointer; }
  .icon-button:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent); }
  .refresh-button { height: 34px; width: 34px; }
  .filter-panel { margin-top: 4px; border-bottom: 1px solid var(--border); }
  .filter-panel summary { display: flex; align-items: center; gap: 9px; padding: 7px 1px; list-style: none; color: var(--muted); font-size: 11px; cursor: pointer; }
  .filter-panel summary::-webkit-details-marker { display: none; }
  .filter-label { display: flex; align-items: center; gap: 7px; color: var(--text); flex-shrink: 0; }
  .filter-summary { margin-left: auto; max-width: 50%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .filter-panel[open] :global(.disclosure-icon) { transform: rotate(180deg); }
  .filter-content { padding: 4px 0 10px; }
  .filter-tags { display: flex; flex-wrap: wrap; gap: 6px; max-height: 150px; overflow-y: auto; }
  .tag-filter { display: inline-flex; align-items: center; gap: 7px; max-width: 100%; border: 1px solid var(--border); background: var(--panel); color: var(--muted); border-radius: 6px; padding: 5px 9px; font-size: 11px; cursor: pointer; }
  .tag-filter > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag-filter.selected { border-color: color-mix(in srgb, var(--accent) 30%, var(--border)); background: var(--accent-soft); color: var(--accent); }
  .tag-count { opacity: .65; font-size: 10px; }
  .activity { margin-top: 10px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 9px; border-top: 1px dashed var(--border); }
  .activity-heading { display: flex; flex-direction: column; gap: 4px; color: var(--muted); font-size: 10px; }
  .activity-heading > span:first-child { color: var(--text); font-size: 11px; }
  .heatmap { display: grid; grid-template-rows: repeat(7, 7px); grid-auto-columns: 7px; grid-auto-flow: column; gap: 3px; flex-shrink: 0; }
  .heat-cell { border-radius: 2px; background: color-mix(in srgb, var(--accent) var(--heat-strength), var(--panel-2)); }
  .active-filter { display: flex; align-items: center; justify-content: space-between; gap: 9px; padding: 5px 1px 0; color: var(--muted); font-size: 11px; }
  .active-filter strong { color: var(--accent); font-weight: 600; overflow-wrap: anywhere; }
  .active-filter button { display: inline-flex; align-items: center; gap: 3px; padding: 3px; border: 0; background: none; color: var(--muted); font-size: 10px; cursor: pointer; flex-shrink: 0; }
  .timeline-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
  .timeline-heading h2 { margin: 0; font-size: 12px; font-weight: 600; }
  .timeline-heading > span { color: var(--muted); font-size: 10px; }
  .note-list { display: flex; flex-direction: column; gap: 8px; }
  .note-card { min-width: 0; padding: 12px 14px 8px; background: var(--panel); border: 1px solid var(--border); border-radius: 10px; transition: border-color .18s, box-shadow .18s; }
  .note-card:hover { border-color: var(--border-2); box-shadow: 0 3px 14px color-mix(in srgb, var(--text) 3%, transparent); }
  .note-card.pinned { border-color: color-mix(in srgb, var(--accent) 22%, var(--border)); }
  .note-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; color: var(--muted); font-size: 10px; line-height: 1.5; margin-bottom: 6px; }
  .pin-label { display: inline-flex; align-items: center; gap: 4px; color: var(--accent); }
  .note-title { margin: 0 0 4px; font-size: 15px; line-height: 1.5; font-weight: 650; overflow-wrap: anywhere; }
  .note-body { overflow-wrap: anywhere; color: var(--text); font-size: 14px; line-height: 1.7; }
  .note-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .note-tags button { max-width: 100%; color: var(--accent); background: var(--accent-soft); border: 0; border-radius: 5px; min-height: 24px; padding: 2px 6px; font-size: 10px; line-height: 1.5; overflow-wrap: anywhere; cursor: pointer; }
  .note-tags button:hover { background: color-mix(in srgb, var(--accent) 15%, var(--panel)); }
  .note-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; margin-top: 8px; padding-top: 5px; border-top: 1px solid var(--border); }
  .note-footer-context { display: flex; align-items: center; flex-wrap: wrap; flex: 1 1 140px; min-width: 0; gap: 5px 10px; }
  .note-relations { display: flex; flex-wrap: wrap; gap: 8px; color: var(--muted); font-size: 10px; }
  .note-relations > span { display: inline-flex; align-items: center; gap: 4px; }
  .note-actions { display: flex; flex-shrink: 0; gap: 2px; margin-left: auto; }
  .note-actions button { display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 4px 6px; border: 0; border-radius: 5px; background: transparent; color: var(--muted); font-size: 10px; cursor: pointer; }
  .note-actions button:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent); }
  .note-actions .danger-action:hover:not(:disabled) { color: var(--danger); background: color-mix(in srgb, var(--danger) 8%, transparent); }
  .timeline-footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 1px; font-size: 10px; color: var(--muted); }
  .empty-state { display: flex; align-items: center; flex-direction: column; padding: 24px 16px; text-align: center; border: 1px dashed var(--border-2); border-radius: 13px; }
  .empty-icon { display: flex; justify-content: center; align-items: center; width: 46px; height: 46px; border-radius: 13px; color: var(--accent); background: var(--accent-soft); }
  .empty-state h3 { font-family: var(--font-display); font-weight: 500; font-size: 18px; margin: 10px 0 4px; }
  .empty-state p { color: var(--muted); font-size: 12px; margin: 5px 0 0; line-height: 1.7; }
  .loading-state { color: var(--accent); }
  .feedback { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; border-radius: 9px; padding: 7px 10px; margin-bottom: 10px; font-size: 12px; line-height: 1.6; }
  .error { color: var(--danger); background: color-mix(in srgb, var(--danger) 6%, var(--panel)); border: 1px solid color-mix(in srgb, var(--danger) 20%, var(--border)); }
  .toast { color: var(--accent); background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 15%, var(--border)); }
  .quiet { color: var(--muted); font-size: 11px; line-height: 1.6; }
  :global(.memo-dialog-overlay) { position: fixed; inset: 0; z-index: 90; background: color-mix(in srgb, var(--bg) 76%, transparent); backdrop-filter: blur(3px); }
  :global(.memo-dialog) { position: fixed; z-index: 91; top: 50%; left: 50%; transform: translate(-50%, -50%); width: min(640px, calc(100vw - 32px)); max-height: min(88dvh, 840px); overflow-y: auto; box-sizing: border-box; padding: 18px; background: var(--panel); color: var(--text); border: 1px solid var(--border-2); border-radius: 12px; box-shadow: 0 20px 90px color-mix(in srgb, var(--text) 20%, transparent); outline: none; }
  :global(.memo-review-dialog) { width: min(540px, calc(100vw - 32px)); }
  .dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
  :global(.memo-dialog-title) { font-family: var(--font-display); font-size: 19px; font-weight: 600; margin: 0; }
  :global(.memo-dialog-description) { color: var(--muted); font-size: 12px; line-height: 1.7; margin: -4px 0 12px; }
  :global(.memo-visually-hidden) { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
  :global(.memo-dialog-close) { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; flex-shrink: 0; padding: 0; border: 0; background: var(--panel-2); color: var(--muted); border-radius: 8px; cursor: pointer; }
  :global(.memo-dialog-close:disabled) { opacity: .5; cursor: not-allowed; }
  :global(.memo-dialog-close:hover:not(:disabled)) { background: var(--accent-soft); color: var(--accent); }
  :global(.memo-dialog-secondary) { min-height: 32px; padding: 6px 11px; border-radius: 9px; border: 1px solid var(--border); background: var(--panel); color: var(--text); font: inherit; font-size: 12px; cursor: pointer; }
  :global(.memo-dialog-close:focus-visible), :global(.memo-dialog-secondary:focus-visible) { outline: 2px solid var(--accent); outline-offset: 3px; }
  .review-body { padding: 12px 14px; border: 1px solid var(--border); border-radius: 11px; background: var(--panel-2); line-height: 1.8; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .dialog-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border); }
  .edit-fields { display: flex; flex-direction: column; gap: 10px; }
  .edit-label { display: block; color: var(--text); font-size: 12px; font-weight: 600; }
  .edit-label > span { margin-left: 5px; color: var(--muted); font-size: 10px; font-weight: 400; }
  .edit-title, .edit-body { display: block; width: 100%; box-sizing: border-box; margin-top: 5px; border: 1px solid var(--border-2); border-radius: 7px; padding: 8px 10px; background: var(--panel); color: var(--text); font: inherit; font-size: 13px; font-weight: 400; outline: none; }
  .edit-body { height: 136px; min-height: 136px; resize: vertical; line-height: 1.7; }
  .edit-title:focus, .edit-body:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
  .pin-choice { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); }
  .pin-choice input, .association-choice input { accent-color: var(--accent); }
  .association-field { min-width: 0; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin: 0; }
  .association-field legend { display: inline-flex; align-items: center; gap: 5px; padding: 0 5px; color: var(--muted); font-size: 11px; }
  .association-choices { display: flex; flex-wrap: wrap; gap: 5px 12px; }
  .association-choice { display: inline-flex; align-items: center; gap: 5px; max-width: 100%; font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
  .association-choice input { flex-shrink: 0; }
  .association-links { display: flex; flex-wrap: wrap; gap: 10px; }
  .association-link, .inline-action { display: inline-flex; align-items: center; gap: 4px; margin-top: 7px; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 11px; line-height: 1.8; text-decoration: none; cursor: pointer; }
  .association-link:hover, .inline-action:hover { text-decoration: underline; }
  :global(.spinning) { animation: memo-spin 1.1s linear infinite; }
  @keyframes memo-spin { to { transform: rotate(360deg); } }
  @container (max-width: 560px) {
    .page-heading { gap: 10px; margin-bottom: 12px; }
    .review-button { padding: 7px 10px; min-height: 33px; font-size: 11px; }
    .composer-top { padding: 8px 11px 2px; gap: 7px; }
    .composer-label { font-size: 11px; gap: 6px; }
    .composer-input, .markdown-preview { padding: 9px 12px; font-size: 13px; }
    .composer-footer { padding: 6px 10px; }
    .keyboard-hint { display: none; }
    .note-card { padding: 11px 12px 7px; }
    .note-body { font-size: 13px; }
    .note-title { font-size: 14px; }
  }
  @container (max-width: 360px) {
    .page-heading { flex-wrap: wrap; }
    .search-submit { display: none; }
  }
  @media (max-width: 600px) { :global(.memo-dialog) { padding: 14px; border-radius: 11px; max-height: 90dvh; } .review-body { padding: 11px 12px; } }
  @media (pointer: coarse) {
    .button, .editor-switch button, .tag-filter, .note-tags button, .note-actions button, .active-filter button { min-height: 36px; }
    .icon-button { width: 36px; height: 36px; }
    .search-field { height: 38px; }
    .note-actions button { padding-inline: 8px; font-size: 11px; }
    .pin-choice, .association-choice { min-height: 36px; }
    :global(.memo-dialog-close) { width: 36px; height: 36px; }
    :global(.memo-dialog-secondary) { min-height: 36px; }
  }
  @media (prefers-reduced-motion: reduce) { :global(.spinning) { animation: none; } button, .note-card { transition: none; } }
</style>
