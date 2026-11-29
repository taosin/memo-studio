<script>
  import { api } from "$lib/api.js";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import BookOpen from '@lucide/svelte/icons/book-open';
  import Tags from '@lucide/svelte/icons/tags';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import Notebook from '@lucide/svelte/icons/notebook';
  import Pin from '@lucide/svelte/icons/pin';

  let stats = null;
  let loading = false;
  let error = "";

  let requestVersion = 0;

  async function load() {
    const version = ++requestVersion;
    loading = true;
    error = "";
    try {
      const next = await api.getStats();
      if (version === requestVersion) stats = next;
    } catch (e) {
      if (version !== requestVersion) return;
      error = e?.message || "加载失败";
      if (String(error).includes("401") || String(error).includes("未登录")) {
        await goto("/login");
      }
    } finally {
      if (version === requestVersion) loading = false;
    }
  }

  onMount(load);
</script>

<svelte:window on:memo-workspace-note-updated={load} on:memo-workspace-content-updated={load} />

<svelte:head>
  <title>统计 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-stats">
  <div class="card">
    <div class="row">
      <h1 class="title">数据统计</h1>
      <a class="link" href="/">返回首页</a>
    </div>
    <p class="hint">当前账号下的笔记、标签、资源与笔记本数量概览。</p>

    {#if error}
      <div class="error" role="alert">{error} <button class="mini" on:click={load}>重试</button></div>
    {:else if loading}
      <div class="empty" role="status">正在整理你的记录…</div>
    {:else if stats}
      <div class="stats-hero">
        <div><div class="statLabel">笔记总数</div><div class="statValue">{stats.notes_count ?? 0}</div></div>
        <BookOpen class="stats-hero-icon" size={48} strokeWidth={1.25} />
      </div>
      <div class="statGrid">
        <div class="statCard">
          <Tags size={18} />
          <div class="statValue">{stats.tags_count ?? 0}</div>
          <div class="statLabel">标签</div>
        </div>
        <div class="statCard">
          <Paperclip size={18} />
          <div class="statValue">{stats.resources_count ?? 0}</div>
          <div class="statLabel">资源</div>
        </div>
        <div class="statCard">
          <Notebook size={18} />
          <div class="statValue">{stats.notebooks_count ?? 0}</div>
          <div class="statLabel">笔记本</div>
        </div>
        <div class="statCard">
          <Pin size={18} />
          <div class="statValue">{stats.pinned_count ?? 0}</div>
          <div class="statLabel">置顶笔记</div>
        </div>
      </div>
      <h2 class="stats-section-title">最近 7 天</h2>
      <div class="activity"><span>新建笔记</span><strong>{stats.notes_created_7d ?? 0}</strong></div>
      <div class="activity"><span>更新笔记</span><strong>{stats.notes_updated_7d ?? 0}</strong></div>
    {:else}
      <div class="empty">暂无数据</div>
    {/if}
  </div>
</div>
