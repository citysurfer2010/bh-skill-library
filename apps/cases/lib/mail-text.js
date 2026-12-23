'use strict';
/** The body of a mail draft as text to read and change, and back. What Gmail added below (signature, quoted mail) stays as it is. */
const ENTITIES = { '&nbsp;': ' ', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
const decode = (s) => s.replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (x) => ENTITIES[x]);
const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const BELOW = /(<br\s*\/?>\s*)*<span[^>]*gmail_signature_prefix|<(div|blockquote)[^>]*class="[^"]*gmail_(signature|quote|attr)|<blockquote[^>]*type="?cite/i;

/** → { own, below }: what was written, and everything from the signature on. */
function split(html) {
  const at = String(html).search(BELOW);
  return at < 0 ? { own: String(html), below: '' } : { own: html.slice(0, at), below: html.slice(at) };
}

const toText = (html) => decode(String(html).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/\s*\n\s*/g, ' ')
  .replace(/<li[^>]*>\s*/gi, '\n- ').replace(/<\/?(strong|b)(\s[^>]*)?>/gi, '**').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|ul|ol|h\d|table|blockquote)>/gi, '\n\n').replace(/<\/tr>/gi, '\n').replace(/<[^>]+>/g, ''))
  .replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Paragraphs, "- " lists and **bold**; everything else is plain text. */
function toHtml(text) {
  const inline = (s) => encode(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return String(text).replace(/\r/g, '').trim().split(/\n{2,}/).map((block) => {
    const out = []; let items = []; let lines = [];
    const flush = () => { if (lines.length) out.push(`<p>${lines.join('<br>')}</p>`); if (items.length) out.push(`<ul>${items.join('')}</ul>`); lines = []; items = []; };
    for (const line of block.split('\n')) {
      const item = /^- (.*)/.exec(line);
      if (item ? lines.length : items.length) flush();
      if (item) items.push(`<li>${inline(item[1])}</li>`); else lines.push(inline(line));
    }
    flush();
    return out.join('');
  }).join('\n');
}

module.exports = { split, toText, toHtml };
