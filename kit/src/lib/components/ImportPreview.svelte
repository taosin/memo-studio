<script>
  export let rows = [];
  export let issues = false;
  export let label;
  export let excluded = null;
  export let locked = false;
  export let selectRow = null;
  export let selectAll = null;
  export let selectOnly = null;
  let search = '';
  let page = 0;
  const perPage = 6;
  $: term = search.trim().toLowerCase();
  $: filtered = term ? rows.filter((row) => [row.path, row.message, row.note && title(row.note), ...(row.note?.tags || [])].some((s) => s?.toLowerCase().includes(term))) : rows;
  $: pages = Math.max(1, Math.ceil(filtered.length / perPage));
  $: if (page >= pages) page = pages - 1;
  $: visible = filtered.slice(page * perPage, (page + 1) * perPage);

  function title(note) {
    return (note.title?.trim() || note.content?.trimStart().split('\n', 1)[0] || '无标题').slice(0, 120);
  }
</script>

<section aria-label={label} class="preview">
  <div class="preview-head">
    <h2>{label} <span>{rows.length}</span></h2>
    {#if pages > 1}
      <div class="pager">
        <button type="button" class="mini" disabled={page === 0} aria-label={label + '上一页'} on:click={() => page--}>‹</button>
        <span>{page + 1} / {pages}</span>
        <button type="button" class="mini" disabled={page + 1 >= pages} aria-label={label + '下一页'} on:click={() => page++}>›</button>
      </div>
    {/if}
  </div>
  {#if rows.length > perPage || search || excluded}
    <div class="filters">
      {#if excluded}
        <label><input type="checkbox" checked={excluded.size === 0} indeterminate={excluded.size > 0 && excluded.size < rows.length}
          disabled={locked} on:change={(event) => selectAll(event.currentTarget.checked)} />全选 {rows.length} 条</label>
      {/if}
      {#if rows.length > perPage || search}
        <input class="input" type="search" aria-label={'筛选' + label} placeholder={issues ? '搜索文件名或提示' : '搜索标题、标签或文件名'} bind:value={search} on:input={() => page = 0} />
      {/if}
      {#if term && selectOnly}
        <button type="button" class="mini" disabled={!filtered.length || locked} on:click={() => selectOnly(filtered)}>仅选匹配的 {filtered.length} 条</button>
      {/if}
    </div>
  {/if}
  {#each visible as row (row)}
    {#if issues}
      <div class="issue"><small>{row.path}</small><span>{row.message}</span></div>
    {:else}
      <div class="note-row">
        {#if excluded}
          <input type="checkbox" aria-label={'选择 ' + title(row.note)} disabled={locked} checked={!excluded.has(row)}
            on:change={(event) => selectRow(row, event.currentTarget.checked)} />
        {/if}
        <details class="note">
          <summary><strong>{title(row.note)}</strong><small>{row.path}</small></summary>
          {#if row.note.created_at || row.note.tags?.length}
            <div class="metadata">
              {#if row.note.created_at}<time datetime={row.note.created_at}>{new Date(row.note.created_at).toLocaleString()}</time>{/if}
              {#each (row.note.tags || []).slice(0, 20) as tag}<span>#{tag}</span>{/each}
            </div>
          {/if}
          <pre>{row.note.content?.slice(0, 800) || '（仅标题）'}{(row.note.content?.length || 0) > 800 ? '…' : ''}</pre>
        </details>
      </div>
    {/if}
  {:else}<small>没有匹配的条目</small>
  {/each}
</section>

<style>
  .preview { margin: 14px 0; }
  .preview-head, .pager, .metadata { display: flex; align-items: center; gap: 8px; }
  .preview-head { justify-content: space-between; margin-bottom: 5px; }
  h2 { margin: 0; font-size: 14px; }
  h2 span, .pager span, small { color: var(--muted); font-size: 12px; font-weight: 400; }
  .filters, .filters label, .note-row { display: flex; align-items: center; gap: 8px; }
  .filters { flex-wrap: wrap; margin: 5px 0; color: var(--muted); font-size: 12px; }
  .filters label { flex-shrink: 0; }
  .filters input[type="search"] { flex: 1 1 130px; min-width: 0; }
  input[type="checkbox"] { width: 16px; height: 16px; margin: 0; flex-shrink: 0; }
  .note-row { align-items: baseline; }
  .note { flex: 1; min-width: 0; }
  .note-row, .issue { border-top: 1px solid var(--border); }
  .note summary, .issue { padding: 7px 2px; overflow-wrap: anywhere; }
  .note summary { cursor: pointer; }
  .note summary strong { font-weight: 550; }
  small { display: block; overflow-wrap: anywhere; }
  .note summary small { margin-inline-start: 16px; }
  .metadata { flex-wrap: wrap; gap: 4px 10px; color: var(--accent); font-size: 12px; }
  time { color: var(--muted); }
  pre { margin: 6px 0 10px; padding: 8px; background: var(--bg); border-radius: 5px; font: inherit; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
