'use strict';
/** The history in words: who, when, what (old → new). Newest first. */
window.CaseHistory = (() => {
  const esc = (s) => CaseUI.esc(s);
  const NAMES = { status: 'Status', title: 'Titel', description: 'Beschreibung', priority: 'Priorität', waiting_for: 'Wartet auf', next_step: 'Nächster Schritt', topic: 'Thema',
    due_on: 'Frist', remind_on: 'Wiedervorlage', private: 'Privat', subtype: 'Unterart', assignee: 'Wer ist dran', type: 'Art', parent: 'Hauptvorgang' };
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  function value(field, v, c, meta) {
    if (!v) return 'Leer';
    const type = meta.types.find((t) => t.key === c.type);
    if (field === 'status') return v === 'cancelled' ? 'Abgebrochen' : type?.statuses.find((s) => s.key === v)?.label || v;
    if (field === 'priority') return meta.priorities[v] || v;
    if (field === 'type') return meta.types.find((t) => t.key === v)?.label || v;
    if (field === 'private') return v === '1' ? 'Ja' : 'Nein';
    // custom fields are logged under their label
    // the label may belong to the type before a change
    if (meta.types.flatMap((t) => t.fields).find((f) => f.label === field)?.kind === 'money' && /^-?\d+$/.test(v)) return `${CaseUI.amount(Number(v))} €`;
    return CaseUI.date(v) || v;
  }

  function text(e, c, meta) {
    if (e.kind === 'created') return 'Angelegt';
    if (e.kind === 'hidden') return 'Eintrag zu einem privaten Vorgang';
    if (['comment', 'cost', 'payment', 'letter'].includes(e.kind)) return e.text;
    if (e.kind === 'task') return `Aktion ${e.new_value.toLowerCase()}: ${e.text}`;
    if (e.kind === 'child') return `Untervorgang ${e.new_value} angelegt: ${e.text}`;
    if (e.kind === 'check') return `Unterlage ${e.field}: ${e.new_value}`;
    if (e.kind === 'link') return `${meta.link_kinds[e.field] || e.field} verknüpft: ${e.new_value}`;
    if (e.kind === 'unlink') return `${meta.link_kinds[e.field] || e.field} entfernt: ${e.old_value}`;
    if (e.field === 'description') return 'Beschreibung geändert';
    const change = `${NAMES[e.field] || e.field}: ${value(e.field, e.old_value, c, meta)} → ${value(e.field, e.new_value, c, meta)}`;
    return e.text ? `${change} (${e.text})` : change;
  }

  /** Escaped text with **bold** as bold and what is searched marked. */
  function rich(raw, q) {
    const mark = (part) => {
      if (!q) return esc(part);
      const low = part.toLowerCase(); let out = ''; let at = 0;
      for (let hit = low.indexOf(q); hit >= 0; hit = low.indexOf(q, at)) { out += `${esc(part.slice(at, hit))}<mark>${esc(part.slice(hit, hit + q.length))}</mark>`; at = hit + q.length; }
      return out + esc(part.slice(at));
    };
    return raw.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? `<strong>${mark(part)}</strong>` : mark(part))).join('');
  }

  /** Only these are worth measuring (case-fold.js). */
  const mayFold = (t) => t.length > 150 || t.split('\n').length > 4;

  /** view: { q, notes } */
  function html(c, meta, view) {
    const q = view.q.trim().toLowerCase();
    const rows = c.events.map((e, i) => ({ e, i, said: text(e, c, meta), who: `${when(e.at)} · ${e.actor_name}${e.via === 'api' ? ' · über Werkzeug' : e.via === 'mail' ? ' · automatisch aus E-Mail' : e.via === 'document' ? ' · automatisch aus BH DMS' : ''}${e.kind === 'comment' ? ' · Interne Notiz' : ''}` }))
      .filter((r) => (!view.notes || r.e.kind === 'comment') && `${r.who}\n${r.said.replaceAll('**', '')}`.toLowerCase().includes(q)).reverse();
    if (!rows.length) return `<li class="cs-event cs-muted">${q ? 'Keine Treffer.' : 'Noch keine Notizen.'}</li>`;
    return rows.map(({ e, i, said, who }) => {
      // while searching everything is shown: a hit in a folded part has to be seen
      return `<li class="cs-event${e.kind === 'comment' ? ' is-comment' : ''}"><span class="cs-muted">${rich(who, q)}</span><span class="cs-event-text">${rich(said, q)}</span>${mayFold(said) && !q ? `<button type="button" class="cs-linkbtn" data-more="${i}" hidden></button>` : ''}</li>`;
    }).join('');
  }

  /** Two boxes: writing something new, and below it what has happened. */
  const frame = () => `<section class="cs-box">${CaseInfo.head('<label for="cs-note">Neue interne Notiz</label>', 'note', 'Neue interne Notiz')}
      <form class="cs-form cs-note" data-comment><textarea id="cs-note" class="bh-input cs-area" name="text" rows="3" placeholder="Was soll im Vorgang festgehalten werden?" required></textarea><button type="submit" class="bh-btn cs-do">Notiz speichern</button></form></section>
    <section class="cs-box"><div class="cs-title-row">${CaseInfo.head('Verlauf', 'history')}<div class="cs-find-kinds" role="group" aria-label="Verlauf zeigen"><button type="button" data-notes="" aria-pressed="true">Alles</button><button type="button" data-notes="1" aria-pressed="false">Nur Notizen</button></div></div>
      <div class="cs-find"><span class="cs-find-icon">${BHAppShell.ICONS.search}</span><input type="search" class="bh-input" data-history-q placeholder="Verlauf durchsuchen" aria-label="Verlauf durchsuchen" autocomplete="off"></div>
      <ul class="cs-list cs-history" data-r="history" tabindex="0" aria-label="Verlauf"></ul></section>`;

  /** → { paint(case) } */
  function bind(root, ctx, { block, current }) {
    const view = { q: '', notes: false, open: new Set() };
    const list = root.querySelector('[data-r="history"]');
    const isOpen = (b) => () => view.open.has(Number(b.dataset.more));
    const paint = (c) => block('history', html(c, ctx.meta, view), () => list.querySelectorAll('[data-more]').forEach((b) => CaseFold.watch(b.previousElementSibling, b, isOpen(b))));
    const fresh = () => { paint(current()); list.scrollTop = 0; };
    root.querySelector('[data-history-q]').addEventListener('input', (e) => { view.q = e.target.value; fresh(); });
    const kinds = root.querySelectorAll('[data-notes]');
    kinds.forEach((b) => b.addEventListener('click', () => { view.notes = !!b.dataset.notes; kinds.forEach((x) => x.setAttribute('aria-pressed', String(x === b))); fresh(); }));
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-more]'); if (!b) return;
      const i = Number(b.dataset.more); if (!view.open.delete(i)) view.open.add(i);
      CaseFold.fit(b.previousElementSibling, b, isOpen(b));
    });
    return { paint };
  }

  return { frame, bind };
})();
