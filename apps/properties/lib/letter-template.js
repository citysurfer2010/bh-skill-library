'use strict';
/**
 * The fixed wording of the statement letter, in one place. Own wording overrides a text; reset brings the standard back.
 * A released letter keeps the texts it was made with.
 */
const { one, run, nowIso } = require('./db');
const { only, yes } = require('./values');
const { fail } = require('./errors');

const PLACEHOLDERS = { period: 'Zeitraum', year: 'Jahr', letter_date: 'Datum des Briefs', due_date: 'Zahlungsziel', result: 'Betrag des Ergebnisses', repairs: 'Reparaturkosten', total: 'Gesamtbetrag',
  co2: 'CO2-Anteil Vermieter', address: 'Anschrift der Wohnung', salutation: 'Anrede', landlord: 'Vermieter', summary: 'Ergebnis in Worten',
  payment: 'Nur E-Mail: Zahlungsdaten bzw. Guthaben (Liste)' };

const DEFAULTS = {
  subject_operating: ['Überschrift Betriebskosten', 'Betriebskostenabrechnung {period}'],
  subject_heating: ['Überschrift Heizkosten', 'Heizkostenabrechnung {period}'],
  subject_repairs: ['Überschrift nur Reparaturen', 'Reparaturkosten {period}'],
  intro: ['Einleitung', `mit diesem Schreiben erhalten Sie gemäß §556 BGB Abs. 3 die Abrechnung der Betriebs- und Heizkosten. Die Abrechnung unterliegt den angefallenen Gesamtkosten dieser Liegenschaft, den einzelnen mietvertraglichen Vereinbarungen, sowie einem (oder mehrere) Umlagemaßstab (-stäbe). Wir weisen Sie darauf hin, dass sich die Gesamtfläche der Liegenschaft durch die Summe aller vertraglichen Mietflächen ergibt. Änderungen ergeben sich durch Neuberechnung nach Aufmaßen.

Die Abrechnung basiert auf der Wohngeldabrechnung, welche uns von der Verwaltung der Wohnungseigentümer zur Verfügung gestellt wurde. Auf dieser können Sie die Summe der umlagefähigen Betriebs- und Heizkosten, sowie Ihren Anteil erkennen. Von der Summe können Sie den Festbetrag der Heizkosten (ebenfalls dargestellt) abziehen, um den Anteil der reinen Betriebskosten zu erkennen. Seitens des Wohnungseigentümers wurde ausschließlich der fällige Grundsteuerbetrag hinzugefügt. Sollte innerhalb des Kalenderjahres ein Mieterwechsel stattgefunden haben, wurden die Kosten unsererseits bereits vorab anteilsmäßig aufgeteilt.

Für Rückfragen stehen wir Ihnen selbstverständlich während unseren Sprechzeiten zur Verfügung, empfehlen Ihnen jedoch den schriftlichen Weg (gerne auch per E-Mail).`],
  intro_repairs: ['Einleitung nur Reparaturen', 'mit diesem Schreiben erhalten Sie die Abrechnung der Reparaturkosten für den Zeitraum {period}. Es handelt sich nicht um Betriebskosten.'],
  result_payment: ['Ergebnis Nachzahlung', 'Aus der Abrechnung ergibt sich eine Nachzahlung in Höhe von {result}.'],
  result_credit: ['Ergebnis Guthaben', 'Aus der Abrechnung ergibt sich ein Guthaben in Höhe von {result}.'],
  result_even: ['Ergebnis ausgeglichen', 'Aus der Abrechnung ergibt sich weder eine Nachzahlung noch ein Guthaben.'],
  repairs_sum: ['Reparaturen, Gesamtbetrag zu zahlen', 'Hinzu kommen Reparaturkosten in Höhe von {repairs} (siehe Seite 2). Der Gesamtbetrag beträgt {total}.'],
  repairs_credit: ['Reparaturen, Guthaben bleibt', 'Davon gehen Reparaturkosten in Höhe von {repairs} ab (siehe Seite 2). Es verbleibt ein Guthaben von {total}.'],
  payment_request: ['Zahlungsaufforderung', 'Bitte überweisen Sie den Nachzahlungsbetrag bis zum {due_date} auf das nachstehende Mietenkonto:'],
  payment_request_repairs: ['Zahlungsaufforderung mit Reparaturkosten', 'Bitte überweisen Sie den Gesamtbetrag bis zum {due_date} auf das nachstehende Mietenkonto:'],
  payment_purpose: ['Verwendungszweck', 'NK-Abr. vom {letter_date}'],
  credit_payout: ['Guthaben: Auszahlung', 'Die Rückzahlung erstatten wir Ihnen auf Ihr uns bekanntes Konto zurück.'],
  credit_offset: ['Guthaben: Verrechnung mit Mietrückstand', 'Wir verrechnen das Guthaben mit Ihrem bestehenden Mietrückstand. Eine Auszahlung erfolgt daher nicht.'],
  closing: ['Grußformel', 'Viele Grüße'],
  co2_note: ['Hinweis CO2-Anteil', 'Der CO2-Kostenanteil des Vermieters von {co2} ist abgezogen.'],
  email_subject: ['E-Mail: Betreff', 'Nebenkostenabrechnung {year}, {address}'],
  email_body: ['E-Mail: Text', `{salutation}

anbei erhalten Sie die Abrechnung für den Zeitraum {period} als PDF.

{summary}

{payment}

Viele Grüße
{landlord}`],
};

const MAX = 6000;
const stored = () => JSON.parse(one('SELECT texts FROM letter_template WHERE id = 1')?.texts || '{}');

/** → { texts, changed: [keys], fields: [{ key, label, value, standard }], placeholders } */
function get() {
  const own = stored();
  const fields = Object.entries(DEFAULTS).map(([key, [label, standard]]) => ({ key, label, standard, value: own[key] ?? standard }));
  return { texts: Object.fromEntries(fields.map((f) => [f.key, f.value])), changed: Object.keys(own).filter((k) => DEFAULTS[k]), fields, placeholders: PLACEHOLDERS };
}

/** A text as it would be stored; refuses unknown keys and placeholders. */
function checked(texts = {}) {
  const out = {};
  for (const [key, raw] of Object.entries(texts)) {
    if (!DEFAULTS[key]) throw fail(`Unbekannter Text: ${key}`);
    const value = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
    if (!value || value.length > MAX) throw fail(`${DEFAULTS[key][0]}: Text fehlt oder ist zu lang`);
    for (const [, name] of value.matchAll(/\{([^{}]*)\}/g)) if (!Object.hasOwn(PLACEHOLDERS, name)) throw fail(`${DEFAULTS[key][0]}: Platzhalter {${name}} gibt es nicht`);
    out[key] = value;
  }
  return out;
}

/** input: { texts: { key: wording } } and/or { reset: true | [keys] } */
function save(input, actor) {
  only(input, ['texts', 'reset']);
  const own = { ...stored(), ...checked(input.texts) };
  const reset = Array.isArray(input.reset) ? input.reset : yes(input.reset) ? Object.keys(DEFAULTS) : [];
  for (const key of reset) delete own[key];
  for (const key of Object.keys(own)) if (own[key] === DEFAULTS[key]?.[1]) delete own[key];
  run('INSERT INTO letter_template (id, texts, updated_by, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET texts = excluded.texts, updated_by = excluded.updated_by, updated_at = excluded.updated_at',
    JSON.stringify(own), actor.email, nowIso());
  return get();
}

const fill = (text, values) => text.replace(/\{([^{}]*)\}/g, (m, name) => values[name] ?? '');

module.exports = { get, save, checked, fill, PLACEHOLDERS };
