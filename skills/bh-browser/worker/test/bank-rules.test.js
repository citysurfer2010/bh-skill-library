'use strict';
/** The word rules of the bank session, without a browser. */
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../lib/bank');

test('addresses: reading stays, anything that looks like acting is locked', () => {
  for (const u of ['/home', '/dauerauftraege', '/konto/umsaetze?limit=50&page=2', '/api/standing-orders/list', '/zahlungsverkehr/uebersicht', '/logout', '/api/instant/list']) assert.equal(rules.lockedAddress(`https://bank.beispiel.de${u}`), false, u);
  for (const u of ['/ueberweisung', '/%C3%BCberweisung', '/transfer', '/dauerauftrag/neu', '/dauerauftragaendern', '/standingOrder/delete', '/x?do=aussetzen', '/tan', '/pushtan/start', '/freigabe', '/settings', '/kontakt', '/profil', '/limits', '/payments']) {
    assert.equal(rules.lockedAddress(`https://bank.beispiel.de${u}`), true, u);
  }
});

test('buttons: only reading labels and unfolding, never fields or forms', () => {
  const d = (text, more = {}) => ({ tag: 'button', type: 'button', text, ...more });
  for (const x of [d('Daueraufträge'), d('Girokonto DE00 9999 9999 0000 0000 00'), d('Mehr anzeigen'), d('Zurück'), d('2'), d('Details', { tag: 'summary', type: '', expandable: true })]) assert.equal(rules.mayPress(x), true, x.text);
  for (const x of [d('Weiter'), d('OK'), d(''), d('Überweisung'), d('Konto', { inForm: true }), d('Abmelden'), d('Konto', { tag: 'input', type: 'submit' }), d('Konto', { role: 'switch' }), d('Details', { ariaLabel: 'Dauerauftrag löschen' }), d('Details', { id: 'btn-delete-order' }),
    d('Details', { tag: 'a', href: 'https://bank.beispiel.de/transfer' }), d('Änderung anzeigen', { expandable: true }), d('Konto Wecker einrichten')]) assert.equal(rules.mayPress(x), false, `${x.text} ${x.ariaLabel || x.id || ''}`);
});

const bank = 'https://bank.beispiel.de';
const button = (text, more = {}) => ({ tag: 'button', type: 'button', text, ...more });

test('buttons: only whole labels of the list, a part of a word is never enough', () => {
  for (const t of ['Daueraufträge', 'Umsätze', 'Finanzstatus', 'Übersicht', 'Details', 'Mehr anzeigen', 'Zurück', 'Schließen', '12', '›', 'DE00 9999 9999 0000 0000 00', 'IBAN: DE00999999990000000000', 'Tagesgeldkonto DE00 9999 9999 0000 0000 00 1.234,56 €']) {
    assert.equal(rules.mayPress(button(t)), true, t);
    assert.equal(rules.mayPress(button(t.normalize('NFD'))), true, `NFD ${t}`);
  }
  for (const t of ['Abmelden', 'Ausloggen', 'Logout', 'Log out', 'Sign out', 'Dauerauftrag entfernen', 'Dauerauftrag stornieren', 'Dauerauftrag beenden', 'Dauerauftrag stoppen', 'Dauerauftrag verlängern', 'Dauerauftrag erteilen', 'Dauerauftrag verschieben', 'Dauerauftrag unterbrechen',
    'Lastschrift zurückgeben', 'Umsatz zurückbuchen', 'Konto schließen', 'Konto auflösen', 'Konto Umbuchung', 'Kontoübertrag', 'Close account', 'Dauerauftrag', 'Konto', 'Konto Service', 'Übersicht Aufträge', 'Details speichern', 'Umsätze exportieren',
    'Dauerauftrag ent\u00ADfernen', 'Dauerauftrag l\u200Bö\u200Bschen', 'Dauerauftrag löschen'.normalize('NFD'), 'DE00 9999 9999 0000 0000 00 auflösen', 'Miete 500,00 €']) {
    assert.equal(rules.mayPress(button(t)), false, JSON.stringify(t));
    assert.equal(rules.mayPress(button(t, { expandable: true })), false, `unfolding ${JSON.stringify(t)}`);
  }
  // A listed label does not help when anything else about the element says that it acts.
  for (const more of [{ ariaLabel: 'Dauerauftrag ent\u00ADfernen' }, { title: 'beenden' }, { id: 'btnTANStart' }, { name: 'close-account' }, { extra: 'Dauerauftrag stoppen' }, { value: 'save' },
    { tag: 'a', href: 'javascript:doDelete()' }, { tag: 'a', href: 'javascript:go(%27%C3%BCberweisung%27)' }, { tag: 'a', href: 'data:text/html,x' }]) assert.equal(rules.mayPress(button('Details', more)), false, JSON.stringify(more));
  assert.equal(rules.mayPress(button('Details', { tag: 'a', href: 'javascript:void(0)' })), true);
});

