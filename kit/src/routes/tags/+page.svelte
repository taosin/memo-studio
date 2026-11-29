<script>
  import { api } from "$lib/api.js";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import ToolDialog from '$lib/components/ui/ToolDialog.svelte';
  import ToolSelect from '$lib/components/ui/ToolSelect.svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import Combine from '@lucide/svelte/icons/combine';

  let tags = [];
  let loading = false;
  let error = "";
  let toast = "";
  let newName = "";
  let newColor = "";
  let createOpen = false;
  let editId = null;
  let editName = "";
  let editColor = "";
  let mergeSourceId = null;
  let mergeTargetId = null;
  let mergeOpen = false;
  let mutation = '';
  let loadVersion = 0;

  function tagNotesURL(name) {
    return `/?${new URLSearchParams({ tag: name })}`;
  }

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ""), 1500);
  }

  async function load() {
    const version = ++loadVersion;
    loading = true;
    error = "";
    try {
      const rows = await api.listTags(true);
      if (version !== loadVersion) return;
      tags = Array.isArray(rows) ? rows : [];
    } catch (e) {
      if (version !== loadVersion) return;
      error = e?.message || "加载失败";
      if (String(error).includes("401") || String(error).includes("未登录")) {
        await goto("/login");
      }
    } finally {
      if (version === loadVersion) loading = false;
    }
  }

  async function createTag() {
    if (mutation) return;
    const name = String(newName || "").trim();
    if (!name) {
      setToast("请输入标签名称");
      return;
    }
    mutation = 'create';
    try {
      await api.createTag({ name, color: newColor || "" });
      setToast("已创建");
      newName = "";
      newColor = "";
      createOpen = false;
      await load();
    } catch (e) {
      setToast(e?.message || "创建失败");
    } finally { mutation = ''; }
  }

  function openEdit(tag) {
    if (mutation) return;
    editId = tag.id;
    editName = tag.name;
    editColor = tag.color || "";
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
      setToast("标签名称不能为空");
      return;
    }
    mutation = 'save';
    try {
      await api.updateTag(id, { name, color: editColor });
      setToast("已保存");
      if (editId === id) resetEdit();
      await load();
    } catch (e) {
      setToast(e?.message || "保存失败");
    } finally { mutation = ''; }
  }

  async function deleteTag(id) {
    if (mutation) return;
    if (!confirm("确定删除该标签吗？关联的笔记将保留，仅移除标签。")) return;
    mutation = `delete:${id}`;
    try {
      await api.deleteTag(id);
      setToast("已删除");
      if (editId === id) resetEdit();
      await load();
    } catch (e) {
      setToast(e?.message || "删除失败");
    } finally { mutation = ''; }
  }

  function openCreate() { if (!mutation) createOpen = true; }
  function closeCreate() { if (!mutation) createOpen = false; }

  function openMerge() {
    if (mutation) return;
    mergeSourceId = null;
    mergeTargetId = null;
    mergeOpen = true;
  }

  function closeMerge() {
    if (mutation) return;
    mergeOpen = false;
    mergeSourceId = null;
    mergeTargetId = null;
  }

  async function doMerge() {
    if (mutation) return;
    const src = mergeSourceId != null ? Number(mergeSourceId) : null;
    const tgt = mergeTargetId != null ? Number(mergeTargetId) : null;
    if (!Number.isInteger(src) || !Number.isInteger(tgt) || src <= 0 || tgt <= 0 || src === tgt) {
      setToast("请选择两个不同的标签");
      return;
    }
    mutation = 'merge';
    try {
      await api.mergeTags(src, tgt);
      setToast("合并成功");
      mergeOpen = false;
      mergeSourceId = null;
      mergeTargetId = null;
      await load();
    } catch (e) {
      setToast(e?.message || "合并失败");
    } finally { mutation = ''; }
  }

  onMount(() => {
    load();
    window.addEventListener('memo-workspace-note-updated', load);
    window.addEventListener('memo-workspace-content-updated', load);
    return () => {
      loadVersion++;
      window.removeEventListener('memo-workspace-note-updated', load);
      window.removeEventListener('memo-workspace-content-updated', load);
    };
  });
</script>

