'use strict';
/**
 * A click on a document does not always download it: portals build a blob:, open a tab, embed the PDF or show a
 * preview with its own download button. This waits for the file whichever way it comes.
 */
const { sniff } = require('./file-type');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUTTON_AFTER_MS = 1000;

/** In the page, before the click: remember new blobs, and mark what can already be seen. */
function watch() {
  if (!window.__bhBlobHook) {
    const create = URL.createObjectURL;
    URL.createObjectURL = function hooked(o) { if (o instanceof Blob) window.__bhBlobs.push(o); return create.call(URL, o); };
    window.__bhBlobHook = true;
  }
  window.__bhBlobs = [];
  for (const el of document.querySelectorAll('button, a, input[type=button], [role=button], iframe, embed, object, dialog, [role=dialog], [aria-modal=true], .modal')) {
    if (el.getBoundingClientRect().width > 0) el.dataset.zseen = '1';
  }
}

/** In the page: new blob: and data: contents as base64, newest first. Larger than max is only reported. */
async function contents(max) {
  const read = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.onerror = () => resolve(''); r.readAsDataURL(blob); });
  const out = [];
  for (const blob of (window.__bhBlobs || []).slice(-5).reverse()) out.push(blob.size > max ? { head: await read(blob.slice(0, 16)), tooLarge: true } : { base64: await read(blob) });
  for (const el of document.querySelectorAll('iframe, embed, object')) {
    const src = el.getAttribute('src') || el.getAttribute('data') || '';
    const m = !el.dataset.zseen && src.match(/^data:(application\/pdf|image\/[a-z]+)[^,]*;base64,(.*)$/s);
    if (m) out.push(m[2].length > max * 1.4 ? { head: m[2].slice(0, 24), tooLarge: true } : { base64: m[2] });
  }
  return out;
}

/** In the page: did a dialog appear? */
function dialogOpened() {
  return [...document.querySelectorAll('dialog[open], [role=dialog], [aria-modal=true], .modal')].some((el) => !el.dataset.zseen && el.getBoundingClientRect().width > 0);
}

/** In the page: presses the download control a preview brought along. A plain link is handed back instead. */
function pressOwnButton() {
  const shown = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const WHOLE = /^\s*(herunterladen|download|pdf herunterladen|datei herunterladen)\s*$/i;
  const hit = [...document.querySelectorAll('button, a, input[type=button], [role=button]')].find((el) => !el.dataset.zseen && shown(el)
    && [el.innerText || el.value, el.getAttribute('aria-label'), el.title].some((l) => WHOLE.test(l || ''))
    && !/delete|remove|send|upload/i.test(`${el.name || ''} ${el.id || ''}`)
    && !(el.form && [...el.form.elements].some((x) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(x.tagName) && !['hidden', 'submit', 'button'].includes(x.type) && shown(x))));
  if (!hit) return null;
  hit.dataset.zseen = '1';
  if (hit.tagName === 'A' && /^https?:/.test(hit.href) && !hit.getAttribute('href').startsWith('#')) return { href: hit.href };
  hit.click();
  return { pressed: true };
}

/** A blob only counts when its content is the wanted kind: pages make blobs for other things too. */
function fits(base64, image) {
  const kind = sniff(Buffer.from(String(base64).slice(0, 64), 'base64'));
  return !!kind && (kind.mimeType === 'application/pdf' || image);
}

/** → what the capture caught or what load(url) got for an address; null when no file came in time. */
async function awaitFile(h, capture, { max, image, load, waitMs }) {
  const start = Date.now(); let pressed = false; let tried = 0;
  const listening = new Set();
  const listen = (page) => {
    if (listening.has(page)) return;
    listening.add(page);
    page.on('download', (d) => { capture.seen.download = true; capture.downloads.push(d.url()); });
  };
  try {
    listen(h.page);
    while (Date.now() - start < waitMs) {
      const caught = await Promise.race([capture.result, sleep(250)]);
      if (caught) return caught;
      for (; tried < capture.downloads.length; tried++) {
        const file = /^https?:/.test(capture.downloads[tried]) && await load(capture.downloads[tried]);
        if (file) return file;
      }
      for (const page of [h.page, ...capture.pages]) {
        listen(page);
        const found = await page.evaluate(contents, max).catch(() => []);
        if (found.length) capture.seen.blob = true;
        for (const c of found) {
          if (!fits(c.base64 ?? c.head, image)) continue;
          return c.tooLarge ? { tooLarge: true } : { body: Buffer.from(c.base64, 'base64') };
        }
        if (await page.evaluate(dialogOpened).catch(() => false)) capture.seen.dialog = true;
        if (pressed || Date.now() - start < BUTTON_AFTER_MS) continue;
        const own = await page.evaluate(pressOwnButton).catch(() => null);
        const linked = own?.href ? await load(own.href) : null;
        if (linked) return linked;
        pressed = !!own;
      }
    }
    return null;
  } finally {
    for (const page of listening) page.removeAllListeners('download');
  }
}

module.exports = { watch, awaitFile };
