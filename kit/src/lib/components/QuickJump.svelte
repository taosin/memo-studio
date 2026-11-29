<script>
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import { Dialog, Command } from 'bits-ui';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';
  import { workspaceGroups, workspaceHref } from '$lib/workspace.js';

  export let isAdmin = false;
  let open = false;
  let shortcut = 'Ctrl K';
  let returnFocus;
  let input = null;

  onMount(() => { if (/Mac|iPhone|iPad/.test(navigator.platform)) shortcut = '⌘ K'; });

  function handleShortcut(event) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k') return;
    if (!open && document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    event.preventDefault();
    if (!open) returnFocus = document.activeElement;
    open = !open;
  }

  function restoreFocus(event) {
    if (returnFocus?.isConnected) {
      event.preventDefault();
      returnFocus.focus();
    }
    returnFocus = null;
  }

  function selectTool(id) {
    open = false;
    goto(workspaceHref($page.url, id));
  }

  $: sections = [
    { label: '工作台', tools: [{ id: '', label: '笔记' }] },
    ...workspaceGroups.map((group) => ({
      ...group, tools: group.tools.filter((tool) => !tool.adminOnly || isAdmin)
    }))
  ];
</script>

<svelte:window on:keydown={handleShortcut} />
<Dialog.Root bind:open>
  <Dialog.Trigger class="jump-trigger" aria-label="快捷跳转">
    <Search size={16} aria-hidden="true" /><span>快捷跳转</span><kbd>{shortcut}</kbd>
  </Dialog.Trigger>
  <Dialog.Portal>
    <Dialog.Overlay class="jump-overlay" />
    <Dialog.Content class="jump-dialog" onOpenAutoFocus={(e) => { e.preventDefault(); input?.focus(); }} onCloseAutoFocus={restoreFocus}>
      <Dialog.Title class="visually-hidden">快捷跳转</Dialog.Title>
      <Command.Root label="工作台入口" loop>
        <div class="jump-search">
          <Search size={20} aria-hidden="true" />
          <Command.Input bind:ref={input} placeholder="搜索工作台入口…" aria-label="搜索工作台入口" />
          <Dialog.Close aria-label="关闭快捷跳转" class="jump-close"><X size={18} /></Dialog.Close>
        </div>
        <Command.List class="jump-list">
          <Command.Viewport>
            <Command.Empty class="jump-empty">没有匹配的入口</Command.Empty>
            {#each sections as section (section.label)}
              <Command.Group>
                <Command.GroupHeading class="jump-group">{section.label}</Command.GroupHeading>
                <Command.GroupItems>
                  {#each section.tools as tool (tool.id)}
                    <Command.Item class="jump-item" value={tool.label} keywords={[tool.id, section.label]} onSelect={() => selectTool(tool.id)}>
                      {tool.label}<CornerDownLeft size={14} aria-hidden="true" />
                    </Command.Item>
                  {/each}
                </Command.GroupItems>
              </Command.Group>
            {/each}
          </Command.Viewport>
        </Command.List>
      </Command.Root>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.jump-trigger) { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--panel); color: var(--muted); padding: 5px 8px; border-radius: 6px; font-size: 13px; cursor: pointer; }
  :global(.jump-trigger:hover), :global(.jump-close:hover) { background: var(--panel-2); color: var(--text); }
  kbd { border: 1px solid var(--border); padding: 0 4px; border-radius: 4px; font: 11px/1.5 var(--font-body); }
  :global(.jump-overlay) { position: fixed; inset: 0; z-index: 100; background: rgb(0 0 0 / .48); }
  :global(.jump-dialog) { position: fixed; z-index: 101; top: min(18dvh, 140px); left: 50%; transform: translateX(-50%); width: min(460px, calc(100% - 28px)); border-radius: 12px; border: 1px solid var(--border); background: var(--panel); color: var(--text); box-shadow: 0 20px 70px rgb(0 0 0 / .25); overflow: hidden; }
  .jump-search { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); color: var(--muted); }
  .jump-search :global(input) { padding: 4px 0; flex: 1; min-width: 0; border: 0; background: transparent; color: var(--text); outline-offset: 2px; }
  :global(.jump-close) { display: grid; place-items: center; border: 0; background: transparent; color: var(--muted); padding: 6px; cursor: pointer; border-radius: 6px; }
  :global(.jump-list) { padding: 5px 8px 9px; overflow-y: auto; max-height: min(58dvh, 440px); }
  :global(.jump-group) { color: var(--muted); font-size: 12px; font-weight: 650; padding: 6px 8px 2px; }
  :global(.jump-item) { display: flex; justify-content: space-between; align-items: center; cursor: pointer; border-radius: 7px; padding: 4px 8px; }
  :global(.jump-item svg) { visibility: hidden; }
  :global(.jump-item[data-selected]) { background: var(--accent-soft); color: var(--accent); }
  :global(.jump-item[data-selected] svg) { visibility: visible; }
  :global(.jump-empty) { padding: 16px; color: var(--muted); }
  @media (pointer: coarse) {
    :global(.jump-item), :global(.jump-close) { min-height: 40px; }
  }
  @media (max-width: 640px) {
    :global(.jump-trigger) { width: 40px; height: 40px; padding: 0; justify-content: center; }
    :global(.jump-trigger span), kbd { display: none; }
  }
</style>
