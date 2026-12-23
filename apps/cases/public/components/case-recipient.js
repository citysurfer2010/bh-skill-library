'use strict';
/** One field for the recipient: typing searches the contacts, the last line takes the text as a plain name.  mount(host, contact|null) → { get() → Promise of { contact } | { name } | null } */
window.CaseRecipient = (() => {
  const esc = (s) => CaseUI.esc(s);

  function mount(host, first) {
    let chosen = first ? { contact: first.ref, label: first.label } : null; let ticket = 0; let timer = null; let hits = [];

    function choose(x) { chosen = x; ticket += 1; draw(); host.querySelector('[data-clear]')?.focus(); }
    function draw() {
      const { ICONS } = BHAppShell;
      if (chosen) {
        host.innerHTML = `<div class="cs-chosen">${ICONS.users}<span><span>${esc(chosen.label || chosen.name)}</span><span class="cs-muted">${chosen.contact ? `Kontakt ${esc(chosen.contact)}` : 'Nur Name, kein Kontakt'}</span></span><button type="button" class="cs-icon" data-clear title="Anderen Empfänger wählen" aria-label="Anderen Empfänger wählen">${ICONS.x}</button></div>`;
        host.querySelector('[data-clear]').addEventListener('click', () => { choose(null); host.querySelector('input').focus(); });
        return;
      }
      host.innerHTML = `<div class="cs-find"><span class="cs-find-icon">${ICONS.search}</span><input id="cs-to" class="bh-input" placeholder="Name eingeben" autocomplete="off"></div><ul class="cs-list" data-to-hits aria-live="polite"></ul>`;
      const input = host.querySelector('input');
      input.addEventListener('input', () => { const old = host.closest('dialog')?.querySelector('.bh-modal-error'); if (old) old.hidden = true; clearTimeout(timer); timer = setTimeout(() => look(input.value.trim()), 250); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); host.querySelector('.cs-hit')?.focus(); } });
    }
    async function look(text) {
      const mine = ++ticket; let found = []; let lost = '';
      const list = host.querySelector('[data-to-hits]');
      if (text.length < 2) { list.innerHTML = ''; return; }
      try { found = (await CasesApi.targets('contact', text)).items.slice(0, 5); } catch { lost = '<li class="cs-notice is-warn"><span>Kontakte sind gerade nicht durchsuchbar.</span></li>'; }
      if (mine !== ticket) return;
      hits = [...found.map((x) => ({ contact: x.ref, label: x.label })), { name: text.slice(0, 160) }];
      list.innerHTML = lost + hits.map((x, i) => `<li><button type="button" class="cs-hit" data-i="${i}">${BHAppShell.ICONS[x.contact ? 'users' : 'plus']}<span><span>${esc(x.contact ? x.label : `„${x.name}“ als Name verwenden`)}</span>${x.contact ? `<span class="cs-muted">${esc(x.contact)}</span>` : ''}</span></button></li>`).join('');
    }
    host.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) choose(hits[b.dataset.i]); });
    draw();
    return { get: async () => {
      const typed = host.querySelector('input')?.value.trim();
      // typed but not picked: a contact of exactly this name is meant, two of them have to be told apart
      if (!chosen && typed) {
        const same = await CasesApi.targets('contact', typed).then((r) => r.items.filter((x) => x.label.toLowerCase() === typed.toLowerCase()), () => []);
        if (same.length > 1) throw new Error('Diesen Namen gibt es mehrfach. Bitte einen Treffer wählen.');
        if (same.length) return { contact: same[0].ref };
      }
      return chosen ? (chosen.contact ? { contact: chosen.contact } : { name: chosen.name }) : typed ? { name: typed.slice(0, 160) } : null;
    } };
  }

  return { mount };
})();
