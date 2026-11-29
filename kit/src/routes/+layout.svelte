<script>
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/stores';
  import { theme, applyTheme, toggleTheme } from '$lib/theme.js';
  import { workspaceGroups, resolveTool, workspaceHref } from '$lib/workspace.js';
  import StudioBrand from '$lib/components/StudioBrand.svelte';
  import QuickJump from '$lib/components/QuickJump.svelte';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import Library from '@lucide/svelte/icons/library';
  import Chart from '@lucide/svelte/icons/chart-no-axes-column';
  import UserRound from '@lucide/svelte/icons/user-round';
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import PanelRightClose from '@lucide/svelte/icons/panel-right-close';
  import '$lib/styles/design.css';
  import '$lib/styles/tools.css';

  const areaIcons = { notebooks: Library, stats: Chart, profile: UserRound };
  let authed = false;
  let isAdmin = false;
  let username = '';

  function syncAuth() {
    try {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      authed = Boolean(localStorage.getItem('token'));
      isAdmin = !!user?.is_admin;
      username = String(user?.username || '');
    } catch {
      authed = false;
      isAdmin = false;
      username = '';
    }
  }

  afterNavigate(syncAuth);
  $: atWorkspace = authed && $page.url.pathname === '/';
  $: activeTool = atWorkspace ? resolveTool($page.url.searchParams.get('tool'), isAdmin) : undefined;
  $: activeGroup = workspaceGroups.find((group) => group.tools.includes(activeTool));
  $: toolModule = activeTool?.load();
  $: if (atWorkspace && !activeTool) document.title = '我的笔记 - Memo Studio';
  $: onLogin = $page.url.pathname === '/login';

  onMount(() => {
    const unsubscribe = theme.subscribe(applyTheme);
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/service-worker.js').catch(() => {});
    }
    syncAuth();
    window.addEventListener('storage', syncAuth);
    return () => { window.removeEventListener('storage', syncAuth); unsubscribe(); };
  });
</script>

<svelte:head>
  <title>Memo Studio</title>
  <meta name="theme-color" content={$theme === 'dark' ? '#111419' : '#f5f6f8'} />
</svelte:head>



