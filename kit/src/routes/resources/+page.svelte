<script>
  import { getResourcePageSize } from "$lib/preferences.js";
  import { api } from "$lib/api.js";
  import { goto } from "$app/navigation";
  import { onMount, onDestroy } from "svelte";
  import FileText from '@lucide/svelte/icons/file-text';
  import Upload from '@lucide/svelte/icons/upload';

  let items = [];
  let total = 0;
  let loading = false;
  let error = "";
  let toast = "";
  let uploading = false;
  let uploadError = "";
  let pageSize = 20;
  let page = 0;
  let retryPage = null;
  let fileInput;
  let previewURLs = {};
  let generation = 0;
  let disposed = false;
  let busy = false;
  let downloadID = null;
  const safeImages = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

  function clearPreviews() {
    Object.values(previewURLs).forEach((url) => URL.revokeObjectURL(url));
    previewURLs = {};
  }

  async function previews(rows, version) {
    await Promise.all(rows.filter((r) => safeImages.has(r.mime_type)).map(async (r) => {
      try {
        const blob = await api.getResourceBlob(r.id);
        if (version !== generation || !safeImages.has(blob.type)) return;
        previewURLs = { ...previewURLs, [r.id]: URL.createObjectURL(blob) };
      } catch { /* Downloads report a visible error on demand. */ }
    }));
  }

  async function downloadResource(resource) {
    if (downloadID !== null) return;
    downloadID = resource.id;
    try {
      const blob = await api.getResourceBlob(resource.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = resource.filename || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { error = e?.message || '下载失败'; }
    finally { downloadID = null; }
  }

  function changePage(next) {
    if (loading) return;
    return load(next);
  }

  function retryLoad() {
    if (loading || retryPage === null) return;
    return load(retryPage);
  }

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ""), 1500);
  }

  async function load(targetPage = page) {
    if (disposed) return;
    const version = ++generation;
    loading = true;
    error = "";
    retryPage = null;
    try {
      const res = await api.listResources(pageSize, targetPage * pageSize);
      if (version !== generation) return;
      const nextTotal = res?.total ?? 0;
      const lastPage = Math.max(0, Math.ceil(nextTotal / pageSize) - 1);
      if (targetPage > lastPage) { await load(lastPage); return; }
      page = targetPage;
      total = nextTotal;
      clearPreviews();
      items = res?.items ?? [];
      previews(items, version);
    } catch (e) {
      if (version !== generation) return;
      retryPage = targetPage;
      error = e?.message || "加载失败";
      if (String(error).includes("401") || String(error).includes("未登录")) {
        await goto("/login");
      }
    } finally {
      if (version === generation) loading = false;
    }
  }

  async function deleteOne(id) {
    if (busy || !confirm("确定删除该资源吗？正在被笔记引用的资源需要先解除关联。")) return;
    busy = true;
    try {
      await api.deleteResource(id);
      setToast("已删除");
      await load();
    } catch (e) {
      error = e?.message || "删除失败";
    } finally { busy = false; }
  }

  function triggerUpload() {
    fileInput?.click();
  }

  async function onFileChange(ev) {
    const file = ev.target.files?.[0];
    if (!file || uploading) return;
    if (file.size > 20 * 1024 * 1024) { uploadError = '文件不能超过 20 MB'; ev.target.value = ''; return; }
    uploading = true;
    uploadError = "";
    try {
      await api.uploadResource(file);
      setToast("上传成功");
      await load();
    } catch (e) {
      uploadError = e?.message || "上传失败";
    } finally {
      uploading = false;
      ev.target.value = "";
    }
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }

  function formatDate(d) {
    try {
      return new Date(d).toLocaleString("zh-CN");
    } catch {
      return d;
    }
  }

  $: totalPages = Math.max(1, Math.ceil(total / pageSize));
  $: hasPrev = page > 0;
  $: hasNext = page < totalPages - 1;

  onMount(() => { pageSize = getResourcePageSize(); load(); });
  onDestroy(() => { disposed = true; generation++; clearPreviews(); });

  function refreshResources(event) {
    if (event.detail?.collection === 'resources' && !uploading && !busy) load();
  }
</script>

<svelte:window on:memo-workspace-content-updated={refreshResources} />

<svelte:head>
  <title>资源库 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-resources">
  <div class="card">
    <div class="row">
      <h1 class="title">资源库</h1>
      <a class="link" href="/">返回首页</a>
    </div>

    <div class="toolbar">
      <input
        type="file"
        bind:this={fileInput}
        on:change={onFileChange}
        accept="image/*,.pdf,.doc,.docx,.txt,.md"
        style="display: none;"
      />
      <button class="btn" on:click={triggerUpload} disabled={uploading}>
        <Upload size={16} />
        {uploading ? "上传中…" : "上传文件"}
      </button>
      <span class="muted">共 {total} 个资源</span>
    </div>

    {#if uploadError}
      <div class="error" role="alert">{uploadError}</div>
    {/if}
    {#if error}
      <div class="error" role="alert">
        {error}
        {#if retryPage !== null}
          <button class="mini" on:click={retryLoad} disabled={loading}>重试加载</button>
        {/if}
      </div>
    {/if}
    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}

    {#if loading && items.length === 0}
      <div class="muted">加载中…</div>
    {:else if items.length === 0}
      <div class="empty">暂无资源，点击「上传文件」添加。</div>
    {:else}
      <div class="list">
        {#each items as r (r.id)}
          <div class="item">
            <div class="preview">
              {#if previewURLs[r.id]}
                <button class="thumb" on:click={() => downloadResource(r)} aria-label={`下载 ${r.filename}`}>
                  <img src={previewURLs[r.id]} alt={r.filename} />
                </button>
              {:else}
                <div class="thumb placehold"><FileText size={23} /></div>
              {/if}
            </div>
            <div class="meta">
              <button class="name mini" on:click={() => downloadResource(r)} disabled={downloadID !== null}>{r.filename}</button>
              <span class="size">{formatSize(r.size)}</span>
              <span class="date">{formatDate(r.created_at)}</span>
            </div>
            <div class="actions">
              <button class="mini" on:click={() => downloadResource(r)} disabled={downloadID !== null}>{downloadID === r.id ? '下载中…' : '下载'}</button>
              <button class="mini danger" disabled={busy || loading} on:click={() => deleteOne(r.id)}
                >删除</button
              >
            </div>
          </div>
        {/each}
      </div>

      {#if totalPages > 1}
        <div class="pagination">
          <button
            class="mini"
            disabled={!hasPrev || loading}
            on:click={() => changePage(page - 1)}
          >
            上一页
          </button>
          <span class="pageInfo">第 {page + 1} / {totalPages} 页</span>
          <button
            class="mini"
            disabled={!hasNext || loading}
            on:click={() => changePage(page + 1)}
          >
            下一页
          </button>
        </div>
      {/if}
    {/if}
  </div>
</div>
