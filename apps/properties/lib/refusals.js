'use strict';
/** Runs a change in one transaction and says in words why the database refused it. */
const { tx } = require('./db');
const { fail } = require('./errors');

/** Database refusals → messages; anything else stays an error. */
function guarded(fn) {
  try { return tx(fn); } catch (e) {
    const m = String(e.message);
    // the tenant accounts first: their names would else match the rules of statements and deposits
    if (/LEDGER_SHARE/.test(m)) throw fail('Mehr als der Betrag der Zahlung lässt sich nicht zuordnen', 409);
    if (/LEDGER_/.test(m)) throw fail('Im Mieterkonto wird nichts geändert oder doppelt gebucht; bitte neu laden', 409);
    if (/OCCUPIED/.test(m)) throw fail('Für diese Einheit läuft in diesem Zeitraum schon ein Mietverhältnis', 409);
    const overlap = /OVERLAP:(.+)/.exec(m);
    if (overlap) throw fail(`${overlap[1]}: Der Zeitraum überschneidet sich mit einem vorhandenen Eintrag`, 409);
    if (/FROZEN/.test(m)) throw fail('Die Abrechnung ist freigegeben und bleibt unverändert', 409);
    if (/TERM_EARLY/.test(m)) throw fail('Mietpositionen dürfen nicht vor Vertragsbeginn liegen');
    if (/TERM_UNIT/.test(m)) throw fail('Die Einheit der Position gehört nicht zum Mietverhältnis');
    if (/OWNER_SHARE/.test(m)) throw fail('Die Eigentümeranteile ergeben zusammen mehr als 100 %');
    if (/TIMELINE/.test(m)) throw fail('Der Bestand darf auch in der zeitlichen Reihenfolge nicht negativ werden, etwa keine Rückzahlung vor der Einzahlung (Buchungsdatum prüfen)', 409);
    if (/FUTURE/.test(m)) throw fail('Gebucht am: nicht in der Zukunft');
    if (/READING_FUTURE/.test(m)) throw fail('Abgelesen am: nicht in der Zukunft');
    if (/READING_REMOVED/.test(m)) throw fail('Abgelesen am: nicht nach dem Ausbau des Zählers');
    if (/READING_MEASURE/.test(m)) throw fail('Maßeinheit: wie am Zähler');
    if (/READING_TENANCY/.test(m)) throw fail('Das Mietverhältnis gehört nicht zur Einheit des Zählers');
    if (/READING_CORRECTION/.test(m)) throw fail('Eine Korrektur braucht einen Stand desselben Zählers und einen Grund');
    if (/METER_READINGS/.test(m)) throw fail('Das passt nicht zu einer vorhandenen Ablesung (Art, Maßeinheit, Ort oder Ausbaudatum)', 409);
    if (/METER_PREDECESSOR/.test(m)) throw fail('Vorgänger: nur ein anderer Zähler derselben Art am selben Ort');
    if (/ARCHIVED/.test(m)) throw fail('Auf Archiviertes wird nicht gebucht', 409);
    if (/BALANCE/.test(m)) throw fail('Die Kaution hat noch einen Bestand: erst zurückzahlen, verrechnen oder stornieren', 409);
    if (/IMMUTABLE/.test(m)) throw fail('Dieser Eintrag lässt sich nicht ersetzen', 409);
    if (/NEGATIVE/.test(m)) throw fail('Der Bestand der Kaution darf nicht negativ werden, auch nicht je Konto', 409);
    if (/MOVEMENT_KIND/.test(m)) throw fail('Die Bewegung passt nicht zur Art der Kaution');
    if (/OFFSET/.test(m)) throw fail('Verrechnung nur auf einen festgestellten Einbehalt dieser Kaution und höchstens in dessen Höhe', 409);
    if (/REVERSAL/.test(m)) throw fail('Die Gegenbuchung passt nicht zur Bewegung');
    if (/CLAIM_USED/.test(m)) throw fail('Der Einbehalt ist schon verrechnet: Betrag und Status passen nicht mehr dazu (erst die Verrechnung stornieren)', 409);
    if (/DEPOSIT_FIXED/.test(m)) throw fail('Art und Mietverhältnis bleiben, sobald es Bewegungen gibt', 409);
    if (/NO_DEPOSIT/.test(m)) throw fail('Am Mietverhältnis steht „keine Kaution vereinbart“; beides zugleich geht nicht', 409);
    if (/IBAN_USED/.test(m)) throw fail('IBAN: Das Konto ist in Benutzung oder bestätigt. Bitte beenden (Gültig bis) und ein neues anlegen', 409);
    if (/BELONGS/.test(m)) throw fail('Zugehörigkeit passt nicht: nur zu einer anderen Einheit im selben Gebäude, ohne Kette');
    if (/TAX_TWICE/.test(m)) throw fail('Die Grundsteuer wird nur als Bescheid erfasst, nicht als Kostenposten');
    if (/UNIQUE constraint/.test(m)) throw fail('Diesen Eintrag gibt es schon', 409);
    if (/CHECK constraint/.test(m)) throw fail('Die Angaben passen nicht zusammen (Zeitraum, Betrag oder Zuordnung prüfen)');
    throw e;
  }
}

module.exports = guarded;
