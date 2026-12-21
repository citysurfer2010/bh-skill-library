'use strict';
/**
 * The HTML of a mail, rebuilt for the PDF of the mail (gmail.messagePdf). Mail content is foreign data: nothing is filtered in place,
 * the output is written anew from an allow list. No scripts, styles or forms, no attributes except a link to http(s), table spans and
 * the size of a picture. Pictures only from data: (also the embedded cid: ones), never from the net (tracking pixels, and Google
 * would load them while converting). Long mails are cut, `truncated` says so.
 */
const KEEP = new Set(['p', 'div', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'blockquote', 'pre', 'code', 'a', 'img']);
const VOID = new Set(['br', 'hr', 'img']);
const RAW = new Set(['script', 'style', 'noscript', 'template', 'title', 'xmp', 'textarea']); // without an end tag the rest is theirs
const DROP = new Set([...RAW, 'iframe', 'frameset', 'object', 'applet', 'svg', 'math', 'canvas', 'video', 'audio', 'select', 'button']); // with their content
const MAX_HTML = 4_000_000;
const MAX_TEXT = 300_000;
const MAX_TAGS = 20_000;
const MAX_WIDTH = 600;

const escape = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const attrEntities = (s) => s.replace(/&(amp|lt|gt|quot);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[e]);

/** The end of the tag that starts at `from` (quotes may hold „>“), -1 when it never ends. Linear. */
function tagEnd(s, from) {
  let quote = '';
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === quote) quote = ''; } else if (c === '>') return i;
    else if ((c === '"' || c === "'") && /=\s*$/.test(s.slice(Math.max(from, i - 8), i))) quote = c;
  }
  return -1;
}
function attributes(text) {
  const out = {};
  for (const m of text.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1].toLowerCase()] ??= attrEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}
const number = (v, max) => { const n = /^\d{1,5}(px)?$/.test(v || '') ? parseInt(v, 10) : 0; return n > 0 ? Math.min(n, max) : 0; };

/** → { html, truncated, skippedImages }; image(src) gives the data: URI to embed, or null. */
function cleanHtml(input, image = () => null) {
  const s = String(input ?? '').slice(0, MAX_HTML); const lower = s.toLowerCase();
  const out = []; const open = []; let truncated = String(input ?? '').length > MAX_HTML; let skippedImages = 0; let size = 0; let tags = 0;
  const text = (t) => {
    if (!t) return;
    if (size + t.length > MAX_TEXT) { out.push(t.slice(0, MAX_TEXT - size).replace(/&[^;]*$/, '').replace(/</g, '&lt;').replace(/>/g, '&gt;')); size = MAX_TEXT; truncated = true; return; }
    size += t.length; out.push(t.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  };
  let pos = 0; const endless = new Set(); // tags with no end anywhere further on: searched once, not for every one
  while (pos < s.length && size < MAX_TEXT) {
    const at = s.indexOf('<', pos);
    if (at < 0) { text(s.slice(pos)); break; }
    text(s.slice(pos, at));
    if (s.startsWith('<!--', at)) { const end = s.indexOf('-->', at + 4); pos = end < 0 ? s.length : end + 3; continue; }
    const head = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]{0,30})|^<[!?]/.exec(s.slice(at, at + 40));
    if (!head) { text('<'); pos = at + 1; continue; }
    const end = tagEnd(s, at + head[0].length);
    if (end < 0) break; // an unfinished tag is dropped, as a browser does
    pos = end + 1;
    const [, closing, rawName = ''] = head; const name = rawName.toLowerCase();
    if (!closing && DROP.has(name) && s[end - 1] !== '/') {
      const close = endless.has(name) ? -1 : lower.indexOf(`</${name}`, pos);
      if (close < 0) endless.add(name);
      if (close >= 0) { const after = s.indexOf('>', close); pos = after < 0 ? s.length : after + 1; } else if (RAW.has(name)) pos = s.length;
      continue;
    }
    if (!KEEP.has(name)) continue;
    if (++tags > MAX_TAGS) { truncated = true; break; }
    if (closing) {
      const i = open.lastIndexOf(name);
      if (i >= 0) while (open.length > i) out.push(`</${open.pop()}>`);
      continue;
    }
    const a = attributes(s.slice(at + head[0].length, end));
    if (name === 'img') {
      const src = image(a.src || '');
      if (!src) { if (a.src) skippedImages++; continue; }
      const width = number(a.width, MAX_WIDTH); const height = width && width === parseInt(a.width, 10) ? number(a.height, 2000) : 0;
      out.push(`<img src="${escape(src)}"${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''}>`);
      continue;
    }
    let extra = '';
    if (name === 'a' && /^https?:\/\/\S+$/i.test(a.href || '')) extra = ` href="${escape(a.href)}"`;
    if (name === 'td' || name === 'th') for (const k of ['colspan', 'rowspan']) if (number(a[k], 50)) extra += ` ${k}="${number(a[k], 50)}"`;
    out.push(`<${name}${extra}>`);
    if (!VOID.has(name)) open.push(name);
  }
  if (size >= MAX_TEXT && pos < s.length) truncated = true;
  while (open.length) out.push(`</${open.pop()}>`);
  return { html: out.join(''), truncated, skippedImages };
}

module.exports = { cleanHtml, escape, MAX_TEXT };
