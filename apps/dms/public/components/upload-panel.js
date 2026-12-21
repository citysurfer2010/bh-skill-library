'use strict';
/**
 * DmsUpload (22.12.2026): upload in the list. Files from the button, the camera (phone), or dropped on the page; one POST per file (DmsApi.upload), two at a time.
 * A panel shows each file: Wartet, Wird hochgeladen, Wird verarbeitet (the server reads and files it in the background; polled), Fertig / Zu prüfen with link, Dublette, Fehler.
 *   DmsUpload.mount(root, { onChange })  root = the list page element: drop zone + the hidden inputs + the bar for the phone; onChange() when a row appeared or changed.
 *   DmsUpload.pick(camera)               opens the file dialog (camera = true: the camera of the phone)
 */
window.DmsUpload = (() => {
  const esc = AppShell.esc;
  const BASE = '/dms';
  const MAX = 30 * 1024 * 1024; const PARALLEL = 2; const POLL_MS = 2500; const POLL_MAX = 240;
  const TYPE = /\.(pdf|jpe?g|png|heic|heif|webp|tiff?)$/i;
  const items = []; let running = 0; let panel = null; let inputs = null; let change = () => {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function draw() {
    if (!panel) {
      panel = document.createElement('aside'); panel.className = 'dm-up'; panel.setAttribute('aria-live', 'polite'); panel.setAttribute('aria-label', 'Hochladen');
      panel.addEventListener('click', (e) => { if (e.target.closest('[data-up-close]')) { items.splice(0, items.length, ...items.filter((i) => ['queued', 'sending', 'working'].includes(i.state))); draw(); } });
      document.body.appendChild(panel);
    }
    const open = items.filter((i) => ['queued', 'sending', 'working'].includes(i.state)).length;
    panel.hidden = !items.length;
    panel.innerHTML = `<header class="dm-up-head"><strong>${open ? `${open} von ${items.length} in Arbeit` : `${items.length} ${items.length === 1 ? 'Datei' : 'Dateien'} hochgeladen`}</strong>
      <button type="button" class="bh-btn bh-btn-sm" data-up-close>${open ? 'Ausblenden' : 'Schließen'}</button></header>
      <ul class="dm-up-list">${items.map((i) => `<li class="dm-up-item is-${i.state}"><span class="dm-up-name">${esc(i.file.name || 'Foto')}</span><span class="dm-up-state">${i.text}</span></li>`).join('')}</ul>`;
  }
  const link = (n) => `<a href="${BASE}/d/${esc(n)}">${esc(n)}</a>`;
  const set = (i, state, text) => { i.state = state; i.text = text; draw(); };

  /** polls the document until the server has read and filed it */
  async function follow(i, number) {
    for (let k = 0; k < POLL_MAX; k += 1) {
      await sleep(POLL_MS);
      const d = await DmsApi.get(number).catch(() => null);
      if (!d || d.in_progress) continue;
      change();
      return set(i, d.status === 'filed' ? 'done' : 'review', d.status === 'filed' ? `Fertig ${link(number)}` : `Zu prüfen ${link(number)}: ${esc(d.problem || '')}`);
    }
    return set(i, 'review', `Dauert länger ${link(number)}, es läuft weiter`);
  }

  async function send(i) {
    set(i, 'sending', 'Wird hochgeladen …');
    try {
      const out = await DmsApi.upload(i.file); change();
      if (out.duplicate) return set(i, 'duplicate', `Schon vorhanden ${link(out.number)}`);
      set(i, 'working', `Wird verarbeitet ${link(out.number)}`);
      follow(i, out.number).catch((e) => set(i, 'error', `Fehler: ${esc(e.message)}`));
    } catch (e) { set(i, 'error', `Fehler: ${esc(e.message)}`); }
    return undefined;
  }

  function pump() {
    while (running < PARALLEL) {
      const next = items.find((i) => i.state === 'queued'); if (!next) return;
      running += 1; send(next).finally(() => { running -= 1; pump(); });
    }
  }

  function add(files) {
    for (const file of files) {
      const i = { file, state: 'queued', text: 'Wartet' };
      if (file.size > MAX) { i.state = 'error'; i.text = 'Fehler: größer als 30 MB'; } else if (!TYPE.test(file.name || '') && !/^(image\/|application\/pdf)/.test(file.type || '')) { i.state = 'error'; i.text = 'Fehler: nur PDF und Bilder (JPG, PNG, HEIC, WebP, TIFF)'; }
      items.push(i);
    }
    draw(); pump();
  }

  function pick(camera) { if (inputs) inputs.querySelector(camera ? '[data-up-camera]' : '[data-up-files]').click(); }

  // Drag and drop listens on the document (the drop hint must show wherever on the page files are dragged); it only acts while the list page `active` is on screen
  let active = null; let zone = null; let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const on = () => active && active.isConnected;
  const hide = () => { depth = 0; if (zone) zone.hidden = true; };
  function listen() {
    if (zone) return;
    zone = document.createElement('div'); zone.className = 'dm-drop'; zone.hidden = true;
    zone.innerHTML = '<div class="dm-drop-box">Dateien hier loslassen, sie werden ins DMS hochgeladen</div>'; document.body.appendChild(zone);
    document.addEventListener('dragenter', (e) => { if (on() && hasFiles(e)) { e.preventDefault(); depth += 1; zone.hidden = false; } });
    document.addEventListener('dragover', (e) => { if (on() && hasFiles(e)) e.preventDefault(); });
    document.addEventListener('dragleave', (e) => { if (on() && hasFiles(e)) { depth -= 1; if (depth <= 0) hide(); } });
    document.addEventListener('drop', (e) => { if (!on() || !hasFiles(e)) return; e.preventDefault(); hide(); add([...e.dataTransfer.files]); });
  }

  function mount(root, o = {}) {
    change = o.onChange || (() => {});
    root.insertAdjacentHTML('beforeend', `<div class="dm-up-inputs" hidden>
        <input type="file" data-up-files accept="image/*,application/pdf" multiple aria-label="Dateien auswählen">
        <input type="file" data-up-camera accept="image/*,application/pdf" capture="environment" aria-label="Foto aufnehmen"></div>
      <div class="dm-up-bar"><button type="button" class="bh-btn bh-btn-primary" data-up-open-camera>Foto aufnehmen</button><button type="button" class="bh-btn" data-up-open-files>Datei wählen</button></div>`);
    inputs = root.querySelector('.dm-up-inputs'); active = root; hide(); listen();
    for (const inp of inputs.querySelectorAll('input')) inp.addEventListener('change', () => { add([...inp.files]); inp.value = ''; });
    root.querySelector('[data-up-open-camera]').addEventListener('click', () => pick(true));
    root.querySelector('[data-up-open-files]').addEventListener('click', () => pick(false));
  }

  return { mount, pick };
})();
