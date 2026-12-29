'use strict';
/** Confirmation cards and tool labels. A change only runs after the person has said yes. */
window.ZottelCards = (() => {
  const esc = (s) => AppShell.esc(s);
  const AREAS = { dochub: 'DocHub', zottel: 'Google Drive', google: 'Google', icloud: 'iCloud', github: 'GitHub', nas: 'NAS', bvg: 'BVG', beamer: 'Beamer', webuntis: 'Stundenplan', birthdays: 'Geburtstage', netatmo: 'Heizung', familycal: 'Familienkalender', workcal: 'Arbeitskalender', photos: 'Fotos', faces: 'Fotos', finance: 'Finanzen', business: 'Regeln', actions: 'Aktionen', web: 'Internet' };
  const PARTS = { calendar: 'Kalender', gmail: 'Gmail', drive: 'Drive', docs: 'Google Docs', sheets: 'Google Tabellen', slides: 'Google Präsentationen', chat: 'Google Chat', people: 'Kontakte', tasks: 'Google Aufgaben' };
  const words = (tool) => String(tool).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  const area = (tool) => { if (tool === 'zottel_post_letter') return 'Briefversand über LetterXpress'; if (tool === 'zottel_submit_form') return 'Online-Formular'; const [first, second] = words(tool).split('_'); return first === 'google' && PARTS[second] ? PARTS[second] : AREAS[first] || 'Werkzeug'; };
  const known = (tool) => words(tool).split('_')[0] in AREAS;
  const technical = (tool) => words(tool).split('_').slice(String(tool).startsWith('google_') ? 2 : 1).join(' ');
  const VERBS = [[/dochub_send/, 'ein Dokument zur Unterschrift senden'], [/dochub_remind/, 'an eine Unterschrift erinnern'], [/dochub_void/, 'eine Unterschriftsanfrage zurückziehen'], [/submit_form/, 'dieses Formular absenden'], [/post_letter/, 'einen Brief per Post senden'], [/file_attachment/, 'einen Mail-Anhang in Google Drive ablegen'], [/tasks_create$/, 'eine Aufgabe anlegen'], [/tasks_update$/, 'eine Aufgabe ändern'], [/tasks_delete$/, 'eine Aufgabe löschen'], [/photos_pdf/, 'ein PDF in Google Drive speichern'], [/sheets_create_table/, 'eine Tabelle anlegen'], [/docs_create_letter/, 'einen Brief anlegen'], [/familycal_new_update/, 'einen Termin ändern'], [/familycal_new_delete/, 'einen Termin löschen'], [/gmail.*(send|reply)|mail.*send/, 'eine E-Mail senden'], [/draft/, 'einen E-Mail-Entwurf anlegen'], [/calendar.*(create|new|add)|event.*(create|new)|cal_new|familycal_new/, 'einen Termin anlegen'], [/(event|calendar).*(update|modify)/, 'einen Termin ändern'], [/(event|calendar).*(delete|remove)/, 'einen Termin löschen'], [/task.*(create|add)/, 'eine Aufgabe anlegen'], [/(doc|sheet|slide|file|drive).*(create|new)/, 'eine Datei anlegen'], [/(doc|sheet|slide|file|drive).*(update|write|append|modify)/, 'eine Datei ändern'], [/(delete|trash|remove)/, 'etwas löschen'], [/share/, 'etwas teilen'], [/pr_create/, 'einen Änderungsvorschlag anlegen'], [/merge/, 'einen Änderungsvorschlag übernehmen'], [/power/, 'den Beamer schalten'], [/beamer_(show|press|home|open)/, 'etwas auf dem Beamer anzeigen'], [/play|radio|mood/, 'etwas auf dem Beamer abspielen'], [/set_?room|netatmo/, 'die Heizung einstellen'], [/birthdays_set/, 'einen Geburtstag eintragen']];
  const FIELDS = { timeMin: 'Von', timeMax: 'Bis', format: 'Format', query: 'Suche', q: 'Suche', fileId: 'Datei', eventId: 'Termin', to: 'An', cc: 'Kopie', bcc: 'Blindkopie', subject: 'Betreff', body: 'Nachricht', message: 'Nachricht', text: 'Text', title: 'Titel', replyToMessageId: 'Antwort', summary: 'Titel', name: 'Name', date: 'Datum', start: 'Beginn', end: 'Ende', from: 'Von', location: 'Ort', description: 'Beschreibung', room: 'Raum', temp: 'Temperatur', minutes: 'Dauer', repo: 'Projekt', calendarId: 'Kalender', path: 'Ort', attachment: 'Anhang', mail: 'Aus der Mail', folder: 'Ordner' };
  const verb = (tool) => { const name = words(tool); return VERBS.find(([re]) => re.test(name))?.[1] || null; };
  const STATE = { running: ['…', 'Wird ausgeführt'], done: ['✓', 'Erledigt'], failed: ['✕', 'Hat nicht geklappt'], rejected: ['✕', 'Abgelehnt'] };

  const DONE = [[/submit_form$/, 'Abgeschickt'], [/post_letter$/, 'An LetterXpress übergeben'], [/file_attachment$/, 'In Drive abgelegt'], [/tasks_create$/, 'Aufgabe angelegt'], [/photos_pdf$/, 'In Drive gespeichert'], [/_(send|sendDraft)$/, 'Gesendet'], [/draft/i, 'Entwurf gespeichert'], [/sheets_createTable$/, 'Tabelle angelegt'], [/docs_createLetter$/, 'Brief angelegt'], [/delete/i, 'Gelöscht'], [/update/i, 'Geändert'], [/create|new_event/i, 'Angelegt']];
  const done = (tool) => DONE.find(([re]) => re.test(tool))?.[1] || 'Erledigt';
  const UNITS = { temp: ' °C', minutes: ' Minuten' };
  // "Immer erlauben" asks once more: a quick tap must not switch off the cards for good.
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-decision="always"]'); if (!b || b.dataset.sure) return;
    e.preventDefault(); e.stopImmediatePropagation(); b.dataset.sure = '1'; b.textContent = 'Wirklich künftig ohne Rückfrage? Nochmal tippen';
  }, true);
  function value(v) {
    const text = typeof v === 'string' ? v : JSON.stringify(v);
    return esc(text.length > 6000 ? `${text.slice(0, 6000)} …` : text);
  }

  // Texts a person may want to change; technical fields stay as they are.
  const EDIT = ['to', 'cc', 'bcc', 'subject', 'body', 'message', 'text', 'title', 'summary', 'name', 'description', 'location'];
  const canEdit = (card, k) => EDIT.includes(k) && typeof card.args[k] === 'string';
  const editor = (card) => Object.keys(card.args).filter((k) => canEdit(card, k)).map((k) => `<label class="zt-edit"><span>${esc(FIELDS[k] || k)}</span>${['body', 'message', 'text', 'description'].includes(k) ? `<textarea data-edit="${esc(k)}" rows="8" maxlength="20000">${esc(card.args[k])}</textarea>` : `<input data-edit="${esc(k)}" maxlength="1000" value="${esc(card.args[k])}">`}</label>`).join('');

  const DOCHUB = { dochub_send: ['Zur Unterschrift senden', 'Nicht senden'], dochub_remind: ['Erinnerung senden', 'Nicht senden'], dochub_void: ['Anfrage zurückziehen', 'Nicht zurückziehen'] };
  /** The preview of the server as rows. The message is free text: up to the last „Prüfen:“ everything in it stays the message. */
  function dochubPreview(text) {
    const [head, message] = text.split(/\nText: ([\s\S]*)/); const cut = message === undefined ? -1 : message.lastIndexOf('\nPrüfen: ');
    const rowsOf = (part) => part.split('\n').filter(Boolean).map((l) => { const m = /^([^:]{2,30}): (.*)$/.exec(l); return m ? [m[1], m[2]] : ['', l]; });
    const rows = rowsOf(head); if (rows[0]?.[0]) rows[0][0] = 'Dokument';
    if (message !== undefined) rows.push(['Nachricht', cut < 0 ? message : message.slice(0, cut)], ...rowsOf(cut < 0 ? '' : message.slice(cut + 1)));
    const cell = (k, v) => (k === 'Empfänger' ? v.split(', ').map(esc).join('<br>') : k === 'Prüfen' && /^https:\/\/dochub\.com\//.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">Dokument ansehen</a>` : esc(v));
    return `<dl class="zt-args">${rows.map(([k, v]) => `<div class="zt-arg"><dt>${esc(k)}</dt><dd>${cell(k, v)}</dd></div>`).join('')}</dl>`;
  }

  function html(card) {
    const rows = Object.entries(card.args || {}).filter(([k, v]) => v !== '' && v != null && !k.startsWith('_')).map(([k, v]) => `<div class="zt-arg"><dt>${esc(FIELDS[k] || k)}</dt><dd>${k === 'replyToMessageId' ? 'Im bestehenden Mailverlauf, mit Zitat' : value(v) + (UNITS[k] && typeof v === 'number' ? UNITS[k] : '')}</dd></div>`).join('');
    // DocHub: only the preview of the server is shown, nothing to edit and never "always".
    const dochub = /^dochub_(send|remind|void)$/.test(card.tool);
    const open = card.status === 'pending'; const mail = ZottelMail.is(card); const sends = /(_send|_sendDraft)$/.test(card.tool); const editing = open && !mail && !card.event && !dochub && editor(card);
    const [mark, label] = card.status === 'done' ? ['✓', done(card.tool)] : STATE[card.status] || ['', card.status];
    const foot = open
      ? `<div class="zt-card-actions"><button type="button" class="bh-btn bh-btn-primary" data-card="${esc(card.id)}" data-decision="once"${mail && sends ? ' data-sends="1"' : ''}${mail && !card.mail ? ' disabled data-wait' : ''}>${dochub ? DOCHUB[card.tool][0] : mail ? (sends ? 'Senden' : 'Entwurf speichern') : card.event ? (card.event.kind === 'create' ? 'Anlegen' : 'Ändern') : card.tool === 'zottel_post_letter' ? 'Per Post senden' : card.tool === 'zottel_submit_form' ? 'Absenden' : card.tool === 'zottel_file_attachment' ? (card.hint ? 'Trotzdem ablegen' : 'Ablegen') : card.files ? 'Speichern' : 'Ausführen'}</button><button type="button" class="bh-btn" data-card="${esc(card.id)}" data-decision="reject">${dochub ? DOCHUB[card.tool][1] : mail ? (sends ? 'Nicht senden' : 'Verwerfen') : card.tool === 'zottel_post_letter' ? 'Nicht senden' : card.tool === 'zottel_submit_form' ? 'Nicht absenden' : 'Ablehnen'}</button>${editing ? '<button type="button" class="bh-btn" data-edit-card aria-expanded="false">' + (card.tool === 'zottel_file_attachment' ? 'Name ändern' : 'Bearbeiten') + '</button>' : ''}${mail || card.files || dochub ? '' : `<button type="button" class="zt-always" data-card="${esc(card.id)}" data-decision="always" title="Künftig führt Zottel genau diese Art Aktion ohne Rückfrage aus">Immer erlauben</button>`}</div>`
      : `<div class="zt-card-state zt-card-state--${esc(card.status)}" role="status"><span aria-hidden="true">${mark}</span> ${esc(label)}</div>`;
    const warn = card.hint ? `<p class="zt-card-warn">${esc(card.hint)}</p>` : '';
    if (card.event) return ZottelEvent.html(card, { title: open ? `Zottel möchte ${esc(verb(card.tool) || 'einen Termin ändern')}` : card.event.kind === 'create' ? 'Termin' : 'Geänderter Termin', foot, warn });
    if (mail) return ZottelMail.html(card, { title: open ? (card.mail ? `Zottel möchte ${esc(verb(card.tool))}` : 'Zottel möchte deinen Gmail-Entwurf senden') : sends ? 'E-Mail' : 'E-Mail-Entwurf', foot, warn });
    return `<section class="zt-card${open ? ' zt-card--open' : ''}" data-card-id="${esc(card.id)}"${card.tool === 'zottel_file_attachment' ? ' data-rename-only="1"' : ''} aria-label="Bestätigung" tabindex="-1"><div class="zt-card-title">${verb(card.tool) ? `Zottel möchte ${esc(verb(card.tool))}` : 'Zottel möchte eine Aktion ausführen'}</div><div class="zt-card-tool">${esc(area(card.tool))}${verb(card.tool) ? '' : `: ${esc(technical(card.tool))}`}</div>${dochub ? dochubPreview(card.args._preview || '') : ZottelOffice.preview(card) || (rows ? `<dl class="zt-args">${rows}</dl>` : '')}${editing ? `<div class="zt-editor" hidden>${editor(card)}</div>` : ''}${warn}${foot}</section>`;
  }

  /** The changed texts of an open editor, or null. */
  function edits(section) {
    const box = section?.querySelector('.zt-editor');
    return !box || box.hidden ? null : Object.fromEntries([...box.querySelectorAll('[data-edit]')].map((f) => [f.dataset.edit, f.value]));
  }
  function toggle(button) {
    const section = button.closest('.zt-card'); const box = section.querySelector('.zt-editor'); box.hidden = !box.hidden;
    section.querySelectorAll('.zt-args, .zt-always, .zt-card-hint').forEach((el) => { el.hidden = !box.hidden; });
    button.textContent = box.hidden ? (section.dataset.renameOnly ? 'Name ändern' : 'Bearbeiten') : 'Änderungen verwerfen'; button.setAttribute('aria-expanded', String(!box.hidden));
    if (box.hidden) box.querySelectorAll('[data-edit]').forEach((f) => { f.value = f.defaultValue; });
    else box.querySelector('[data-edit="body"], [data-edit]')?.focus();
  }

  /** Sends a typed or dictated answer with what the open cards show right now. Returns yes, no or message. */
  async function answer(log, chatId, text) {
    const sections = [...log.querySelectorAll('.zt-card--open')];
    const cards = Object.fromEntries(sections.map((s) => [s.dataset.cardId, ZottelEvent.values(s) || ZottelMail.values(s)]).filter(([, v]) => v));
    const r = await ZottelChat.api('POST', `/chats/${chatId}/messages`, { text, cards });
    sections.forEach((s) => { s.dataset.sent = '1'; s.querySelectorAll('[data-card]').forEach((x) => { x.disabled = true; }); });
    return r?.answer;
  }

  return { answer, html, area, known, edits, toggle };
})();
