<script>
  import { theme, setTheme } from "$lib/theme.js";
  import { getResourcePageSize, saveResourcePageSize } from "$lib/preferences.js";
  import { onMount, onDestroy } from "svelte";
  import { RadioGroup } from 'bits-ui';
  import Sun from '@lucide/svelte/icons/sun';
  import Moon from '@lucide/svelte/icons/moon';

  let currentTheme = "dark";
  let pageSize = 20;
  let toast = "";

  const unsub = theme.subscribe((t) => {
    currentTheme = t;
  });

  function setToast(s) {
    toast = s;
    setTimeout(() => (toast = ""), 1500);
  }

  function savePageSize() {
    try {
      pageSize = saveResourcePageSize(pageSize);
      setToast("已保存每页条数");
    } catch (e) {
      setToast(e?.message || "保存失败");
    }
  }

  function selectTheme(t) {
    setTheme(t);
    setToast("主题已切换");
  }

  onMount(() => {
    pageSize = getResourcePageSize();
  });
  onDestroy(unsub);
</script>

<svelte:head>
  <title>设置 - Memo Studio</title>
</svelte:head>

<div class="wrap tool-page tool-settings">
  <div class="card">
    <div class="row">
      <h1 class="title">设置</h1>
      <a class="link" href="/">返回首页</a>
    </div>
    <p class="hint">应用偏好仅保存在本机，不会同步到服务器。</p>

    {#if toast}
      <div class="toast" role="status">{toast}</div>
    {/if}

    <section class="section">
      <h3 class="sectionTitle">外观</h3>
      <div class="option">
        <span class="optionLabel">主题</span>
        <RadioGroup.Root value={currentTheme} onValueChange={selectTheme} class="tool-theme-group" aria-label="主题">
          <RadioGroup.Item value="dark" class="tool-theme-choice"><Moon size={20} /><span>深色</span><small>深色背景，柔和对比</small></RadioGroup.Item>
          <RadioGroup.Item value="light" class="tool-theme-choice"><Sun size={20} /><span>浅色</span><small>适合明亮的使用环境</small></RadioGroup.Item>
        </RadioGroup.Root>
      </div>
    </section>

    <section class="section">
      <h3 class="sectionTitle">列表与分页</h3>
      <div class="option">
        <label class="optionLabel" for="resource-page-size">资源库每页条数</label>
        <div class="optionValue">
          <input
            id="resource-page-size"
            type="number"
            class="input"
            bind:value={pageSize}
            min="5"
            max="100"
          />
          <button class="btn small" on:click={savePageSize}>保存</button>
        </div>
        <p class="muted">每页可显示 5–100 个资源。</p>
      </div>
    </section>

    <section class="section">
      <h3 class="sectionTitle">关于</h3>
      <p class="muted">
        设置项存储在浏览器本地，清除站点数据会恢复默认。主题与顶栏切换按钮同步。
      </p>
    </section>
  </div>
</div>