test('addresses that act are locked', () => {
  for (const u of ['/dauerauftrag/entfernen', '/dauerauftrag/stornieren', '/dauerauftrag/stoppen', '/standing-orders/1/terminate', '/lastschrift/rueckgabe', '/umbuchung', '/konto/schliessen', '/TANStart', '/x?cmd=save', '/x?cmd=insert', '/orders/1/close', '/api/mutation', '/ent%C2%ADfernen']) {
    assert.equal(rules.lockedAddress(`${bank}${u}`), true, u);
  }
});

const req = (path, { body, type = 'application/json', method = 'POST', resource = 'fetch' } = {}) => ({ url: () => `${bank}${path}`, method: () => method, resourceType: () => resource,
  headers: () => (type ? { 'content-type': type } : {}), postDataBuffer: () => (body === undefined ? null : Buffer.from(body)) });
const may = (r, opts) => rules.mayRequest(r, () => true, opts);

test('reading POST: only a body that can be read as JSON or a form, with harmless values', () => {
  for (const r of [req('/api/orders/list'), req('/api/orders/list', { body: '{"page":1,"pageSize":20,"account":"DE00999999990000000000"}' }), req('/api/orders/search', { body: 'page=2&q=miete', type: 'application/x-www-form-urlencoded; charset=UTF-8' })]) assert.equal(may(r), true, r.url());
  for (const [body, type] of [['{"action":"de\\u006cete"}'], ['{"a":{"b":["\\u0064elete"]}}'], ['{"de\\u006cete":1}'], ['{"payload":"{\\"cmd\\":\\"sa\\\\u0076e\\"}"}'], ['{"cmd":"%64elete"}'], ['not json'], ['<x>delete</x>', 'text/xml'], ['a=1', 'text/plain'], ['{"a":1}', ''],
    ['--x\r\ncontent', 'multipart/form-data; boundary=x'], ['a=%C3%BCberweisung', 'application/x-www-form-urlencoded'], ['{"query":"mutation { x }"}'], ['{"operationId":"a81f3c"}'], ['{"queryId":"17"}'], ['{"extensions":{"persistedQuery":{"sha256Hash":"ab"}}}'], ['documentId=77', 'application/x-www-form-urlencoded']]) {
    assert.equal(may(req('/api/orders/list', { body, type: type ?? 'application/json' })), false, body);
  }
});

test('GraphQL and query ids are locked altogether', () => {
  for (const p of ['/graphql', '/graphql/query', '/api/GraphQL/list', '/api/orders/list?queryId=5']) {
    assert.equal(may(req(p, { body: '{}' })), false, p);
    assert.equal(may(req(p, { method: 'GET', type: '' })), false, `GET ${p}`);
  }
});

