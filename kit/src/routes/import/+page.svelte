<script>
  import { onMount, onDestroy } from "svelte";
  import { api } from "$lib/api.js";
  import { importTasks } from "$lib/importTasks.js";
  import Upload from '@lucide/svelte/icons/upload';

  let jsonText = "";
  let loading = false;
  let error = "";
  let result = null;
  let userId = '';
  let task;

  function persistDraft() {
    task?.setDraft(jsonText);
  }

  onMount(() => {
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      userId = user.id ? String(user.id) : '';
      if (userId) task = importTasks.connect(userId, localStorage, (state) => {
        jsonText = state.jsonText;
        loading = state.loading;
        error = state.error;
        result = state.result;
      });
    } catch {}
    if (!task) error = '未登录';
    window.addEventListener('memo-auth-expiring', persistDraft);
  });
  onDestroy(() => {
    persistDraft();
    task?.unsubscribe();
    if (typeof window !== 'undefined') window.removeEventListener('memo-auth-expiring', persistDraft);
  });

  const SAMPLE = `[
  { "title": "示例笔记", "content": "这是导入的示例内容。", "tags": ["示例"] }
]`;

  function pasteSample() {
    jsonText = SAMPLE;
    persistDraft();
  }

  async function doImport() {
    if (loading || !task) return;
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      if (String(user.id || '') !== userId || !localStorage.getItem('token')) {
        error = '登录账号已变化，请重新打开导入';
        return;
      }
    } catch { error = '未登录'; return; }
    persistDraft();
    await task.submit(api.importNotes);
  }
</script>

<svelte:head>
  <title>导入 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-import">
  <div class="card">
    <div class="row">
      <h1 class="title">导入笔记</h1>
      <a class="link" href="/">返回首页</a>
    </div>
    <p class="hint">
      可直接粘贴本应用导出的 JSON，或笔记数组。保留正文、标题、标签、置顶和时间，单次最多 2000 条。
      附件文件和笔记本分类需要另行上传、整理。重复导入会创建新的笔记。
    </p>

    <div class="form">
      <label class="label" for="import-json">JSON 数据</label>
      <textarea
        id="import-json"
        disabled={loading}
        class="textarea"
        bind:value={jsonText}
        on:input={(event) => task?.setDraft(event.currentTarget.value)}
        placeholder="粘贴导出文件 JSON 或笔记数组"
        rows="12"
      ></textarea>
      <button type="button" class="btn ghost" on:click={pasteSample} disabled={loading}>填充示例</button>

      {#if error}
        <div class="error" role="alert">{error}</div>
      {/if}
      {#if loading}
        <div class="hint" role="status">正在导入，可切换工具，返回后查看结果。</div>
      {/if}
      {#if result}
        <div class="result" role="status">
          上次导入：成功 {result.created ?? 0}，失败 {result.failed ?? 0}，共 {result.total ?? 0} 条
        </div>
        {#if result.failed > 0}
          <div class="hint">已保留原始输入。请仅重试失败条目，重复提交成功条目会产生重复笔记。</div>
        {/if}
        {#each result.errors || [] as failure}
          <div class="error" role="alert">第 {failure.index} 条：{failure.message}</div>
        {/each}
        {#each result.warnings || [] as warning}
          <div class="hint">{warning}</div>
        {/each}
      {/if}

      <button class="btn" disabled={loading} on:click={doImport}>
        <Upload size={16} />
        {loading ? "导入中…" : "开始导入"}
      </button>
    </div>

    <div class="help">
      <strong>格式说明</strong>
      <ul>
        <li>接受笔记数组或包含 <code>notes</code> 数组的完整导出对象。</li>
        <li>标签接受字符串数组或导出文件中的标签对象。</li>
        <li>不会复用原文件中的用户、附件和笔记本编号，防止关联到其他账号的数据。</li>
      </ul>
    </div>
  </div>
</div>
