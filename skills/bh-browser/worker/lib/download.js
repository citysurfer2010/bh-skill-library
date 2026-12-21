'use strict';
/**
 * Downloads a PDF or picture from a signed-in portal: by url only from the portal's own host, by ref through the link
 * or button on the portal page (which may lead to the portal's file host). Buttons that send or change are refused.
 */
const { describe } = require('./page-model');
const { fetchFile, send, cookieHeader, TIMEOUT_MS } = require('./fetch-file');
const guard = require('./guard');
const { sniff, fileName } = require('./file-type');
const { mayDownload, documentName } = require('./signed-in');
const { watch, awaitFile } = require('./preview');
const { Fail } = require('./errors');

const MAX_BYTES = () => Number(process.env.MAX_DOWNLOAD || 10 * 1024 * 1024);
const CLICK_WAIT_MS = () => Number(process.env.DOWNLOAD_WAIT_MS || 20_000);
const MAX_BYTES_PAGE = 10 * 1024 * 1024;
const tooLarge = () => new Fail('input', 'Die Datei ist größer als 10 MB.');
const noFile = () => new Fail('input', 'Das ist keine PDF- oder Bilddatei.');

/**
 * Catches what a click loads before the browser gets it. Possible files are streamed by us with the size limit; what
 * turns out to be a file is kept and the browser's request aborted (downloads stay off in the browser itself).
 */
function catcher(max, pageMax) {
  let done;
  const result = new Promise((resolve) => { done = resolve; });
  const wants = (req) => !['image', 'stylesheet', 'font', 'script', 'media'].includes(req.resourceType()) && /^https?:/.test(req.url());
  const isFile = (req, head) => {
    const type = String(head['content-type'] || '').toLowerCase();
    return /^\s*attachment/i.test(head['content-disposition'] || '') || type.startsWith('application/pdf') || (req.isNavigationRequest() && type.startsWith('image/'));
  };
  const octet = (head) => /^application\/octet-stream/i.test(head['content-type'] || '');
  async function take(route, h) {
    const req = route.request();
    try {
      const headers = { ...req.headers(), 'accept-encoding': 'identity', ...(await cookieHeader(h.context, req.url())) };
      const got = await send(new URL(req.url()), { method: req.method(), headers, data: req.postDataBuffer(), signal: AbortSignal.timeout(TIMEOUT_MS), limit: (status, head) => (isFile(req, head) || octet(head) ? max : pageMax) });
      h.net?.allowStatus(req, got.status);
      const head = { ...got.headers };
      if (!got.body) {
        const next = new URL(head.location, req.url()).href;
        if (req.isNavigationRequest()) { done({ redirect: next }); return route.abort('aborted'); }
        if (!(await guard.check(next)).ok) return route.abort('blockedbyclient');
      } else if (got.status === 200 && (isFile(req, head) || (octet(head) && sniff(got.body)))) {
        done({ body: got.body, disposition: head['content-disposition'], url: req.url() });
        return route.abort('aborted');
      }
      for (const k of ['content-length', 'transfer-encoding', 'connection', 'keep-alive']) delete head[k];
      if (Array.isArray(head['set-cookie'])) head['set-cookie'] = head['set-cookie'].join('\n');
      return route.fulfill({ status: got.status, headers: head, body: got.body || '' });
    } catch (e) {
      if (e instanceof Fail) done({ error: e });
      return route.abort('failed');
    }
  }
  return { wants, take, result, pages: [] };
}

async function clickForFile(h, ref, { max, userAgent, name }) {
  await h.page.evaluate(watch);
  const capture = catcher(max, MAX_BYTES_PAGE); h.capture = capture;
  try {
    await h.page.locator(`[data-zref="${ref}"]`).evaluate((el) => el.click());
    const got = await awaitFile(h, capture, { max, image: /\.(jpe?g|png|tiff?)$/i.test(name), waitMs: CLICK_WAIT_MS() });
    if (!got) throw new Fail('state', 'Nach dem Klick kam keine Datei.');
    if (got.error) throw got.error;
    if (got.tooLarge) throw tooLarge();
    const file = got.redirect || got.href ? await fetchFile(h.context, got.redirect || got.href, { max, userAgent }) : got;
    // A blob has no name of its own: the one on the button is it.
    return { ...file, url: file.url || h.page.url(), disposition: file.disposition || (name ? `attachment; filename="${name}"` : '') };
  } finally {
    h.capture = null;
    await Promise.all(capture.pages.map((p) => p.close().catch(() => {})));
    await h.page.keyboard.press('Escape').catch(() => {}); // closes a preview dialog
  }
}

async function download(h, { ref, url }, userAgent) {
  if (!h.signedIn) throw new Fail('state', 'Herunterladen geht nur auf einem Portal nach browser_login.');
  if (!ref === !url) throw new Fail('input', 'Genau eines angeben: ref oder url.');
  const { allows } = h.signedIn; const max = MAX_BYTES();
  if (!allows(h.page.url())) throw new Fail('state', 'Die Seite ist nicht mehr auf dem angemeldeten Portal.');
  let got;
  if (url) {
    let abs; try { abs = new URL(String(url), h.page.url()); } catch { throw new Fail('input', 'Das ist keine gültige Adresse.'); }
    if (!allows(abs.href)) throw new Fail('input', 'Per url nur Dateien vom angemeldeten Portal; einen Link auf einen Datei-Host mit ref anklicken.');
    got = await fetchFile(h.context, abs.href, { max, userAgent });
  } else {
    const d = await h.page.evaluate(describe, String(ref));
    if (!d) throw new Fail('ref', 'Das Element gibt es auf dieser Seite nicht mehr. Seite neu lesen.');
    if (!mayDownload(d)) throw new Fail('submit', 'Im angemeldeten Portal nur Links und Knöpfe zum Ansehen und Herunterladen, dieser bleibt gesperrt.');
    const link = d.tag === 'a' && /^https?:/.test(d.href) && d.href.split('#')[0] !== h.page.url().split('#')[0] && !d.href.endsWith('#');
    got = link ? await fetchFile(h.context, d.href, { max, userAgent }) : await clickForFile(h, String(ref).replace(/[^a-z0-9]/gi, ''), { max, userAgent, name: documentName(d.text) });
  }
  if (got.body.length > max) throw tooLarge();
  const kind = sniff(got.body);
  if (!kind) throw noFile();
  return { filename: fileName(got.disposition, got.url, kind.ext), mimeType: kind.mimeType, size: got.body.length, base64: got.body.toString('base64') };
}

module.exports = { download };
