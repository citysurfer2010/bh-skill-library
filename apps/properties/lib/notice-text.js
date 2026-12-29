'use strict';
/** What „Kündigung erfassen“ says about the confirmation and about drafts that are no longer needed. */
const { date } = require('./format');
const { TASKS } = require('./notice-mail');

/** One sentence for all of them, however often the notice was taken back. */
function obsoleteOf(drafts) {
  if (!drafts.length) return [];
  const each = (list) => [...new Set(list.filter(Boolean))].join(', ');
  const names = each(drafts.map((m) => m.subject && `„${m.subject}“`)); const ends = each(drafts.map((m) => m.end && date(m.end)));
  return [`${drafts.length > 1 ? `${drafts.length} alte Gmail-Entwürfe` : 'Alten Gmail-Entwurf'} ${names || 'der früheren Bestätigung'}${ends ? ` (Ende ${ends})` : ''} bitte löschen, falls noch nicht gesendet.`];
}

/** What the step of the confirmation says; fresh: the draft was made by this very call. */
function mailOutcome(s, fresh) {
  if (s.way === 'confirmed') {
    return { state: `Schon bestätigt${s.confirmed_on ? ` am ${date(s.confirmed_on)}` : ''}`, text: 'Kein neuer Entwurf.' };
  }
  if (s.way === 'draft') return { state: fresh ? 'Entwurf liegt bereit, noch nicht gesendet' : 'Entwurf angelegt', text: 'Im Vorgang prüfen und senden' };
  return { state: 'Offen', text: TASKS[s.way] };
}

module.exports = { obsoleteOf, mailOutcome };
