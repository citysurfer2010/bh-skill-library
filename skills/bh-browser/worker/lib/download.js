'use strict';
/**
 * Downloads a PDF or picture from a signed-in portal: by url only from the portal's own host, by ref through the link
 * or button on the portal page (which may lead to the portal's file host). Buttons that send or change are refused.
 */
const { describe } = require('./page-model');
const { fetchFile } = require('./fetch-file');
const { catcher } = require('./capture');
const { sniff, fileName } = require('./file-type');
const { mayDownload, documentName } = require('./signed-in');
const { watch, awaitFile } = require('./preview');
const { Fail } = require('./errors');

const MAX_BYTES = () => Number(process.env.MAX_DOWNLOAD || 10 * 1024 * 1024);
const CLICK_WAIT_MS = () => Number(process.env.DOWNLOAD_WAIT_MS || 20_000);
const MAX_BYTES_PAGE = 10 * 1024 * 1024;
const tooLarge = () => new Fail('input', 'Die Datei ist größer als 10 MB.');
const noFile = () => new Fail('input', 'Das ist keine PDF- oder Bilddatei.');

// A name in Content-Disposition is only worth taking when it says what the file is.
const NAMED = /filename\*?\s*=[^;]*\.(pdf|jpe?g|png|tiff?|gif|webp|heic)/i;

async function clickForFile(h, ref, { max, userAgent, name }) {
  await h.page.evaluate(watch);
  const image = /\.(jpe?g|png|tiff?)$/i.test(name);
  const capture = catcher({ max, pageMax: MAX_BYTES_PAGE, image }); h.capture = capture;
  try {
    await h.page.locator(`[data-zref="${ref}"]`).evaluate((el) => el.click());
    // An address the browser wanted to save, or a link in a preview: it counts only if it gives a file.
    const load = async (url) => {
      const got = await fetchFile(h.context, url, { max, userAgent }).catch((e) => { if (/größer/.test(e.message)) throw e; return null; });
      return got && sniff(got.body) ? got : null;
    };
    const file = await awaitFile(h, capture, { max, image, load, waitMs: CLICK_WAIT_MS() });
    if (!file) throw new Fail('state', `Nach dem Klick kam keine Datei. Danach: ${capture.summary()}`);
    if (file.error) throw file.error;
    if (file.tooLarge) throw tooLarge();
    // Without a usable name of its own the file gets the one on the button.
    const disposition = name && !NAMED.test(file.disposition || '') ? `attachment; filename="${name}"` : file.disposition;
    return { ...file, url: file.url || h.page.url(), disposition };
  } finally {
    h.capture = null;
    await Promise.all(capture.pages.map((p) => p.close().catch(() => {})));
    await h.page.keyboard.press('Escape').catch(() => {}); // closes a preview dialog
  }
}

async function download(h, { ref, url }, userAgent) {
  if (!h.signedIn) throw new Fail('state', 'Herunterladen geht nur auf einem Portal nach browser_login.');
  if (h.bank) throw new Fail('state', 'Bank (nur ansehen): hier wird nichts heruntergeladen.');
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
