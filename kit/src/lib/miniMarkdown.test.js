import test from 'node:test';
import assert from 'node:assert/strict';

import { renderMiniMarkdown } from './miniMarkdown.js';

test('renderMiniMarkdown escapes HTML to prevent XSS', () => {
  const html = renderMiniMarkdown(`<img src=x onerror=alert(1)>`);
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('<img'));
});

test('renderMiniMarkdown blocks javascript: links', () => {
  const html = renderMiniMarkdown(`[x](javascript:alert(1))`);
  assert.ok(!html.includes('href="javascript:'));
});

test('renderMiniMarkdown renders bold/list/link/code', () => {
  const md = [
    '**b**',
    '- item',
    '[t](https://example.com)',
    '`code`'
  ].join('\n');
  const html = renderMiniMarkdown(md);
  assert.ok(html.includes('<strong>b</strong>'));
  assert.ok(html.includes('<ul>') && html.includes('<li>'));
  assert.ok(html.includes('href="https://example.com"'));
  assert.ok(html.includes('<code>code</code>'));
});

test('link text and query delimiters are escaped exactly once', () => {
  assert.equal(
    renderMiniMarkdown('[A & B](https://example.test/?a=1&b=2)'),
    '<p><a href="https://example.test/?a=1&amp;b=2" target="_blank" rel="noreferrer noopener">A &amp; B</a></p>'
  );
});

test('formatting syntax inside a URL cannot modify the generated attribute', () => {
  assert.equal(
    renderMiniMarkdown('[**Label**](https://example.test/?bold=**keep**&italic=*keep*&code=`keep`)'),
    '<p><a href="https://example.test/?bold=**keep**&amp;italic=*keep*&amp;code=`keep`" target="_blank" rel="noreferrer noopener"><strong>Label</strong></a></p>'
  );
});

test('code spans preserve markdown syntax as literal escaped text', () => {
  assert.equal(
    renderMiniMarkdown('`[A & B](https://example.test) **bold** <img src=x>`'),
    '<p><code>[A &amp; B](https://example.test) **bold** &lt;img src=x&gt;</code></p>'
  );
});

test('link labels and attribute quotes cannot inject HTML', () => {
  assert.equal(
    renderMiniMarkdown('[<img src=x> "A"](https://example.test/?q=" onmouseover="x&b=2)'),
    '<p><a href="https://example.test/?q=&quot; onmouseover=&quot;x&amp;b=2" target="_blank" rel="noreferrer noopener">&lt;img src=x&gt; &quot;A&quot;</a></p>'
  );
  for (const url of ['javascript:alert', 'JavaScript:alert', 'java&#x73;cript:alert', 'data:text/html,evil']) {
    const html = renderMiniMarkdown(`[A & <B>](${url})`);
    assert.equal(html, '<p>A &amp; &lt;B&gt;</p>');
  }
});

