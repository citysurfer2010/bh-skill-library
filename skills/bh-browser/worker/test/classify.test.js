'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('../lib/classify');
const { detect } = require('../lib/blockers');

test('buttons that send, order or pay are submit; navigation is navigate', () => {
  for (const text of ['Absenden', 'Jetzt kostenpflichtig bestellen', 'Zahlungspflichtig bestellen', 'Verbindlich buchen', 'Antrag einreichen', 'Übermitteln', 'Place order', 'Bestätigen', 'Kündigen', 'Jetzt kaufen']) assert.equal(classify({ tag: 'button', text }), 'submit', text);
  for (const text of ['Weiter', 'Zurück', 'Next', 'Fortfahren', 'Überspringen']) assert.equal(classify({ tag: 'button', type: 'button', text }), 'navigate', text);
});

test('a plain submit button in a form counts as submit, whatever it says', () => {
  assert.equal(classify({ tag: 'button', type: 'submit', inForm: true, text: 'OK' }), 'submit');
  assert.equal(classify({ tag: 'input', type: 'submit', value: 'Los' }), 'submit');
  assert.equal(classify({ tag: 'button', type: 'button', text: 'Mehr anzeigen' }), 'navigate');
  assert.equal(classify({ tag: 'button', type: 'button', text: 'Weiter', name: 'btn_absenden' }), 'submit', 'the name gives it away');
});

test('login, captcha and code are blockers; a normal form is not', () => {
  assert.equal(detect({ password: true, captcha: false, codeField: false, codeLabels: [], text: '' }).kind, 'login');
  assert.equal(detect({ password: false, captcha: true, codeField: false, codeLabels: [], text: '' }).kind, 'captcha');
  assert.equal(detect({ password: false, captcha: false, codeField: false, codeLabels: [], text: 'Bitte bestätigen: Ich bin kein Roboter' }).kind, 'captcha');
  assert.equal(detect({ password: false, captcha: false, codeField: true, codeLabels: [], text: '' }).kind, 'code');
  assert.equal(detect({ password: false, captcha: false, codeField: false, codeLabels: ['TAN eingeben tan1'], text: '' }).kind, 'code');
  assert.match(detect({ password: true, text: '', codeLabels: [] }).message, /^Hier musst du selbst ran/);
  assert.equal(detect({ password: false, captcha: false, codeField: false, codeLabels: ['Vorname vn', 'Stand status'], text: 'Hallo' }), null);
});
