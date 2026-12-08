'use strict';
/** Renders the assistant's text: paragraphs, lists, code, bold and safe links. Everything is escaped first. */
window.ZottelText = (() => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function inline(text) {
    return esc(text)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  }

  const UL = /^\s*[-*•]\s+/; const OL = /^\s*\d+[.)]\s+/; const ROW = /^\s*\|.*\|\s*$/; const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const right = (rule) => cells(rule).map((c) => /-:$/.test(c));
  // Amounts and dates align right, as in the sheets Zottel writes.
  const numeric = (v) => /^[-–]?$|^(ca\.\s*)?[-+]?[\d.,]+\s*(€|%|EUR)?(\/\S+)?$|^\d{2}\.\d{2}\.\d{4}$/.test(v);

  function table(rows) {
    const head = cells(rows[0]); const body = rows.slice(2).map(cells); const align = right(rows[1]);
    const num = head.map((_, i) => align[i] || (body.length && body.every((r) => numeric(r[i] || ''))));
    const td = (tag, v, i) => `<${tag}${num[i] ? ' class="zt-num"' : ''}>${inline(v || '')}</${tag}>`;
    return `<div class="zt-table-wrap"><table class="zt-md-table"><thead><tr>${head.map((h, i) => td('th', h, i)).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${head.map((_, i) => td('td', r[i], i)).join('')}</tr>`).join('')}</tbody></table></div>`; // table-exempt: Tabelle in Zottels Antworttext, keine App-Liste
  }

  /** One text part (no code), read line by line: headings, lists, tables and paragraphs may follow each other directly. */
  function blocks(text) {
    const lines = text.split('\n'); const out = []; let para = [];
    const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
    for (let i = 0; i < lines.length;) {
      const l = lines[i];
      if (!l.trim()) { flush(); i += 1; continue; }
      if (ROW.test(l) && RULE.test(lines[i + 1] || '')) {
        flush(); const rows = [l, lines[i + 1]]; i += 2;
        while (i < lines.length && ROW.test(lines[i])) rows.push(lines[i++]);
        out.push(table(rows)); continue;
      }
      const head = /^#{1,4}\s+(.*)$/.exec(l);
      if (head) { flush(); out.push(`<h3>${inline(head[1])}</h3>`); i += 1; continue; }
      const kind = UL.test(l) ? 'ul' : OL.test(l) ? 'ol' : null;
      if (kind) {
        flush(); const re = kind === 'ul' ? UL : OL; const items = [];
        while (i < lines.length && re.test(lines[i])) items.push(`<li>${inline(lines[i++].replace(re, ''))}</li>`);
        out.push(`<${kind}>${items.join('')}</${kind}>`); continue;
      }
      para.push(l); i += 1;
    }
    flush();
    return out.join('');
  }

  function render(text) {
    return String(text || '').split(/(```[\s\S]*?```)/g).map((chunk) => {
      const code = /^```[^\n]*\n?([\s\S]*?)```$/.exec(chunk);
      return code ? `<pre><code>${esc(code[1])}</code></pre>` : blocks(chunk);
    }).join('');
  }

  return { render };
})();