test('signing out: logoff, session and revoke calls only while the service signs out', () => {
  for (const [p, method] of [['/auth/logoff', 'POST'], ['/api/session/revoke', 'POST'], ['/api/session', 'DELETE'], ['/oauth/revoke', 'POST']]) {
    assert.equal(may(req(p, { method })), false, `${method} ${p}`);
    assert.equal(may(req(p, { method }), { signingOut: true }), true, `${method} ${p} while signing out`);
  }
  for (const p of ['/api/mandates/revoke', '/api/standing-orders/session/delete', '/transfer/session', '/api/accounts/1']) assert.equal(may(req(p), { signingOut: true }), false, p);
});

test('signing out: no call that says so goes out unless the service signs out, and then only one that does nothing else', () => {
  const foreign = [['/dauerauftrag/abmelden', 'POST'], ['/mandate/7/abmelden', 'POST'], ['/newsletter/abmelden', 'POST'], ['/geraete/logout-alle', 'POST'], ['/postfach/abmelden', 'GET'],
    ['/postfach?do=abmelden', 'GET'], ['/api/geraete/log-out', 'POST'], ['/newsletter/session/revoke', 'POST'], ['/api/abmelden/list', 'POST']];
  for (const [p, method] of foreign) {
    for (const signingOut of [false, true]) {
      assert.equal(may(req(p, { method }), { signingOut }), false, `${method} ${p} signingOut=${signingOut}`);
      assert.equal(may(req(p, { method, type: '', resource: 'document' }), { signingOut }), false, `page ${method} ${p} signingOut=${signingOut}`);
    }
  }
  for (const [p, method] of [['/logout', 'GET'], ['/logout', 'POST'], ['/abmelden', 'GET'], ['/api/logout', 'POST'], ['/banking/ausloggen', 'GET'], ['/login/signout', 'POST'], ['/auth/logoff', 'GET']]) {
    assert.equal(may(req(p, { method, type: '' })), false, `${method} ${p}`);
    assert.equal(may(req(p, { method, type: '' }), { signingOut: true }), true, `${method} ${p} while signing out`);
  }
  assert.equal(may(req('/auth/logoff', { method: 'HEAD' })), false);
  for (const href of [`${bank}/logout`, `${bank}/newsletter/abmelden`, 'javascript:doLogout()']) assert.equal(rules.mayPress(button('Details', { tag: 'a', href })), false, href);
});

test('reading POST: no key that names a payment; filters of a list stay', () => {
  const form = 'application/x-www-form-urlencoded';
  for (const [body, type] of [...['betrag', 'amount', 'Empfaenger', 'Empfänger', 'recipient', 'payee', 'verwendungszweck', 'purpose', 'iban', 'zielIban', 'empfaenger_name'].map((k) => [JSON.stringify({ [k]: '1' })]),
    ['{"order":{"items":[{"amount":5}]}}'], ['{"p":"{\\"iban\\":\\"x\\"}"}'], ['{"a":{"betrag":1},"a":2}'], ['betrag=5', form], ['q=1&recipient=x', form]]) {
    assert.equal(may(req('/api/orders/list', { body, type: type ?? 'application/json' })), false, body);
  }
  assert.equal(may(req('/api/orders/list?amount=5', { body: '{}' })), false);
  assert.equal(may(req('/api/turnover/list', { body: '{"from":"2026-01-01","to":"2026-12-31","page":2,"pageSize":50,"sort":"date","account":"DE00999999990000000000"}' })), true);
});

test('refused calls are named without digits, query or long parts of the path', () => {
  const { netGuard } = require('../lib/signed-in');
  const net = netGuard(() => true, 'geheim-geheim', bank, { bank: true });
  net.phase = 'signed';
  assert.equal(net.allow(req('/api/v2/kunden/aBcDeFgHiJkLmNoPqRsTuVwXyZ/transfer?token=x')), false);
  assert.deepEqual(net.refused, ['POST /api/v#/kunden/…/transfer']);
});
