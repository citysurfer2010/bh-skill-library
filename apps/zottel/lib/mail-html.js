'use strict';
/** Mail bodies: plain text with light markup → HTML, and an allowlist that rebuilds any HTML from scratch. */
const KEEP = new Set(['p', 'div', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'a', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'pre', 'code']);
const VOID = new Set(['br', 'hr']);
const BLOCK_END = /<\/(p|div|ul|ol|li|blockquote|h[1-4]|tr|table|pre)>$|<(br|hr)>$/;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'", apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|nbsp|apos|#39);/g, (_, e) => ENTITIES[e]);
const text = (s) => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function link(attrs) {
  const m = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  const url = decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  return /^(https?:\/\/|mailto:|tel:)[^\s<>"]+$/i.test(url) ? ` href="${esc(url)}"` : '';
}

function sanitize(html) {
  const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|head|title|iframe|object|svg|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, '');
  const out = []; const open = []; let last = 0;
  const push = (s) => out.push(BLOCK_END.test(s) ? `${s}\n` : s);
  for (const m of src.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>/gi)) {
    out.push(text(src.slice(last, m.index))); last = m.index + m[0].length;
    const tag = m[2].toLowerCase();
    if (!KEEP.has(tag)) continue;
    if (VOID.has(tag)) { push(`<${tag}>`); continue; }
    if (!m[1]) { open.push(tag); out.push(`<${tag}${tag === 'a' ? link(m[3]) : ''}>`); continue; }
    const at = open.lastIndexOf(tag);
    if (at >= 0) while (open.length > at) push(`</${open.pop()}>`);
  }
  out.push(text(src.slice(last)));
  while (open.length) push(`</${open.pop()}>`);
  return out.join('').replace(/\n{2,}/g, '\n').trim();
}

const inline = (s) => esc(s)
  .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
  .replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,;:!?])/g, '$1<a href="$2">$2</a>');
const BULLET = /^\s*[-*•]\s+/; const NUMBER = /^\s*(\d+)[.)]\s+/;

/** "3. Dezember" is a date: a numbered list starts at 1 and has at least two entries in order. */
function numbered(lines, i) {
  let n = 0;
  while (i + n < lines.length && Number(NUMBER.exec(lines[i + n])?.[1]) === n + 1) n += 1;
  return n > 1 ? n : 0;
}

function fromText(value) {
  const lines = String(value || '').replace(/\r/g, '').split('\n'); const out = []; let para = [];
  const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  for (let i = 0; i < lines.length;) {
    let n = 0; while (i + n < lines.length && BULLET.test(lines[i + n])) n += 1;
    const list = n ? ['ul', BULLET, n] : ['ol', NUMBER, numbered(lines, i)];
    if (list[2]) {
      flush(); out.push(`<${list[0]}>${lines.slice(i, i + list[2]).map((l) => `<li>${inline(l.replace(list[1], ''))}</li>`).join('')}</${list[0]}>`); i += list[2];
    } else { if (lines[i].trim()) para.push(lines[i]); else flush(); i += 1; }
  }
  flush();
  return sanitize(out.join(''));
}

const toText = (html) => decode(String(html || '').replace(/<li>/g, '- ').replace(/<br>|<\/(p|div|li|tr|h[1-4])>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
const looksHtml = (s) => /<(p|div|br|ul|ol|li|table|strong|b|em|a|h[1-4]|html|body|span)\b[^>]*>/i.test(s);

module.exports = { sanitize, fromText, toText, looksHtml };