<div class="studio-shell" class:authenticated={authed}>
  <a class="skip-link" href="#workspace-main">跳至内容</a>
  {#if authed}
    <aside class="rail" aria-label="工作区">
      <div class="rail-brand"><StudioBrand /></div>
      <nav class="areas" aria-label="工作台导航">
        <a href={workspaceHref($page.url)} aria-current={atWorkspace && !activeTool ? 'page' : undefined}>
          <BookOpen size={20} /><span>笔记</span>
        </a>
        {#each workspaceGroups as group}
          <a href={workspaceHref($page.url, activeGroup === group ? activeTool.id : group.tools[0].id)}
             aria-current={activeGroup === group ? 'location' : undefined}>
            <svelte:component this={areaIcons[group.tools[0].id]} size={20} /><span>{group.label}</span>
          </a>
        {/each}
      </nav>
      <a class="account-link" href={workspaceHref($page.url, 'profile')} aria-label="打开个人信息">
        <span class="avatar">{Array.from(username)[0]?.toUpperCase() || 'M'}</span>
        <span class="account-name">{username || '个人信息'}</span><ChevronRight size={15} />
      </a>
    </aside>
  {/if}

  <div class="stage">
    <header class="topbar">
      {#if authed}
        <div class="breadcrumb"><span>工作台</span><ChevronRight size={14} /><strong>{activeGroup?.label || '笔记'}</strong></div>
        <div class="mobile-brand"><StudioBrand /></div>
      {:else}
        <StudioBrand />
      {/if}
      <div class="head-actions">
        {#if authed}<QuickJump {isAdmin} />
        {:else if !onLogin}<a class="login-link" href="/login">登录</a>{/if}
        <button class="theme-toggle" on:click={toggleTheme} aria-label="切换主题" title={$theme === 'dark' ? '切换至浅色' : '切换至深色'}>
          {#if $theme === 'dark'}<Sun size={18} />{:else}<Moon size={18} />{/if}
        </button>
      </div>
    </header>

    <main id="workspace-main" tabindex="-1" class="main" class:split={!!activeTool} class:public-view={!authed}>
      <div class="stream"><slot /></div>
      {#if activeTool}
        <aside class="tool-panel" aria-label={activeGroup.label}>
          <div class="panel-bar">
            <nav class="tool-tabs" aria-label={activeGroup.label + '工具'}>
              {#each activeGroup.tools.filter((tool) => !tool.adminOnly || isAdmin) as tool}
                <a href={workspaceHref($page.url, tool.id)} aria-current={tool === activeTool ? 'page' : undefined}>{tool.label}</a>
              {/each}
            </nav>
            <a class="close-tool" href={workspaceHref($page.url)} aria-label="收起工具" title="收起工具">
              <PanelRightClose size={16} /><span>收起工具</span>
            </a>
          </div>
          <div class="tool-body">
            {#await toolModule}
              <p role="status">正在打开{activeTool.label}…</p>
            {:then module}
              <svelte:component this={module.default} />
            {:catch}
              <p role="alert">工具加载失败。<button on:click={() => (toolModule = activeTool.load())}>重试</button></p>
            {/await}
          </div>
        </aside>
      {/if}
    </main>
  </div>
</div>

<style>
  .studio-shell { --header-height: 48px; min-height: 100dvh; }
  .authenticated { --rail-width: clamp(164px, 13vw, 192px); display: grid; grid-template-columns: var(--rail-width) minmax(0, 1fr); }
  .stage, .stream, .tool-panel, .tool-body { min-width: 0; }
  .skip-link { position: fixed; top: 8px; left: 8px; transform: translateY(-160%); z-index: 120; padding: 8px 16px; border-radius: 8px; color: var(--on-accent); background: var(--accent); }
  .skip-link:focus { transform: none; }
  .rail { position: sticky; top: 0; height: 100dvh; display: flex; flex-direction: column; border-right: 1px solid var(--border); background: var(--rail); padding: 0 10px; }
  .rail-brand { display: flex; align-items: center; min-height: var(--header-height); padding-inline: 4px; }
  .areas { display: grid; gap: 3px; margin-top: 10px; }
  .areas a { display: flex; align-items: center; gap: 10px; padding: 6px 10px; min-height: 36px; border-radius: 6px; color: var(--muted); text-decoration: none; font-weight: 550; }
  .areas a:hover, .account-link:hover, .theme-toggle:hover, .close-tool:hover, .tool-tabs a:hover { background: var(--panel-2); color: var(--text); }
  .areas a[aria-current] { background: var(--accent-soft); color: var(--accent); font-weight: 700; }
  .account-link { display: flex; gap: 8px; align-items: center; margin: auto 0 10px; padding: 9px 3px 2px; border-top: 1px solid var(--border); text-decoration: none; }
  .account-link :global(svg) { margin-inline-start: auto; flex-shrink: 0; color: var(--muted); }
  .avatar { display: grid; width: 34px; height: 34px; place-items: center; flex-shrink: 0; border: 1px solid var(--border-2); background: var(--panel); color: var(--accent); border-radius: 50%; font: 600 15px/1 var(--font-display); }
  .account-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; font-size: 14px; }
  .topbar { display: flex; justify-content: space-between; align-items: center; min-height: var(--header-height); padding: 5px clamp(14px, 1.6vw, 24px); border-bottom: 1px solid var(--border); }
  .breadcrumb, .head-actions, .close-tool { display: flex; align-items: center; gap: 10px; }
  .breadcrumb { font-size: 13px; color: var(--muted); }
  .breadcrumb strong { font-weight: 600; color: var(--text); }
  .theme-toggle { display: grid; place-items: center; cursor: pointer; height: 36px; width: 36px; background: transparent; border: 1px solid var(--border); border-radius: 50%; }
  .login-link { color: var(--accent); font-weight: 600; }
  .mobile-brand { display: none; }
  .main { max-width: 1090px; margin-inline: auto; padding: clamp(12px, 1.4vw, 20px); }
  .public-view { max-width: none; padding: 0; }
  .main.split { display: grid; align-items: start; grid-template-columns: minmax(0, 1.16fr) minmax(0, 1fr); gap: clamp(12px, 1.2vw, 18px); max-width: 1610px; }
  .tool-panel { container: tools-panel / inline-size; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); box-shadow: var(--shadow); }
  .panel-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-inline: 8px; border-bottom: 1px solid var(--border); }
  .close-tool { flex-shrink: 0; justify-content: center; gap: 4px; min-height: 32px; min-width: 32px; font-size: 12px; color: var(--muted); text-decoration: none; padding: 4px; border-radius: 6px; }
  .tool-tabs { display: flex; min-width: 0; gap: 2px; flex-wrap: wrap; }
  .tool-tabs a { display: inline-flex; align-items: center; min-height: 38px; color: var(--muted); font-size: 13px; text-decoration: none; padding: 6px 8px; border-bottom: 2px solid transparent; }
  .tool-tabs a[aria-current] { border-color: var(--accent); color: var(--accent); font-weight: 700; }
  @container tools-panel (max-width: 360px) { .close-tool span { display: none; } }
  .tool-body :global(.row > a.link[href="/"]) { display: none; }
  .tool-body > p { padding: 8px 20px; }
  @media (min-width: 1041px) and (max-width: 1199px) {
    .authenticated { --rail-width: 155px; }
    .rail { padding-inline: 9px; }
    .rail-brand { padding-inline: 2px; }
  }
  @media (max-width: 1040px) {
    .main.split { display: block; max-width: 850px; }
    .split .stream { display: none; }
  }
  @media (max-width: 760px) {
    .studio-shell { --header-height: 52px; }
    .authenticated { display: block; padding-bottom: calc(60px + env(safe-area-inset-bottom)); }
    .rail { display: contents; }
    .rail-brand, .account-link, .breadcrumb { display: none; }
    .mobile-brand { display: flex; }
    .areas { position: fixed; z-index: 20; bottom: 0; left: 0; right: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px; margin: 0; padding: 3px 6px calc(3px + env(safe-area-inset-bottom)); background: var(--panel); border-top: 1px solid var(--border); }
    .areas a { flex-direction: column; justify-content: center; gap: 1px; padding: 2px 5px; min-height: 44px; font-size: 12px; }
    .topbar { padding: 4px 12px; }
    .head-actions { gap: 6px; }
    .theme-toggle { width: 40px; height: 40px; }
    .main:not(.public-view) { padding: 12px 10px; }
    .tool-tabs a, .close-tool { min-height: 40px; }
    .close-tool { min-width: 40px; }
  }
</style>
