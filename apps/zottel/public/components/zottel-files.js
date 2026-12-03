'use strict';
/** Files waiting in the composer: photos are made smaller first, every file is read right away. */
window.ZottelFiles = (() => {
  const MAX_FILES = 4; const MAX_SIDE = 2200; const MAX_BYTES = 10 * 1024 * 1024;

  async function smaller(file) {
    if (!file.type.startsWith('image/')) return { name: file.name, blob: file };
    try {
      const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const k = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas'); canvas.width = Math.round(image.width * k); canvas.height = Math.round(image.height * k);
      const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((r) => { canvas.toBlob(r, 'image/jpeg', 0.85); });
      return { name: `${file.name.replace(/\.[^.]+$/, '') || 'Foto'}.jpg`, blob };
    } catch { return { name: file.name, blob: file }; }
  }

  function create({ box, esc, warn, upload, onChange }) {
    let list = []; let next = 1; let chain = Promise.resolve();
    function paint() {
      box.hidden = !list.length;
      box.innerHTML = list.map((f) => `<div class="zt-file"><span>${esc(f.name)}</span><span class="zt-file-state" role="status">${f.id ? 'bereit' : 'wird gelesen …'}</span><button type="button" data-unfile="${f.key}" aria-label="${esc(f.name)} entfernen">✕</button></div>`).join('');
      onChange();
    }
    const remove = (key) => { list.find((f) => String(f.key) === String(key))?.control.abort(); list = list.filter((f) => String(f.key) !== String(key)); paint(); };
    async function read(entry, file) {
      if (!list.includes(entry)) return;
      try {
        const { name, blob } = await smaller(file);
        if (blob.size > MAX_BYTES) throw new Error(`„${file.name}“ ist größer als 10 MB`);
        entry.id = (await upload(name, blob, AbortSignal.any([entry.control.signal, AbortSignal.timeout(120_000)]))).id; paint();
      } catch (e) { const gone = !list.includes(entry); remove(entry.key); if (!gone) warn(e.name === 'TimeoutError' ? `„${entry.name}“ hat zu lange gedauert` : e.message); }
    }
    return {
      add(chosen) {
        warn('');
        if (list.length + chosen.length > MAX_FILES) warn(`Höchstens ${MAX_FILES} Dateien auf einmal.`);
        for (const file of chosen.slice(0, Math.max(0, MAX_FILES - list.length))) {
          const entry = { key: next, name: file.name || 'Foto', id: null, control: new AbortController() }; next += 1; list.push(entry);
          chain = chain.then(() => read(entry, file));
        }
        paint();
      },
      remove, ready: () => list.filter((f) => f.id), busy: () => list.some((f) => !f.id),
      clear() { list = []; paint(); },
      restore(entries) { list = [...entries]; paint(); },
    };
  }
  return { create };
})();
