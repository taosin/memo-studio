<script>
  import { Select } from 'bits-ui';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';

  export let value = '';
  export let items = [];
  export let id = undefined;
  export let label = undefined;
  export let placeholder = '请选择';
  export let disabled = false;
  export let onValueChange = () => {};
</script>

<Select.Root type="single" bind:value {items} {disabled} {onValueChange}>
  <Select.Trigger {id} aria-label={label} class="tool-select-trigger">
    <span>{items.find((item) => item.value === value)?.label || placeholder}</span>
    <ChevronDown size={16} />
  </Select.Trigger>
  <Select.Portal>
    <Select.Content class="tool-select-content" sideOffset={6}>
      <Select.Viewport class="tool-select-viewport">
        {#each items as item (item.value)}
          <Select.Item value={item.value} label={item.label} class="tool-select-item">
            {#snippet children({ selected })}
              <span>{item.label}</span>
              {#if selected}<Check size={16} />{/if}
            {/snippet}
          </Select.Item>
        {/each}
      </Select.Viewport>
    </Select.Content>
  </Select.Portal>
</Select.Root>
