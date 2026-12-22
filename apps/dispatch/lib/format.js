'use strict';
/** German display of amounts and dates (1.234,56 €, TT.MM.JJJJ). */
const euro = (cents) => `${(Number(cents) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00a0€`;
/** A positive amount is owed by the recipient, a negative one is their credit. */
const amountText = (cents) => (cents === null || cents === undefined ? '' : cents < 0 ? `Guthaben ${euro(-cents)}` : cents > 0 ? `Nachzahlung ${euro(cents)}` : euro(0));
const day = (iso) => (iso ? new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }).format(new Date(iso)) : '');
const dayTime = (iso) => (iso ? `${day(iso)}, ${new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date(iso))} Uhr` : '');

/** The calendar day in Berlin as JJJJ-MM-TT. */
const berlinDay = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(iso));

module.exports = { berlinDay, euro, amountText, day, dayTime };
