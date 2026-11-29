<script>
  import { api } from "$lib/api.js";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import ToolSelect from '$lib/components/ui/ToolSelect.svelte';
  import Download from '@lucide/svelte/icons/download';

  let format = "json";
  let limit = 500;
  let loading = false;
  let error = "";
  let toast = "";

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ""), 2500);
  }

  async function doExport() {
    loading = true;
    error = "";
    try {
      if (format === "markdown") {
        const { blob, filename } = await api.exportNotes("markdown", limit);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        setToast("已下载 Markdown 文件");
      } else {
        const data = await api.exportNotes("json", limit);
        const blob = new Blob([JSON.stringify(data, null, 2)], {
          type: "application/json; charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = data.notes
          ? `memo-export-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`
          : "memo-export.json";
        a.click();
        URL.revokeObjectURL(url);
        setToast("已下载 JSON 文件");
      }
    } catch (e) {
      error = e?.message || "导出失败";
      if (String(error).includes("401") || String(error).includes("未登录")) {
        await goto("/login");
      }
    } finally {
      loading = false;
    }
  }

  onMount(() => {});
</script>

<svelte:head>
  <title>导出 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-export">
  <div class="card">
    <div class="row">
      <h1 class="title">导出笔记</h1>
      <a class="link" href="/">返回首页</a>
    </div>
    <p class="hint">
      将当前账号下的笔记导出为 JSON 或 Markdown
      文件。单次最多导出 2000 条；附件仅包含描述信息，不包含附件文件，不能替代完整备份。
    </p>

    <div class="form">
      <label class="label" for="export-format">导出格式</label>
      <ToolSelect id="export-format" label="导出格式" bind:value={format} disabled={loading} items={[{value: 'json', label: 'JSON · 笔记、标签和资源描述'}, {value: 'markdown', label: 'Markdown · 便于阅读的纯文本'}]} />

      <label class="label" for="export-limit">最多导出条数</label>
      <input
        id="export-limit"
        type="number"
        class="input"
        bind:value={limit}
        min="1"
        max="2000"
        step="1"
      />

      {#if error}
        <div class="error" role="alert">{error}</div>
      {/if}
      {#if toast}
        <div class="toast" role="status">{toast}</div>
      {/if}

      <button class="btn" disabled={loading} on:click={doExport}>
        <Download size={16} />
        {loading ? "导出中…" : "下载导出文件"}
      </button>
    </div>
  </div>
</div>
