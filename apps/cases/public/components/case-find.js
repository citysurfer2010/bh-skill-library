'use strict';
/**
 * One field for a choice out of another app: typing searches, a click on a hit chooses it, the × takes it back.
 * mount(host, { id, kind: 'contact'|'document', value: { ref, label }|null, placeholder, free }) free: the text itself is allowed as a plain name.
 * → { get() → Promise of { ref, label } | { name } | null }
 */
window.CaseFind = (() => {
  const esc = (s) => CaseUI.esc(s);
  const KINDS = { contact: ['users', 'Kontakt', 'Kontakte sind'], document: ['page', 'Dokument', 'Dokumente sind'] };

  function mount(host, o) {
    const [symbol, word, plural] = KINDS[o.kind];
    let chosen = o.value || null; let ticket = 0; let timer = null; let hits = [];

    function choose(x) { chosen = x; ticket += 1; draw(); host.querySelector('[data-clear]')?.focus(); }
    function draw() {
      const { ICONS } = BHAppShell;
      if (chosen) {
        host.innerHTML = `<div class="cs-chosen">${ICONS[symbol]}<span><span>${esc(chosen.label || chosen.name || chosen.ref)}</span><span class="cs-muted">${chosen.ref ? `${word} ${esc(chosen.ref)}` : 'Nur Name'}</span></span><button type="button" class="cs-icon" data-clear title="Andere Wahl" aria-label="Andere Wahl treffen">${ICONS.x}</button></div>`;
        host.querySelector('[data-clear]').addEventListener('click', () => { choose(null); host.querySelector('input').focus(); });
        return;
      }
      host.innerHTML = `<div class="cs-find"><span class="cs-find-icon">${ICONS.search}</span><input id="${o.id}" class="bh-input" placeholder="${esc(o.placeholder)}" autocomplete="off"></div><ul class="cs-list" data-hits aria-live="polite"></ul>`;
      const input = host.querySelector('input');
      input.addEventListener('input', () => { const old = host.closest('dialog')?.querySelector('.bh-modal-error'); if (old) old.hidden = true; clearTimeout(timer); timer = setTimeout(() => look(input.value.trim()), 250); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); host.querySelector('.cs-hit')?.focus(); } });
    }
    async function look(text) {
      const mine = ++ticket; let found = []; let lost = '';
      const list = host.querySelector('[data-hits]');
      if (text.length < 2) { list.innerHTML = ''; return; }
      try { found = (await CasesApi.targets(o.kind, text)).items.slice(0, 5); } catch { lost = `<li class="cs-notice is-warn"><span>${plural} gerade nicht durchsuchbar.</span></li>`; }
      if (mine !== ticket) return;
      hits = [...found.map((x) => ({ ref: x.ref, label: x.label, hint: x.hint })), ...(o.free ? [{ name: text.slice(0, 160) }] : [])];
      const none = !hits.length && !lost ? '<li class="cs-muted">Keine Treffer.</li>' : '';
      list.innerHTML = lost + none + hits.map((x, i) => `<li><button type="button" class="cs-hit" data-i="${i}">${BHAppShell.ICONS[x.ref ? symbol : 'plus']}<span><span>${esc(x.ref ? x.label : `„${x.name}“ als Name verwenden`)}</span>${x.ref ? `<span class="cs-muted">${esc(x.hint || x.ref)}</span>` : ''}</span></button></li>`).join('');
    }
    host.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) choose(hits[b.dataset.i]); });
    draw();
    return { get: async () => {
      const typed = host.querySelector('input')?.value.trim();
      if (chosen || !typed) return chosen;
      if (!o.free) throw new Error(`Bitte ein ${word} aus der Liste wählen oder das Feld leeren.`);
      // typed but not picked: a contact of exactly this name is meant, two of them have to be told apart
      const same = await CasesApi.targets(o.kind, typed).then((r) => r.items.filter((x) => x.label.toLowerCase() === typed.toLowerCase()), () => []);
      if (same.length > 1) throw new Error('Diesen Namen gibt es mehrfach. Bitte einen Treffer wählen.');
      return same.length ? { ref: same[0].ref, label: same[0].label } : { name: typed.slice(0, 160) };
    } };
  }

  return { mount };
})();
