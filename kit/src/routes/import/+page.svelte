<script>
  import { onMount, onDestroy } from "svelte";
  import { api } from "$lib/api.js";
  import { importTasks } from "$lib/importTasks.js";
  import Upload from '@lucide/svelte/icons/upload';

  import ImportPreview from '$lib/components/ImportPreview.svelte';
  import { previewImportFiles } from '$lib/import/preview.js';
  import Files from '@lucide/svelte/icons/files';

  let fileInput;
  let folderInput;
  let appleHtml = false;
  let files = null;
  let fileBusy = false;
  let selectedCount = 0;
  $: selectedCount = files ? files.notes.length - files.excluded.size : 0;
  $: fileBusy = files?.phase === 'sending' || files?.phase === 'reading';

  function chooseFiles(list) {
    const options = { appleHtml };
    if (list?.length && !fileBusy && !loading) task?.prepareFiles(Array.from(list), (files) => previewImportFiles(files, options));
  }
  function picked(event) {
    chooseFiles(event.currentTarget.files);
    event.currentTarget.value = '';
  }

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
        files = state.files;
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
    <p class="hint">可混选笔记文件和 ZIP 压缩包。先预览内容，再导入当前账号。</p>

    <div class="file-drop" role="region" aria-label="拖入笔记文件或压缩包"
      on:dragover|preventDefault on:drop|preventDefault={(event) => chooseFiles(event.dataTransfer.files)}>
      <Files size={23} strokeWidth={1.6} />
      <div class="pick-text"><strong>拖入笔记文件或压缩包</strong><small>苹果备忘录 · flomo · 熊掌记 · Markdown</small></div>
      <div class="pick-actions">
        <button type="button" class="btn" on:click={() => fileInput.click()} disabled={!task || loading || fileBusy}>{files?.names.length ? '重新选择文件' : '选择文件'}</button>
        <button type="button" class="mini" on:click={() => folderInput.click()} disabled={!task || loading || fileBusy}>{files?.names.length ? '改选文件夹' : '选择文件夹'}</button>
      </div>
      <input type="file" multiple hidden bind:this={fileInput} aria-label="笔记文件或压缩包" on:change={picked}
        accept=".md,.markdown,.mdown,.mkdn,.mkd,.txt,.html,.htm,.json,.zip,.textpack,.textbundle,.bear,.bearnote,.bearbk,.bear2bk" />
      <input type="file" multiple webkitdirectory="" hidden bind:this={folderInput} aria-label="笔记文件夹" on:change={picked} />
    </div>

    <label class="source-option"><input type="checkbox" bind:checked={appleHtml} disabled={fileBusy || loading} /> 将其他 HTML 按苹果备忘录导入</label>

    {#if files?.names.length}
      <div class="selection">
        <small title={files.names.slice(0, 8).join('、')}>{files.names[0]}{files.names.length > 1 ? ' 等 ' + files.names.length + ' 个文件' : ''}</small>
        <button type="button" class="mini" disabled={fileBusy} on:click={() => task.clearFiles()}>清除</button>
      </div>
      {#if files.phase === 'reading'}<p class="hint" role="status">正在本地读取文件…</p>{/if}
      {#if files.error}<div class="error" role="alert">{files.error}</div>{/if}
      {#if files.report}
        <div class="result" role="status">本次已导入 {files.report.created} 条，待导入 {files.notes.length} 条。</div>
        {#if files.report.unresolved.length}
          <p class="hint">以下笔记的写入结果待核对。请在笔记列表确认后，重新选择确实缺少的笔记。</p>
          <ImportPreview rows={files.report.unresolved} issues label="待核对" />
        {/if}
        {#if files.report.failures.length}<ImportPreview rows={files.report.failures} issues label="导入失败" />{/if}
      {/if}
      {#if files.notes.length}<ImportPreview rows={files.notes} label="待导入笔记" excluded={files.excluded} locked={fileBusy || loading}
        selectRow={(row, checked) => task.selectFileNote(row, checked)} selectAll={(checked) => task.selectAllFileNotes(checked)} selectOnly={(rows) => task.selectOnlyFileNotes(rows)} />{/if}
      {#if files.issues.length}<ImportPreview rows={files.issues} issues label="文件提示" />{/if}
      {#if !fileBusy && !files.notes.length && !files.report && !files.error}<p class="hint" role="status">没有找到可导入的笔记，请检查文件格式。</p>{/if}
      {#if files.notes.length}
        <button type="button" class="btn" disabled={loading || fileBusy || !selectedCount} on:click={() => task.submitFiles(api.importNotes)}>
          <Upload size={16} />
          {files.phase === 'sending' ? '正在导入 ' + files.processed + ' / ' + selectedCount : '确认导入 ' + selectedCount + ' 条'}
        </button>
      {/if}
    {/if}

    <details class="import-guide">
      <summary>各应用如何导出</summary>
      <dl>
        <dt>苹果备忘录</dt><dd>在支持的 Mac 版本中，选择「文件 → 导出为 → Markdown」。若已有 HTML 备份，请先勾选上方的 HTML 选项，再选择文件。</dd>
        <dt>flomo</dt><dd>从账号详情导出，直接选择下载的 ZIP 或包中的 HTML。每条 flomo 会成为一条笔记。</dd>
        <dt>熊掌记</dt><dd>选择 Markdown、TextBundle 文件夹、TextPack 或 .bear2bk 备份。加密笔记请先在熊掌记中解锁并导出。</dd>
        <dt>Markdown</dt><dd>每个文件导入一条笔记，支持 UTF-8 正文。可一起选择多个目录中的文件。</dd>
        <dt>Memo Studio</dt><dd>选择本应用导出的 JSON 文件，或在下方粘贴笔记数组。</dd>
      </dl>
      <p class="hint">支持普通 ZIP，每个压缩包最大 100 MiB，单个正文最大 8 MiB。较大的导出可拆分后分次选择。</p>
      <p class="hint">文件中的标签和可识别的日期会随正文导入。图片、音频等附件需另行上传。重复导入同一文件会新建笔记。</p>
    </details>

    <details class="import-guide" open={!!jsonText || !!result || !!error || loading}>
      <summary>粘贴 JSON 数据</summary>
    <div class="form">
      <label class="label" for="import-json">JSON 数据</label>
      <textarea
        id="import-json"
        disabled={loading || fileBusy}
        class="textarea"
        bind:value={jsonText}
        on:input={(event) => task?.setDraft(event.currentTarget.value)}
        placeholder="粘贴导出文件 JSON 或笔记数组"
        rows="12"
      ></textarea>
      <button type="button" class="btn ghost" on:click={pasteSample} disabled={loading || fileBusy}>填充示例</button>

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

      <button class="btn" disabled={loading || fileBusy} on:click={doImport}>
        <Upload size={16} />
        {loading ? "导入中…" : "开始导入"}
      </button>
    </div>

    </details>
  </div>
</div>

<style>
  .file-drop { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 14px; border: 1px dashed var(--border-2); border-radius: 8px; background: var(--bg); }
  .file-drop > :global(svg) { color: var(--accent); flex-shrink: 0; }
  .pick-text { flex: 1 1 170px; }
  .pick-text strong, .pick-text small { display: block; }
  .pick-actions, .selection { display: flex; align-items: center; gap: 8px; }
  small, dd { color: var(--muted); font-size: 12px; }
  .selection { justify-content: space-between; margin: 8px 0; }
  .source-option { display: inline-flex; align-items: center; gap: 6px; margin-top: 7px; color: var(--muted); font-size: 12px; }
  .source-option input { margin: 0; }
  .selection small { overflow-wrap: anywhere; }
  .import-guide { border-top: 1px solid var(--border); margin-top: 14px; padding-top: 10px; }
  .import-guide > summary { cursor: pointer; font-weight: 550; }
  .import-guide .form { margin-top: 10px; }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 12px; margin: 10px 0; }
  dt { font-size: 13px; }
  dd { margin: 0; }
</style>
