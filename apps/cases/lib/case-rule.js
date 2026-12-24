'use strict';
/**
 * When a matter becomes a case and what a good case contains. The only place of this rule: the check of new mails and documents
 * (lib/triage.js) asks with it, and tools read it as `guide` in the answer of cases_types.
 */
const WHEN = `Ein Vorgang wird angelegt bei:
- Schaden, Unfall, Versicherungsfall, Rechtsstreit
- Kündigung, Mieterwechsel, Mangel in einer Wohnung, Widerspruch eines Mieters, Zahlungsrückstand
- Forderung, Bescheid oder Frist, wenn mehrere Schritte oder ein Schriftwechsel nötig sind
Kein Vorgang bei:
- Rechnung, die nur zu bezahlen ist (Zahlung in BH Finanzen)
- einmaliger Kleinigkeit ohne Schriftwechsel (Aufgabe), Termin (Kalender)
- Werbung, Newsletter, Bestellung, Versandmeldung, Kontoauszug, Vertrag oder Nachweis nur zur Ablage, reiner Information
Gibt es zu derselben Sache schon einen Vorgang, gehört alles dorthin. Nie einen zweiten anlegen.`;
const CONTENT = `Ein guter Vorgang hat:
- einen Titel aus Sache, Objekt oder Person und bei Ereignissen dem Datum, z. B. „Wasserschaden 12.03.2026 – Musterstraße 3a“
- die passende Art, nicht „Sonstiges“, wenn eine andere passt
- eine kurze Beschreibung: worum es geht, wer beteiligt ist, Beträge, Aktenzeichen, was offen ist
- alle Dokumente und E-Mails dazu als Verknüpfung
- die nächste Aktion mit Frist, wenn eine genannt ist`;

module.exports = { WHEN, CONTENT, GUIDE: `${WHEN}\n\n${CONTENT}` };
