'use strict';
/**
 * What a template can say about a tenancy: {{Mieter_Name}}, {{Kaltmiete}} … A value that is not recorded is left out,
 * so it is asked for instead of a gap being printed. The names are the ones people write into the templates.
 */
const { all, one } = require('./db');
const apps = require('./apps');
const { dayOf, rentDay, unitsOf, landlordsOf, accountOf } = require('./computed');
const { salutationOf, parseAddress, cityLine } = require('./letter-data');
const { euro, date } = require('./format');
const { today } = require('./dates');
const { resolve } = require('./values');

const LABELS = {
  Datum: 'Heutiges Datum', Mietverhaeltnis: 'Nummer des Mietverhältnisses', Mieter_Name: 'Alle Mieter', Mieter_Anrede: 'Anrede mit Namen und Komma', Mieter_Anschrift: 'Name und Anschrift, je Zeile eine Angabe',
  Mieter_Strasse: 'Straße und Hausnummer des Mieters', Mieter_Ort: 'PLZ und Ort des Mieters', Mieter_Email: 'E-Mail', Mieter_Telefon: 'Telefon',
  Vermieter_Name: 'Alle Eigentümer', Vermieter_Strasse: 'Straße und Hausnummer des Vermieters', Vermieter_Ort: 'PLZ und Ort des Vermieters', Vermieter_Stadt: 'Ort für die Datumszeile', Vermieter_Absender: 'Absenderzeile im Fenster', Vermieter_Email: 'E-Mail', Vermieter_Telefon: 'Telefon',
  Wohnung: 'Anschrift mit Lage und Nummer', Wohnung_Anschrift: 'Straße, PLZ und Ort', Wohnung_Nummer: 'Nummer der Einheit', Wohnung_Lage: 'Lage im Haus', Wohnung_Flaeche: 'Wohnfläche in m²', Wohnung_Zimmer: 'Zahl der Zimmer',
  Beginn: 'Beginn des Mietverhältnisses', Ende: 'Ende des Mietverhältnisses', Kuendigung_Eingang: 'Kündigung eingegangen am', Personen: 'Personen im Haushalt', Schluessel: 'Anzahl der Schlüssel',
  Kaltmiete: 'Kaltmiete im Monat', Betriebskosten: 'Vorauszahlung Betriebskosten im Monat', Heizkosten: 'Vorauszahlung Heizkosten im Monat', Gesamtmiete: 'Summe im Monat', Kaution: 'Kaution (Soll)',
  Mietkonto_Inhaber: 'Inhaber des Mietkontos', Mietkonto_IBAN: 'IBAN des Mietkontos', Mietkonto_BIC: 'BIC des Mietkontos', Mietkonto_Bank: 'Bank des Mietkontos',
  Kautionskonto_Inhaber: 'Inhaber des Kautionskontos', Kautionskonto_IBAN: 'IBAN des Kautionskontos', Kautionskonto_Bank: 'Bank des Kautionskontos',
  Mindestlaufzeit_Ende: 'Früheste Kündigung: 12 Monate nach Beginn', Wohnungszustand: 'Zustand bei Übergabe, z. B. renoviertem, unrenoviertem',
  ...Object.fromEntries([1, 2, 3, 4].flatMap((n) => [[`Staffel_${n}_ab`, n === 1 ? 'Datum, frühestens 1 Jahr nach Beginn' : 'Datum, frühestens 1 Jahr nach der vorigen Stufe'], [`Staffel_${n}_Kaltmiete`, 'Neue Kaltmiete als Betrag in €']])),
  Kappungsgrenze: '15 % oder 20 %, je nach Gemeinde', Begruendung_Vergleichsmiete: 'Mietspiegel mit Feld und Spanne oder drei Vergleichswohnungen', Zustimmung_bis: 'Ende des übernächsten Monats nach Zugang', Erhoehung_ab: 'Beginn des dritten Monats nach Zugang',
  Absender_Name: 'Alle Eigentümer', Absender_Strasse: 'Straße und Hausnummer des Vermieters', Absender_Ort: 'PLZ und Ort des Vermieters', Absender_Stadt: 'Ort für die Datumszeile',
  Empfaenger_Name: 'Alle Mieter', Empfaenger_Strasse: 'Straße und Hausnummer des Mieters', Empfaenger_Ort: 'PLZ und Ort des Mieters', Anrede: 'Anrede mit Namen und Komma',
  Text: 'Der Text des Briefs', Betreff: 'Betreff des Briefs',
};
/** Proposed in the dialog to be looked at; nothing of it is ever filled in unseen. */
const PROPOSALS = { Wohnungszustand: 'renoviertem', Weitere_Vereinbarungen: 'Keine', Anzahl_Bad: '1', Anzahl_Kueche: '1', ...Object.fromEntries(['Gaeste_WC', 'Abstellraum', 'Diele', 'Balkon', 'Loggia', 'Terrasse', 'Wintergarten', 'Keller', 'Stellplatz'].map((r) => [`Anzahl_${r}`, '-'])) };
/** The blank letter speaks of sender and recipient, whoever they are; here they are landlord and tenant. */
const SAME = { Absender_Name: 'Vermieter_Name', Absender_Strasse: 'Vermieter_Strasse', Absender_Ort: 'Vermieter_Ort', Absender_Stadt: 'Vermieter_Stadt', Empfaenger_Name: 'Mieter_Name', Empfaenger_Strasse: 'Mieter_Strasse', Empfaenger_Ort: 'Mieter_Ort', Anrede: 'Mieter_Anrede' };
/** Twelve months from the start, less a day. */
const firstYear = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const VALID = '(valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)';
const TERM = { cold_rent: 'Kaltmiete', service_advance: 'Betriebskosten', heating_advance: 'Heizkosten' };
const place = (c) => (c?.street && c.zip && c.city ? { street: c.street, city: cityLine(c) } : null);

