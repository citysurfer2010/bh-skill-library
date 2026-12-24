'use strict';
/** A matter out of new mails or documents that has no case yet: what it is about, what it comes from, and "Anlegen" with everything filled in. */
window.CaseProposals = (() => {
  const esc = (s) => CaseUI.esc(s);
  const button = (act, label, cls) => `<button type="button" class="bh-btn ${cls}" data-suggest="${act}">${label}</button>`;
  const sources = (p) => (p.sources.length ? `<ul class="cs-suggest-from">${p.sources.map((s) => `<li>${BHAppShell.ICONS[s.kind === 'mail' ? 'mail' : 'page']}<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a></li>`).join('')}</ul>` : '');

  const row = (t, i, when) => { const p = t.suggestion; return `<li class="cs-task cs-act cs-offer" data-i="${i}">${when}<div class="cs-task-text"><strong>${esc(p.title)}</strong>
    ${p.description ? `<span>${esc(p.description)}</span>` : ''}
    <span class="cs-muted">${esc([p.type_label, p.next_step && `Nächster Schritt: ${p.next_step}`].filter(Boolean).join(' · '))}</span>${sources(p)}</div>
    <div class="cs-task-do">${button('yes', 'Anlegen', 'cs-do')}${button('no', 'Nein', '')}<span class="cs-task-more"><button type="button" class="cs-linkbtn cs-quiet" data-suggest="other">Zu vorhandenem Vorgang</button></span></div></li>`; };

  /** → the decision, or null when the person closed the dialog. */
  function choose(p) {
    let ref = '';
    return CaseActions.ask({ title: 'Zu vorhandenem Vorgang', submitLabel: 'Zuordnen', body: `<p><strong>${esc(p.title)}</strong></p><div class="bh-field"><span class="bh-label">Vorgang</span><div data-suggest-case></div></div>
      <p class="cs-muted">E-Mails und Dokumente werden dort verknüpft, die Zusammenfassung wird eine interne Notiz.</p>`,
    onOpen: (d) => CasePicker.mount(d.querySelector('[data-suggest-case]'), { kind: 'case', label: 'Vorgang', placeholder: 'Vorgang wählen', onPick: (x) => { ref = x?.ref || ''; } }),
    onSubmit: () => { if (!ref) throw new Error('Bitte einen Vorgang wählen'); return CasesApi.decideProposal(p.id, { accept: true, case: ref }); } });
  }

  function wire(el, items, { go, done }) {
    el.querySelectorAll('[data-suggest]').forEach((b) => b.addEventListener('click', async () => {
      const p = items[b.closest('[data-i]').dataset.i].suggestion; const what = b.dataset.suggest;
      b.disabled = true;
      try {
        const out = what === 'other' ? await choose(p) : await CasesApi.decideProposal(p.id, { accept: what === 'yes' });
        if (out) {
          const undo = { label: 'Rückgängig', onClick: async () => { try { await CasesApi.decideProposal(p.id, { reopen: true }); await done(); } catch (e) { Toast.show(e.message, 'error'); } } };
          Toast.show(!out.accepted ? 'Kein Vorgang angelegt' : what === 'yes' ? `${out.number} angelegt` : `Zu ${out.number} zugeordnet`, 'success', out.accepted ? null : undo);
          if (out.accepted) go(`/cases/c/${out.number}?from=actions`); else await done();
          return;
        }
      } catch (e) { Toast.show(e.message, 'error'); }
      b.disabled = false;
    }));
  }

  return { row, wire };
})();
