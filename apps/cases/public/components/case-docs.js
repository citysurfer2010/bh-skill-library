'use strict';
/** Required documents of a case: tick, link the proof (DMS, Drive, address) and take over the suggested status. */
window.CaseDocs = (() => {
  const esc = (s) => CaseUI.esc(s);

  function html(c) {
    if (!c.documents.length) return '';
    const rows = c.documents.map((d, i) => `<li class="cs-row"><label class="cs-tick"><input type="checkbox" data-doc="${i}" ${d.done ? 'checked' : ''} aria-label="${esc(`${d.item} liegt vor`)}"></label>
      <span class="cs-row-text"><span>${esc(d.item)}</span>${d.ref ? `<a href="${esc(d.url)}" ${d.kind === 'document' ? '' : 'target="_blank" rel="noopener noreferrer"'}>${esc(d.label || d.ref)}</a>` : ''}</span>
      <button type="button" class="bh-btn" data-proof="${i}">${d.ref ? 'Ändern' : 'Beleg'}</button></li>`).join('');
    const hint = c.suggestion ? `<div class="cs-suggest"><span>Alle ${esc(c.documents_label)} ${c.documents_label === 'Schritte' ? 'sind erledigt' : 'sind da'}.</span><button type="button" class="bh-btn bh-btn-primary" data-suggest>Status „${esc(c.suggestion.label)}“ setzen</button></div>` : '';
    return `<section class="cs-box">${CaseInfo.head(`${esc(c.documents_label)} <span class="cs-muted">${c.documents.filter((d) => d.done).length} von ${c.documents.length}</span>`, 'docs', c.documents_label)}<ul class="cs-list">${rows}</ul>${hint}</section>`;
  }

  function choose(c, doc, run) {
    let kind = 'document'; let chosen = null;
    const linked = doc.kind === 'document' && doc.ref ? { ref: doc.ref, label: doc.label } : null;
    BHModal.open({ title: doc.item, submitLabel: 'Verknüpfen', body: '<div class="bh-field"><span class="bh-label">Beleg aus</span><div data-proof-kind></div></div><div class="bh-field" data-proof-target></div>',
      onOpen: (d) => {
        const target = d.querySelector('[data-proof-target]');
        const draw = () => {
          chosen = linked;
          target.innerHTML = '';
          if (kind === 'document') {
            CasePicker.mount(target.appendChild(document.createElement('div')), { kind: 'document', label: 'Dokument', placeholder: 'Dokument wählen', value: linked?.ref, currentLabel: linked?.label,
              onPick: (item) => { chosen = item; } });
          } else target.innerHTML = '<input class="bh-input" name="url" type="url" placeholder="https://…" aria-label="Adresse" required><input class="bh-input" name="label" placeholder="Bezeichnung" aria-label="Bezeichnung" maxlength="200">';
        };
        const s = BHSelectCore.create(d.querySelector('[data-proof-kind]'), { value: kind, label: 'Beleg aus', options: [{ value: 'document', label: 'DMS' }, { value: 'drive_file', label: 'Drive' }, { value: 'url', label: 'Link' }],
          onChange: (v) => { kind = v; s.update({ value: v }); draw(); } });
        draw();
      },
      onSubmit: (form) => {
        if (kind === 'document' && !chosen) throw new Error('Bitte ein Dokument wählen');
        const proof = kind === 'document' ? { ref: chosen.ref, label: chosen.label } : { url: form.elements.url.value, label: form.elements.label.value };
        run(() => CasesApi.document(c.number, { item: doc.item, kind, ...proof }));
      } });
  }

  function paint(c, { block, run, save }) {
    block('docs', html(c), (el) => {
      el.querySelectorAll('[data-doc]').forEach((box) => box.addEventListener('change', async () => {
        const { item } = c.documents[box.dataset.doc]; const done = box.checked; const set = (on) => () => CasesApi.document(c.number, { item, done: on });
        if (await run(set(done), '')) Toast.show(done ? 'Abgehakt' : 'Haken entfernt', 'success', { label: 'Rückgängig', onClick: () => run(set(!done)) });
      }));
      el.querySelectorAll('[data-proof]').forEach((b) => b.addEventListener('click', () => choose(c, c.documents[b.dataset.proof], run)));
      el.querySelector('[data-suggest]')?.addEventListener('click', async () => {
        const before = c.status;
        if (await run(() => CaseActions.update(c, { status: c.suggestion.status }), '')) Toast.show('Status geändert', 'success', { label: 'Rückgängig', onClick: () => save({ status: before }) });
      });
    });
  }

  return { paint };
})();
