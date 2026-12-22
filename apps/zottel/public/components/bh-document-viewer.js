'use strict';
/**
 * BHDocumentViewer — shared viewer for PDF, JPEG and PNG (source: skills/bh-ui-modules, copies are written by scripts/sync-ui-modules.sh).
 *   const viewer = BHDocumentViewer.mount(host, { documents: [{ title, url, mime?, pages?, fileName? }], active, onReady, onError, user, pdfjsBase })
 *   viewer.show(i) · viewer.page(n) · viewer.find(text) → hits · viewer.destroy() · viewer.attach(newHost) keeps a loaded document across a redraw of the page
 * The parts (bh-document-viewer-*.js) register on window.BHDocViewerParts and may load in any order. pdf.js is loaded with the first PDF only.
 */
(() => {
  const P = window.BHDocViewerParts = window.BHDocViewerParts || {};

  function mount(host, opts = {}) {
    const v = {
      opts, docs: (opts.documents || []).slice(), index: -1, gen: 0, dead: false, cur: null, rotation: 0, scrollTop: 0,
      user: opts.user || '', base: opts.pdfjsBase || `${window.APP_BASE || ''}/vendor/pdfjs`, cleanups: [],
    };
    Object.assign(v, P.store.read(v.user));
    P.ui.build(v, host);
    P.input.bind(v);

    async function show(i) {
      if (v.dead || !v.docs.length) return undefined;
      const index = Math.max(0, Math.min(v.docs.length - 1, i | 0));
      const gen = ++v.gen;
      P.load.release(v);
      v.index = index; v.rotation = 0; v.current = 1;
      P.ui.setDocument(v);
      const doc = v.docs[index];
      try {
        const cur = await P.load.open(v, doc, gen);
        if (v.dead || gen !== v.gen) { P.load.dispose(cur); return undefined; }
        v.cur = cur;
        await P.pages.build(v, gen);
        if (v.dead || gen !== v.gen) return undefined;
        P.ui.ready(v);
        opts.onReady?.({ index, pages: v.cur.pages.length, document: doc });
      } catch (e) {
        if (v.dead || gen !== v.gen || e?.name === 'AbortError') return undefined;
        const message = P.load.messageOf(e);
        P.load.release(v);
        P.ui.fail(v, message);
        opts.onError?.(message, e);
      }
      return undefined;
    }

    /** Searches from outside with the search bar open. → number of hits; null: there is nothing to search in */
    async function find(text) {
      if (v.dead || !v.cur?.pdf) return null;
      v.findBar.hidden = false; v.searchInput.value = text;
      await P.search.find(v, text);
      return v.dead ? null : v.hits.length;
    }

    function destroy() {
      if (v.dead) return;
      v.dead = true; v.gen += 1;
      P.load.release(v);
      v.cleanups.splice(0).forEach((fn) => fn());
      v.root.remove();
    }

    v.api = {
      show, destroy,
      page: (n) => P.pages.goTo(v, n),
      find,
      attach(next) { if (v.dead) return false; next.appendChild(v.root); v.scroller.scrollTop = v.scrollTop; return true; },
      get element() { return v.root; },
    };
    v.show = show; v.destroy = destroy;
    v.api.ready = show(opts.active || 0);
    return v.api;
  }

  P.store = {
    key: (user) => `bh-docviewer:${user}`,
    read(user) {
      const state = { zoom: 'width', thumbs: false };
      try {
        const s = JSON.parse(localStorage.getItem(P.store.key(user)) || '{}');
        if (s.zoom === 'width' || s.zoom === 'page' || (s.zoom > 0.1 && s.zoom < 10)) state.zoom = s.zoom;
        state.thumbs = s.thumbs === true;
      } catch { /* private mode or broken entry: defaults */ }
      return state;
    },
    write(v) { try { localStorage.setItem(P.store.key(v.user), JSON.stringify({ zoom: v.zoom, thumbs: v.thumbs })); } catch { /* only until reload */ } },
  };

  window.BHDocumentViewer = { mount };
})();
