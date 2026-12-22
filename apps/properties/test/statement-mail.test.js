'use strict';
/** The e-mail of a statement letter: one source for subject and text, the case number at the end, what to pay as a list. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const data = require('../lib/letter-data');
const template = require('../lib/letter-template');
const markup = require('../lib/mail-markup');
const { sendInfo } = require('../lib/letter-info');

const texts = () => template.get().texts;
const facts = (more = {}) => ({
  period: { from: '2025-01-01', to: '2025-12-31' }, usage: { from: '2025-01-01', to: '2025-12-31' }, settled: ['operating'], repairs_only: false, day: '2026-12-01', due_on: '2027-01-31', credit_mode: 'payout', result_cents: 102437, lines: [],
  tenants: [{ contact: 'C000001', name: 'Erika Mustermann', salutation: 'Frau', last_name: 'Mustermann', email: 'erika@beispiel.de' }], target: { extra: [], street: 'Musterstraße 3a', zip: '10115', city: 'Berlin' }, landlord: 'Max Beispiel',
  address: 'Musterstraße 3a', account: { holder: 'Max Beispiel', iban: 'DE02120300000000202051', bic: '' }, delivery: 'email', case_ref: 'V000123', ...more,
});
const mail = (more, own = {}) => data.compose(facts(more), { ...texts(), ...own }).mail;

test('Betreff mit Vorgangsnummer am Ende, nie doppelt; ohne Vorgang ohne Klammer', () => {
  assert.equal(mail().subject, 'Nebenkostenabrechnung 2025, Musterstraße 3a [V000123]');
  assert.equal(mail({}, { email_subject: '[V000123] Abrechnung {year}' }).subject, 'Abrechnung 2025 [V000123]');
  assert.equal(mail({ case_ref: null }).subject, 'Nebenkostenabrechnung 2025, Musterstraße 3a');
});

test('Nachzahlung: Betrag und Zahlungsziel fett, Zahlungsdaten als Liste, Hinweis auf das PDF', () => {
  const { body, format } = mail();
  assert.equal(format, 'markup');
  for (const line of ['Nachzahlung in Höhe von **1.024,37 €**', '- Betrag: **1.024,37 €**', '- Zahlungsziel: **31.01.2027**', '- Kontoinhaber: Max Beispiel', '- IBAN: DE02 1203 0000 0000 2020 51', '- Verwendungszweck: NK-Abr. vom 01.12.2026', 'als PDF']) assert.ok(body.includes(line), `${line}\n${body}`);
  assert.match(markup.toHtml(body), /<ul><li>Betrag: <strong>1\.024,37\s€<\/strong><\/li>/);
});

test('Guthaben: Auszahlung oder Verrechnung, keine Zahlungsdaten; eigene Vorlage ohne {payment} verliert sie nicht', () => {
  const payout = mail({ result_cents: -5000 }).body;
  assert.match(payout, /\*\*Guthaben: 50,00\s€\*\*\n.*Rückzahlung/);
  assert.doesNotMatch(payout, /IBAN/);
  assert.match(mail({ result_cents: -5000, credit_mode: 'offset' }).body, /Wir verrechnen das Guthaben/);
  const own = mail({}, { email_body: '{salutation}\n\n{summary}\n\nGruß' }).body;
  assert.ok(own.indexOf('- IBAN:') > own.indexOf('Nachzahlung in Höhe') && own.indexOf('- IBAN:') < own.indexOf('Gruß'), own);
  assert.match(mail({}, { email_body: 'Hallo' }).body, /- IBAN:/);
});

test('So wird es verschickt: Wege, Empfänger, fehlende Adresse, Text wie er rausgeht', () => {
  const content = data.compose(facts(), texts());
  const info = sendInfo(content);
  assert.deepEqual([info.email, info.post, info.without_email, info.subject], [true, false, [], content.mail.subject]);
  assert.equal(info.html, markup.toHtml(content.mail.body));
  assert.doesNotMatch(info.text, /\*\*/);
  const none = sendInfo(data.compose(facts({ delivery: null, tenants: [{ name: 'Erika Mustermann', email: '', salutation: '', last_name: '' }] }), texts()));
  assert.deepEqual([none.email, none.post, none.registered, none.without_email], [false, true, true, ['Erika Mustermann']]);
  assert.equal(sendInfo({ delivery: 'email', amount_cents: 1, mail: { subject: 's', body: '**alt**', recipients: [] } }).html, null, 'a letter released earlier stays plain text');
});

test('BH Versand rendert mit derselben Datei', () => {
  const other = path.join(__dirname, '..', '..', 'dispatch', 'lib', 'mail-markup.js');
  if (fs.existsSync(other)) assert.equal(fs.readFileSync(other, 'utf8'), fs.readFileSync(path.join(__dirname, '..', 'lib', 'mail-markup.js'), 'utf8'));
});