<svelte:head>
  <title>标签库 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-tags">
  <div class="card">
    <div class="row">
      <h1 class="title">标签库</h1>
      <a class="link" href="/">返回首页</a>
    </div>

    <div class="toolbar">
      <button class="btn" on:click={openCreate} disabled={!!mutation}><Plus size={16} />新建标签</button>
      <button class="btn ghost" on:click={openMerge} disabled={!!mutation}><Combine size={16} />合并标签</button>
      <span class="muted">共 {tags.length} 个标签</span>
    </div>

    {#if error}
      <div class="error" role="alert">{error}</div>
    {/if}
    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}

    {#if loading && tags.length === 0}
      <div class="muted">加载中…</div>
    {:else if tags.length === 0}
      <div class="empty">
        暂无标签，在写笔记时使用 #标签名 即可自动创建，或点击「新建标签」。
      </div>
    {:else}
      <div class="list">
        {#each tags as tag (tag.id)}
          <div class="item">
              <span
                class="dot"
                style="background: {tag.color || 'var(--accent)'}"
                title={tag.color || ""}
              ></span>
              <span class="name">{tag.name}</span>
              {#if typeof tag.note_count === "number"}
                <span class="count">{tag.note_count} 条笔记</span>
              {/if}
              <div class="actions">
                <a class="mini" href={tagNotesURL(tag.name)} aria-label={`查看标签 ${tag.name} 的笔记`}>查看笔记</a>
                <button class="mini" on:click={() => openEdit(tag)} disabled={!!mutation}>编辑</button
                >
                <button class="mini danger" on:click={() => deleteTag(tag.id)} disabled={!!mutation}
                  >{mutation === `delete:${tag.id}` ? '删除中…' : '删除'}</button
                >
              </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<ToolDialog open={createOpen} title="新建标签" description="用简短的关键词，连接相关的笔记。" busy={!!mutation} message={toast} onClose={closeCreate}>
    <form on:submit|preventDefault={createTag}>
      <label class="label" for="new-tag-name">名称</label>
      <input
        id="new-tag-name"
        class="input"
        bind:value={newName}
        disabled={!!mutation}
        placeholder="标签名称"
        required
      />
      <label class="label" for="new-tag-color">颜色（可选）</label>
      <input
        id="new-tag-color"
        class="input"
        bind:value={newColor}
        disabled={!!mutation}
        placeholder="例如 #21834E"
      />
      <div class="modalActions">
        <button type="button" class="btn ghost" on:click={closeCreate} disabled={!!mutation}
          >取消</button
        >
        <button type="submit" class="btn" disabled={!!mutation}>{mutation === 'create' ? '创建中…' : '创建'}</button>
      </div>
    </form>
</ToolDialog>

<ToolDialog open={editId !== null} title="编辑标签" description="修改名称或颜色，关联笔记会同步更新。" busy={!!mutation} message={toast} onClose={cancelEdit}>
  <form on:submit|preventDefault={saveEdit}>
    <label class="label" for="edit-tag-name">名称</label>
    <input id="edit-tag-name" class="input" bind:value={editName} disabled={!!mutation} required />
    <label class="label" for="edit-tag-color">颜色（可选）</label>
    <input id="edit-tag-color" class="input" bind:value={editColor} disabled={!!mutation} placeholder="例如 #21834E" />
    <div class="modalActions">
      <button type="button" class="btn ghost" on:click={cancelEdit} disabled={!!mutation}>取消</button>
      <button type="submit" class="btn" disabled={!!mutation}>{mutation === 'save' ? '保存中…' : '保存'}</button>
    </div>
  </form>
</ToolDialog>

<ToolDialog open={mergeOpen} title="合并标签" description="源标签下的笔记会归入目标标签，源标签随后删除。" busy={!!mutation} message={toast} onClose={closeMerge}>
    <form on:submit|preventDefault={doMerge}>
      <label class="label" for="merge-source">源标签（被合并）</label>
      <ToolSelect id="merge-source" label="源标签（被合并）" value={mergeSourceId == null ? '' : String(mergeSourceId)} onValueChange={(value) => mergeSourceId = value ? Number(value) : null} items={tags.map((tag) => ({value: String(tag.id), label: tag.name}))} disabled={!!mutation} />
      <label class="label" for="merge-target">目标标签（保留）</label>
      <ToolSelect id="merge-target" label="目标标签（保留）" value={mergeTargetId == null ? '' : String(mergeTargetId)} onValueChange={(value) => mergeTargetId = value ? Number(value) : null} items={tags.map((tag) => ({value: String(tag.id), label: tag.name}))} disabled={!!mutation} />
      <div class="modalActions">
        <button type="button" class="btn ghost" on:click={closeMerge} disabled={!!mutation}>取消</button>
        <button type="submit" class="btn" disabled={!!mutation}>{mutation === 'merge' ? '合并中…' : '合并'}</button>
      </div>
    </form>
</ToolDialog>
