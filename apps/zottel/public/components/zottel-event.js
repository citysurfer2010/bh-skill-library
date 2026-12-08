'use strict';
/** An event card is a small form: everything that will be created or changed, editable in place. */
window.ZottelEvent = (() => {
  const esc = (s) => AppShell.esc(s);
  const timers = new Map(); const saving = new Map();
  const is = (card) => !!card.event;
  const pretty = (v, allDay) => (v ? `${v.slice(8, 10)}.${v.slice(5, 7)}.${v.slice(0, 4)}${allDay ? '' : `, ${v.slice(11, 16)} Uhr`}` : '');
  const guestCount = (v) => String(v || '').split(/[,;\s]+/).filter(Boolean).length;

  function info(e, guests) {
    if (e.kind === 'create') return guestCount(guests) ? `Beim Anlegen geht eine Einladung per E-Mail an ${guestCount(guests) === 1 ? 'den Gast' : `alle ${guestCount(guests)} Gäste`}.` : 'Ohne Gäste geht keine E-Mail raus.';
    return e.informs ? 'Gäste werden per E-Mail über die Änderung informiert.' : 'Gäste werden nicht benachrichtigt.';
  }
  const input = (k, label, v, attrs = '') => `<label class="zt-mail-row"><span>${label}</span><input data-event="${k}" value="${esc(v)}" ${attrs}></label>`;
  const show = (label, v) => (v ? `<div class="zt-mail-row"><span>${label}</span><div>${esc(v)}</div></div>` : '');

  function html(card, { title, foot, warn }) {
    const e = card.event; const edit = card.status === 'pending';
    const type = e.allDay ? 'date' : 'datetime-local';
    const rows = edit
      ? `${input('summary', 'Titel', e.summary, 'maxlength="200"')}${input('start', e.allDay ? 'Erster Tag' : 'Beginn', e.start, `type="${type}"`)}${input('end', e.allDay ? 'Letzter Tag' : 'Ende', e.end, `type="${type}"`)}${input('location', 'Ort', e.location, 'maxlength="500"')}${input('guests', 'Gäste', e.guests, `inputmode="email" spellcheck="false" autocomplete="off" placeholder="${e.guestsKnown ? 'E-Mail-Adressen, mit Komma getrennt' : 'unverändert'}"`)}<label class="zt-mail-row zt-event-text"><span>Beschreibung</span><textarea data-event="description" rows="3" maxlength="5000">${esc(e.description)}</textarea></label>`
      : `${show('Titel', e.summary)}${show(e.allDay ? 'Erster Tag' : 'Beginn', pretty(e.start, e.allDay))}${show(e.allDay ? 'Letzter Tag' : 'Ende', e.end !== e.start || !e.allDay ? pretty(e.end, e.allDay) : '')}${show('Ort', e.location)}${show('Gäste', e.guests)}${show('Beschreibung', e.description)}`;
    return `<section class="zt-card zt-event${edit ? ' zt-card--open zt-event--edit' : ''}" data-card-id="${esc(card.id)}" data-kind="${e.kind}" aria-label="Termin" tabindex="-1"><div class="zt-card-title">${title}</div><div class="zt-card-tool">${esc(e.calendar)}</div><div class="zt-mail-fields">${rows}${show('Erinnerung', e.remind)}</div>${edit ? `<p class="zt-card-hint" data-event-info>${esc(info(e, e.guests))}</p>` : card.status === 'done' && e.guests && e.informs ? `<p class="zt-card-hint">${e.kind === 'create' ? 'Die Gäste wurden per E-Mail eingeladen.' : 'Die Gäste wurden per E-Mail informiert.'}</p>` : ''}${warn}${edit ? '<p class="zt-mail-note" role="status"></p>' : ''}${foot}</section>`;
  }

  const fields = (s) => Object.fromEntries([...s.querySelectorAll('[data-event]')].map((f) => [f.dataset.event, f.value]));
  /** What the person sees, or null for any other card. */
  function values(s) {
    if (!s?.matches('.zt-event--edit')) return null;
    clearTimeout(timers.get(s.dataset.cardId));
    return fields(s);
  }
  const note = (s, text) => { s.querySelector('.zt-mail-note').textContent = text || ''; };

  document.addEventListener('input', (ev) => {
    const s = ev.target.closest?.('.zt-event--edit'); if (!s || !ev.target.dataset.event) return;
    const id = s.dataset.cardId;
    if (ev.target.dataset.event === 'guests' && s.dataset.kind === 'create') s.querySelector('[data-event-info]').textContent = info({ kind: 'create' }, ev.target.value);
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      if (!s.isConnected || s.dataset.sent) return;
      const run = (saving.get(id) || Promise.resolve()).then(() => (s.dataset.sent ? null : ZottelChat.api('PATCH', `/cards/${id}`, { args: fields(s) }))).then(() => note(s, 'Änderung vorgemerkt. Sie gilt erst nach deiner Bestätigung.'), (e) => note(s, e.message));
      saving.set(id, run);
    }, 900));
  });

  return { is, html, values, note };
})();
