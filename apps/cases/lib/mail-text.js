'use strict';
/** The body of a mail draft: what was written, cut off from signature and quoted mail, and an allowlist that rebuilds any HTML (as in Zottel). */
const KEEP = new Set(['p', 'div', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'a', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'pre', 'code']);
const VOID = new Set(['br', 'hr']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'", apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|nbsp|apos|#39);/g, (_, e) => ENTITIES[e]);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const text = (s) => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const BELOW = /(<br\s*\/?>\s*)*<span[^>]*gmail_signature_prefix|<(div|blockquote)[^>]*class="[^"]*gmail_(signature|quote|attr)|<blockquote[^>]*type="?cite/i;

/** → { own, below }: what was written, and everything from the signature on. */
function split(html) {
  const at = String(html).search(BELOW);
  return at < 0 ? { own: String(html), below: '' } : { own: html.slice(0, at), below: html.slice(at) };
}

function link(attrs) {
  const m = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  const url = decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  return /^(https?:\/\/|mailto:|tel:)[^\s<>"]+$/i.test(url) ? ` href="${esc(url)}"` : '';
}

/** Only the tags above, no attributes but a harmless link address, everything closed. */
function sanitize(html) {
  const src = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|head|title|iframe|object|svg|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, '');
  const out = []; const open = []; let last = 0;
  for (const m of src.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>/gi)) {
    out.push(text(src.slice(last, m.index))); last = m.index + m[0].length;
    const tag = m[2].toLowerCase();
    if (!KEEP.has(tag)) continue;
    if (VOID.has(tag)) { out.push(`<${tag}>`); continue; }
    if (!m[1]) { open.push(tag); out.push(`<${tag}${tag === 'a' ? link(m[3]) : ''}>`); continue; }
    const at = open.lastIndexOf(tag);
    if (at >= 0) while (open.length > at) out.push(`</${open.pop()}>`);
  }
  out.push(text(src.slice(last)));
  while (open.length) out.push(`</${open.pop()}>`);
  return out.join('').trim();
}

/** For the history: the same words without formatting. */
const toText = (html) => decode(sanitize(html).replace(/\s*\n\s*/g, ' ').replace(/<li>/g, '\n- ').replace(/<br>|<\/tr>/g, '\n').replace(/<\/(p|div|ul|ol|h[1-4]|table|blockquote)>/g, '\n\n').replace(/<[^>]+>/g, ''))
  .replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
/** A plain draft as HTML. */
const fromPlain = (s) => String(s).replace(/\r/g, '').trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

module.exports = { split, sanitize, toText, fromPlain };
