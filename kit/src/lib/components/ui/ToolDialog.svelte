<script>
  import { Dialog } from 'bits-ui';
  import X from '@lucide/svelte/icons/x';

  export let open = false;
  export let title = '';
  export let description = '';
  export let busy = false;
  export let message = '';
  export let onClose = () => {};
  let opener;
  let content = null;

  function focusFirstField(event) {
    opener = document.activeElement;
    const field = content?.querySelector('input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), [role="combobox"]:not(:disabled)');
    if (field) {
      event.preventDefault();
      field.focus();
    }
  }

  function close(value) {
    if (!value && !busy) onClose();
  }

  function restoreFocus(event) {
    if (opener?.isConnected) {
      event.preventDefault();
      opener.focus();
    }
  }
</script>

<Dialog.Root {open} onOpenChange={close}>
  <Dialog.Portal>
    <Dialog.Overlay class="tool-overlay" />
    <Dialog.Content
      bind:ref={content}
      class="tool-dialog"
      onOpenAutoFocus={focusFirstField}
      onCloseAutoFocus={restoreFocus}
      onEscapeKeydown={(event) => { if (busy) event.preventDefault(); }}
      onInteractOutside={(event) => { if (busy) event.preventDefault(); }}
    >
      <Dialog.Title class="tool-dialog-title">{title}</Dialog.Title>
      {#if description}<Dialog.Description class="tool-dialog-description">{description}</Dialog.Description>{/if}
      <button class="tool-dialog-close" type="button" aria-label={`关闭${title}`} disabled={busy} onclick={onClose}><X size={18} /></button>
      {#if message}<div class="toast" role="status">{message}</div>{/if}
      <slot />
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