const contact = (ref, user) => (/^C\d{6}$/.test(ref || '') ? apps.get('contacts', `/contacts/${ref}`, user) : null);
const phone = (c) => c?.mobile || c?.phone;

/** → { agreement, values } */
async function valuesOf(ref, user) {
  const a = resolve('agreement', ref); const day = dayOf(a);
  const units = unitsOf(a, day); const unit = units[0];
  const building = unit && one('SELECT * FROM building WHERE id = ?', unit.building);
  const parties = all(`SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL AND ${VALID} ORDER BY CASE role WHEN 'tenant_main' THEN 0 ELSE 1 END, id`, a.id, day, day);
  const owners = unit ? landlordsOf(unit, day) : [];
  const [tenants, landlords] = await Promise.all([parties, owners].map((list) => Promise.all(list.map(async (p) => ({ ...(await contact(p.contact_ref, user)), name: p.contact_label || p.name || p.contact_ref })))));

  const flat = building && { street: `${building.street} ${building.house_no || ''}`.trim(), city: cityLine(building) };
  const forward = parseAddress(a.forwarding_address);
  const elsewhere = (a.end_on && a.end_on < today()) || a.start_on > today();
  // after moving out only an address somebody recorded; before moving in the present one: the flat would be wrong both times
  const home = forward ? { street: [...forward.extra, forward.street].join(', '), city: cityLine(forward) } : elsewhere ? place(tenants[0]) : flat;
  const lessor = landlords.map(place).find(Boolean);
  const names = (list) => list.map((p) => p.name).join(' und ');

  const on = rentDay(a); const terms = all(`SELECT kind, amount_cents FROM term WHERE agreement = ? AND archived_at IS NULL AND ${VALID}`, a.id, on, on);
  const sum = (list) => (list.length ? euro(list.reduce((n, t) => n + (t.kind === 'reduction' ? -t.amount_cents : t.amount_cents), 0)) : '');
  const deposits = all("SELECT target_cents FROM deposit WHERE agreement = ? AND archived_at IS NULL", a.id);
  const rent = unit && accountOf(a, unit, 'rent', on); const deposit = unit && accountOf(a, unit, 'deposit', on);

  const found = {
    Datum: date(today()), Mietverhaeltnis: a.number, Mieter_Name: names(tenants), Mieter_Anrede: tenants.length ? salutationOf(tenants.map((t) => ({ salutation: '', last_name: '', ...t }))) : '',
    Mieter_Anschrift: home && tenants.length ? [...tenants.map((t) => t.name), home.street, home.city].join('\n') : '', Mieter_Strasse: home?.street, Mieter_Ort: home?.city,
    Mieter_Email: tenants.map((t) => t.email).filter(Boolean).join(', '), Mieter_Telefon: tenants.map(phone).filter(Boolean).join(', '),
    Vermieter_Name: names(landlords), Vermieter_Strasse: lessor?.street, Vermieter_Ort: lessor?.city, Vermieter_Stadt: lessor?.city.replace(/^\d+\s+/, ''), Vermieter_Absender: lessor && [names(landlords), lessor.street, lessor.city].join(' · '),
    Vermieter_Email: landlords.map((l) => l.email).find(Boolean), Vermieter_Telefon: landlords.map(phone).find(Boolean),
    Wohnung: flat && [flat.street, flat.city, unit.location, units.map((u) => u.unit_no).join(', ')].filter(Boolean).join(', '), Wohnung_Anschrift: flat && `${flat.street}, ${flat.city}`,
    Wohnung_Nummer: unit?.unit_no, Wohnung_Lage: unit?.location, Wohnung_Flaeche: unit?.area_sqm?.toLocaleString('de-DE', { minimumFractionDigits: 2 }), Wohnung_Zimmer: unit?.rooms?.toLocaleString('de-DE'),
    Beginn: date(a.start_on), Ende: date(a.end_on), Mindestlaufzeit_Ende: a.start_on && date(firstYear(a.start_on)), Kuendigung_Eingang: date(a.terminated_on), Personen: a.household_size, Schluessel: a.keys_count,
    ...Object.fromEntries(Object.entries(TERM).map(([kind, name]) => [name, sum(terms.filter((t) => t.kind === kind))])), Gesamtmiete: sum(terms), Kaution: deposits.length ? euro(deposits.reduce((n, d) => n + d.target_cents, 0)) : '',
    Mietkonto_Inhaber: rent?.holder, Mietkonto_IBAN: rent?.iban, Mietkonto_BIC: rent?.bic, Mietkonto_Bank: rent?.bank_name,
    Kautionskonto_Inhaber: deposit?.holder, Kautionskonto_IBAN: deposit?.iban, Kautionskonto_Bank: deposit?.bank_name,
  };
  for (const [name, of] of Object.entries(SAME)) found[name] = found[of];
  return { agreement: a, tenants, unit, flat, values: Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])) };
}

module.exports = { valuesOf, LABELS, PROPOSALS };
