function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeLink(url) {
  url = String(url ?? '').trim();
  if (!url) return '';
  // 仅允许 http/https/mailto，避免 javascript: 注入
  if (/^(https?:\/\/|mailto:)/i.test(url)) return url;
  return '';
}

function inline(mdLine) {
  // Parse only source text. Escape at the output boundary, and never run
  // Markdown replacements over generated HTML attributes or code spans.
  const source = String(mdLine ?? '');
  const tokens = /`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let html = '';
  let offset = 0;
  for (const match of source.matchAll(tokens)) {
    html += escapeHtml(source.slice(offset, match.index));
    const [, code, label, url, bold, italic] = match;
    if (code !== undefined) {
      html += `<code>${escapeHtml(code)}</code>`;
    } else if (label !== undefined) {
      const href = safeLink(url);
      const text = inline(label);
      html += href
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${text}</a>`
        : text;
    } else if (bold !== undefined) {
      html += `<strong>${inline(bold)}</strong>`;
    } else {
      html += `<em>${inline(italic)}</em>`;
    }
    offset = match.index + match[0].length;
  }
  return html + escapeHtml(source.slice(offset));
}

export function renderMiniMarkdown(md) {
  const lines = String(md ?? '').split(/\r?\n/);
  let html = '';
  let inList = false;

  function closeList() {
    if (inList) {
      html += '</ul>';
      inList = false;
    }
  }

  for (const raw of lines) {
    const line = raw ?? '';
    const m = line.match(/^\s*-\s+(.*)$/);
    if (m) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${inline(m[1])}</li>`;
      continue;
    }

    closeList();

    if (line.trim() === '') {
      // 空行：分段
      html += '<div style="height:8px"></div>';
      continue;
    }

    html += `<p>${inline(line)}</p>`;
  }

  closeList();
  return html;
}

