'use strict';
/** A document of this chat beside the conversation: read, scroll and search in it. Address /c/<chat>?doc=<file>. */
window.ZottelDocs = (() => {
  const esc = (s) => AppShell.esc(s);
  let viewer = null; let shown = null;
  const wanted = () => new URLSearchParams(location.search).get('doc');
  const address = (file) => { const u = new URL(location.href); if (file) u.searchParams.set('doc', file); else u.searchParams.delete('doc'); history.replaceState(null, '', u); };

  function close() { viewer?.destroy(); viewer = null; shown = null; address(null); }

  /** list: all documents of the chat, for the arrows in the head of the panel. */
  function open(chat, doc, list = []) {
    if (shown === doc.file) return;
    viewer?.destroy(); viewer = null;
    const i = list.findIndex((d) => d.file === doc.file); const go = (n) => (i >= 0 && list[n] ? () => open(chat, list[n], list) : null);
    const options = { title: esc(doc.title), label: 'Dokument', storageKey: 'zottel-document-width', width: 720, onClose: close, prev: go(i - 1), next: go(i + 1), position: list.length > 1 && i >= 0 ? `${i + 1} von ${list.length}` : '',
      body: `<div class="zt-doc"><p class="zt-doc-tools"><a class="bh-btn" href="${esc(doc.url)}" target="_blank" rel="noopener">In Google öffnen</a></p><div class="zt-doc-view"></div></div>` };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(options); else BHSideDrawer.open(options);
    shown = doc.file; address(doc.file);
    viewer = BHDocumentViewer.mount(document.querySelector('.zt-doc-view'), { documents: [{ title: doc.title, fileName: doc.title, url: `${window.APP_BASE}/api/chats/${chat}/documents/${encodeURIComponent(doc.file)}/content` }] });
  }

  /** The document named in the address, once the results are known. */
  function fromAddress(chat, results) {
    const file = wanted(); const doc = file && !shown && results.find((r) => r.file === file);
    if (doc) open(chat, doc, results.filter((r) => r.file));
  }
  return { open, fromAddress };
})();
