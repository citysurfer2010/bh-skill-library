'use strict';
/** BHDocumentViewer: fetching a file, loading pdf.js on first use, error texts, freeing memory. */
(() => {
  const P = window.BHDocViewerParts = window.BHDocViewerParts || {};
  const libs = new Map();

  class ViewerError extends Error {}

  function lib(base) {
    if (!libs.has(base)) {
      const loading = import(`${base}/legacy/build/pdf.min.mjs`).then((m) => { m.GlobalWorkerOptions.workerSrc = `${base}/legacy/build/pdf.worker.min.mjs`; return m; });
      loading.catch(() => libs.delete(base)); // a failed load is tried again with the next document
      libs.set(base, loading);
    }
    return libs.get(base);
  }

  /** The kind comes from the bytes, not from a name or header */
  function kindOf(b) {
    const head = String.fromCharCode(...b.subarray(0, 1024));
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (head.startsWith('\u0089PNG')) return 'image/png';
    return head.includes('%PDF-') ? 'application/pdf' : '';
  }

  const STATUS = { 401: 'Bitte neu anmelden.', 403: 'Kein Zugriff auf diese Datei.', 404: 'Die Datei wurde nicht gefunden.', 413: 'Die Datei ist zu groß für die Vorschau.', 415: 'Diese Dateiart kann hier nicht angezeigt werden.' };

  async function fetchBytes(url, signal) {
    let res;
    try { res = await fetch(url, { signal, credentials: 'same-origin' }); } catch (e) { if (e.name === 'AbortError') throw e; throw new ViewerError('Keine Verbindung zum Server.'); }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new ViewerError(body?.error || STATUS[res.status] || `Die Datei konnte nicht geladen werden (Fehler ${res.status}).`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  async function open(v, doc, gen) {
    const abort = new AbortController();
    v.abort = abort;
    const bytes = await fetchBytes(doc.url, abort.signal);
    const type = kindOf(bytes);
    if (!type) throw new ViewerError(String(doc.mime || '').includes('pdf') ? 'Die Datei ist beschädigt oder kein PDF.' : 'Diese Dateiart kann hier nicht angezeigt werden.');
    const cur = { type, blobUrl: URL.createObjectURL(new Blob([bytes], { type })), pages: [], doc };
    try {
      if (type !== 'application/pdf') {
        const img = new Image();
        img.src = cur.blobUrl;
        await img.decode().catch(() => { throw new ViewerError('Das Bild ist beschädigt.'); });
        cur.image = img;
        return cur;
      }
      cur.lib = await lib(v.base).catch(() => { throw new ViewerError('Die Anzeige konnte nicht geladen werden.'); });
      if (v.dead || gen !== v.gen) return cur;
      // pdf.js hands the buffer to its worker, so the blob above was made first
      cur.task = cur.lib.getDocument({ data: bytes, cMapUrl: `${v.base}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${v.base}/standard_fonts/`, wasmUrl: `${v.base}/wasm/`, iccUrl: `${v.base}/iccs/`, isEvalSupported: false, enableXfa: false });
      v.pending = cur.task;
      cur.pdf = await cur.task.promise;
      return cur;
    } catch (e) {
      dispose(cur);
      throw e;
    }
  }

  function messageOf(e) {
    if (e instanceof ViewerError) return e.message;
    if (e?.name === 'PasswordException') return 'Das PDF ist mit einem Passwort geschützt.';
    if (e?.name === 'InvalidPDFException') return 'Die Datei ist beschädigt oder kein PDF.';
    return 'Die Datei konnte nicht angezeigt werden.';
  }

  function dispose(cur) {
    if (!cur || cur.disposed) return;
    cur.disposed = true;
    for (const p of cur.pages) P.pages.drop(p);
    cur.pages = [];
    cur.task?.destroy().catch(() => {}); // ends the worker of this document
    URL.revokeObjectURL(cur.blobUrl);
  }

  function release(v) {
    v.abort?.abort();
    v.pending?.destroy().catch(() => {});
    v.abort = null; v.pending = null;
    P.pages.stop(v);
    P.search.reset(v);
    dispose(v.cur);
    v.cur = null;
  }

  P.load = { open, release, dispose, messageOf, kindOf };
})();
