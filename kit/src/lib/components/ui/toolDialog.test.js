import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parse } from 'svelte/compiler';

const source = readFileSync(new URL('./ToolDialog.svelte', import.meta.url), 'utf8');
const script = source.split('<script>')[1].split('</script>')[0]
  .replace(/^\s*import .*;$/gm, '').replace(/export let /g, 'let ');
let content;
function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.name === 'Dialog.Content') content = node;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') walk(value);
  }
}
walk(parse(source).html);

function dialog() {
  let focused = '';
  const trigger = { isConnected: true, focus() { focused = 'trigger'; } };
  const field = { focus() { focused = 'field'; } };
  const context = vm.createContext({ document: { activeElement: trigger }, element: { querySelector: () => field } });
  vm.runInContext(script, context);
  vm.runInContext('content = element', context);
  return {
    focused: () => focused,
    busy: (value) => vm.runInContext(`busy = ${value}`, context),
    event(name) {
      const expression = content.attributes.find((attr) => attr.name === name).value[0].expression;
      const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      vm.runInContext(source.slice(expression.start, expression.end), context)(event);
      return event;
    },
  };
}

test('opening a tool form focuses its first field and closing returns to the invoking button', () => {
  const form = dialog();
  assert.equal(form.event('onOpenAutoFocus').defaultPrevented, true);
  assert.equal(form.focused(), 'field');
  assert.equal(form.event('onCloseAutoFocus').defaultPrevented, true);
  assert.equal(form.focused(), 'trigger');
});

test('Escape and outside clicks cannot dismiss a tool form while saving', () => {
  const form = dialog();
  form.busy(true);
  assert.equal(form.event('onEscapeKeydown').defaultPrevented, true);
  assert.equal(form.event('onInteractOutside').defaultPrevented, true);
  form.busy(false);
  assert.equal(form.event('onEscapeKeydown').defaultPrevented, false);
  assert.equal(form.event('onInteractOutside').defaultPrevented, false);
});
