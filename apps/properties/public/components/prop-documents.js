'use strict';
/** "Dokument erstellen" at a tenancy: choose a template from Google Drive, type only what is not recorded, get the Google Doc. */
window.PropDocuments = (() => {
  const { esc } = PropUI;
  const of = (ref) => `/api/agreements/${encodeURIComponent(ref)}`;

  function field(f) {
    const long = f.value.includes('\n') || /text|grund|anschrift/i.test(f.name);
    const title = f.label || f.name.replace(/_/g, ' ');
    return `<label class="bh-field"><span class="bh-label${f.value ? '' : ' bh-label-required'}">${esc(title)}</span>${long
      ? `<textarea class="bh-input" name="${esc(f.name)}" rows="4">${esc(f.value)}</textarea>` : `<input class="bh-input" name="${esc(f.name)}" value="${esc(f.value)}">`}</label>`;
  }
  /** Open ones first and visible, what we know folded away but changeable. */
  function form(fields) {
    const open = fields.filter((f) => !f.value || f.proposed); const known = fields.filter((f) => f.value && !f.proposed);
    return `${open.length ? open.map(field).join('') : '<p>Alle Angaben sind da.</p>'}${known.length ? `<details class="pr-more"><summary>Aus BH Immobilien übernommen (${known.length})</summary>${known.map(field).join('')}</details>` : ''}`;
  }

  function done(out) {
    const google = `<p><a class="pr-link" href="${esc(out.link)}" target="_blank" rel="noopener">In Google Docs öffnen</a></p>`;
    BHModal.open({ title: 'Dokument erstellt', submitLabel: out.shipment ? 'Ansehen und versenden' : 'In Google öffnen',
      body: `<p>${esc(out.name)}</p><p class="pr-muted">Abgelegt in: ${esc(out.folder)}. Es wurde nichts versendet.</p>${out.shipment ? `<p>Der Brief liegt als Entwurf ${esc(out.shipment)} in BH Versand.</p>${google}` : ''}${[out.hint, out.dispatch_problem].filter(Boolean).map((x) => PropUI.hint(x, 'warning')).join('')}`,
      onSubmit: () => { if (out.shipment) window.location.assign(`/dispatch/s/${encodeURIComponent(out.shipment)}`); else window.open(out.link, '_blank', 'noopener'); } });
  }

  async function open(ref) {
    let list;
    try { list = await PropLetter.call('GET', '/api/document-templates'); } catch (e) { Toast.show(e.message, 'error'); return; }
    if (!list.items.length) { Toast.show('Im Vorlagenordner liegt noch keine Vorlage.', 'error'); return; }
    let shown = null; let ticket = 0;
    BHModal.open({ title: 'Dokument erstellen', submitLabel: 'Erstellen', busyLabel: 'Erstellt …',
      body: `<div class="bh-field"><span class="bh-label">Vorlage</span><div data-template></div></div><div data-fields role="status"></div><p><a class="pr-link" href="${esc(list.folder)}" target="_blank" rel="noopener">Vorlagen in Google Drive ändern</a></p>`,
      onOpen: (d) => {
        const host = d.querySelector('[data-fields]');
        const select = BHSelectCore.create(d.querySelector('[data-template]'), { label: 'Vorlage', placeholder: 'Bitte wählen', options: list.items.map((t) => ({ value: t.id, label: t.name })),
          onChange: async (id) => {
            select.update({ value: id }); shown = null; const mine = ++ticket;
            host.innerHTML = '<p class="pr-muted">Angaben werden geladen …</p>';
            try {
              const r = await PropLetter.call('GET', `${of(ref)}/document-fields?template=${encodeURIComponent(id)}`);
              if (mine === ticket) { shown = r; host.innerHTML = form(r.fields); }
            } catch (e) { if (mine === ticket) host.innerHTML = PropUI.hint(e.message, 'blocking'); }
          } });
      },
      onSubmit: async (f) => {
        if (!shown) throw new Error('Bitte eine Vorlage wählen und kurz warten, bis die Angaben da sind.');
        const values = Object.fromEntries(shown.fields.map((x) => [x.name, f.elements[x.name].value.trim()]));
        const empty = shown.fields.find((x) => !values[x.name]);
        if (empty) throw new Error(`Bitte ausfüllen: ${empty.label || empty.name.replace(/_/g, ' ')}`);
        const out = await PropLetter.call('POST', `${of(ref)}/documents`, { template: shown.template.id, values });
        setTimeout(() => done(out), 0);
      } });
  }

  return { open };
})();
