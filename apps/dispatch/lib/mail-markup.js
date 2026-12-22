'use strict';
/**
 * The small markup of a mail text: **bold** and lines starting with "- " as a list. Everything is escaped before any tag is added.
 * The same file lives in apps/dispatch/lib (it sends what this renders); test/mail.test.js keeps both identical.
 */
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BOLD = /\*\*(?=\S)([^\n]*?\S)\*\*/g;
const inline = (s) => esc(s).replace(BOLD, '<strong>$1</strong>');

function block(text) {
  const out = []; let lines = []; let items = [];
  const paragraph = () => { if (lines.length) out.push(`<p>${lines.join('<br>')}</p>`); lines = []; };
  const list = () => { if (items.length) out.push(`<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`); items = []; };
  for (const raw of text.split('\n')) {
    const item = /^\s*-\s+(.*)$/.exec(raw);
    if (item) { paragraph(); items.push(inline(item[1])); } else { list(); lines.push(inline(raw)); }
  }
  paragraph(); list();
  return out.join('');
}

const toHtml = (text) => String(text || '').replace(/\r\n?/g, '\n').split(/\n{2,}/).filter((b) => b.trim()).map(block).join('');
const toText = (text) => String(text || '').replace(BOLD, '$1');

module.exports = { toHtml, toText };
