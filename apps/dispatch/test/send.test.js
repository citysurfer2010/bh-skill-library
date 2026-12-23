'use strict';
/**
 * Sending, the part that must not go wrong: only a person's click, exactly once (double click, two runs, restart in the middle),
 * credit too small or unknown, the address in the window, "Geprüft" falls away on change. All services are fakes.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, PERSON, setup, teardown, web, app, make, ready, review, item, run, get, sent, reset, age, pdf, SECRET } = require('./fixture');
const send = require('../lib/send');
const { getDb } = require('../lib/db');

before(setup); after(teardown); beforeEach(reset);
const deferred = () => { let done; const promise = new Promise((r) => { done = r; }); return { promise, done }; };
const state = (s, channel) => s.deliveries.filter((d) => d.channel === channel).map((d) => d.state);

test('Ein Klick sendet die E-Mail einmal, mit PDF, ohne eigene Signatur, mit eindeutiger Kennung im Dateinamen', async () => {
  const s = await ready();
  assert.equal(s.status, 'Zu prüfen');
  const r = await run([s]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.emails, r.data.letters], [1, 0]);
  const [[, mail]] = sent('google_gmail_send');
  assert.equal(mail.to, 'erika@beispiel.de');
  assert.equal(mail.body, 'Guten Tag, anbei die Abrechnung.');
  assert.equal(mail.signature, undefined);
  assert.match(mail.attachments[0].filename, /^NKA \(bhv[0-9a-f]{10}\)\.pdf$/);
  const now = await get(s);
  assert.equal(now.status, 'Versendet');
  assert.match(now.deliveries[0].external_id, /^m\d+$/);
  assert.equal((await run([now])).status, 409, 'nichts mehr zu senden');
  assert.equal(sent('google_gmail_send').length, 1);
});

test('Senden geht nur im Browser: App-Schlüssel, Werkzeug-Aufruf und fremde Herkunft werden abgelehnt', async () => {
  const s = await ready();
  const body = { items: [item(s)] };
  const ext = await app('/send', 'POST', body);
  assert.equal(ext.status, 403); assert.match(ext.data.error, /nur im Browser/i);
  for (const [url, method] of [['/preview', 'POST'], [`/shipments/${s.number}/review`, 'POST'], [`/shipments/${s.number}/deliveries/1/confirm`, 'POST'], [`/shipments/${s.number}/deliveries/1/release`, 'POST'], [`/shipments/${s.number}/deliveries/1/cancel`, 'POST'], ['/settings', 'PUT']]) {
    assert.equal((await app(url, method, {})).status, 403, url);
  }
  // the app key on the browser route: refused even with a signed-in user
  assert.equal((await web('/api/send', 'POST', body, { 'x-act-as-secret': SECRET })).status, 403);
  assert.equal((await web('/api/send', 'POST', body, { authorization: 'Bearer x' })).status, 403);
  assert.equal((await web('/api/send', 'POST', body, { origin: 'http://boese.beispiel.de' })).status, 403);
  // an app key alone, without the proxy's user headers
  assert.equal((await fx.t.call('/api/send', { method: 'POST', body, headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' } })).status, 401);
  assert.equal((await fx.t.call('/api/send', { method: 'POST', body, as: 'u@beispiel.de', role: 'user' })).status, 403);
  assert.equal(sent('google_gmail_send').length, 0);
});

test('Ungeprüft oder veraltete Fassung: nichts wird gesendet, auch nicht der Rest des Laufs', async () => {
  const good = await ready(); const open = await make();
  const r = await run([good, open]);
  assert.equal(r.status, 409); assert.match(r.data.error, /Geprüft/);
  assert.equal((await run([{ ...good, version: good.version - 1 }])).data.code, 'version');
  assert.equal(sent('google_gmail_send').length, 0);
});

test('Doppelklick und zweiter Tab: zwei gleichzeitige Läufe senden genau einmal', async () => {
  const s = await ready(); const gate = deferred(); fx.hold = { tool: 'google_gmail_send', promise: gate.promise };
  const both = await Promise.all([web('/api/send', 'POST', { items: [item(s)] }), web('/api/send', 'POST', { items: [item(s)] })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await web('/api/send', 'POST', { items: [item(s)] })).data.code, 'busy', 'while it is under way');
  assert.equal((await get(s)).running, true);
  gate.done(); await send.settled();
  assert.equal((await run([s])).status, 409, 'und danach auch nicht noch einmal');
  assert.equal(sent('google_gmail_send').length, 1);
});

test('Die Datenbank lässt je Sendung, Weg und Empfänger nur eine lebende Zustellung zu', async () => {
  const s = await ready(); await run([s]);
  const [row] = getDb().prepare('SELECT * FROM deliveries WHERE shipment_id = (SELECT id FROM shipments WHERE number = ?)').all(s.number);
  assert.throws(() => getDb().prepare("INSERT INTO deliveries (shipment_id, recipient_id, channel, state, token, actor, created_at, updated_at) VALUES (?, ?, 'email', 'geplant', 'x', 'a', 'x', 'x')").run(row.shipment_id, row.recipient_id), /UNIQUE/);
});

test('Neustart mitten im Senden: „unklar“, nie von selbst wiederholt; erst nachsehen, dann bestätigen', async () => {
  const s = await ready(); const gate = deferred(); fx.hold = { tool: 'google_gmail_send', promise: gate.promise };
  await web('/api/send', 'POST', { items: [item(s)] });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(state(await get(s), 'email'), ['läuft']);
  assert.equal(send.recover(), 1);
  gate.done(); await send.settled();
  let now = await get(s);
  assert.deepEqual(state(now, 'email'), ['unklar'], 'a late answer does not overwrite it');
  assert.equal(now.status, 'Fehler');
  fx.hold = null;
  const again = await run([now]);
  assert.equal(again.status, 409); assert.match(again.data.error, /unklaren Versand/);
  assert.equal(sent('google_gmail_send').length, 1);
  const id = now.deliveries[0].id; const at = `/api/shipments/${s.number}/deliveries/${id}`;
  assert.equal((await web(`${at}/release`, 'POST', {})).status, 409, 'ohne Nachsehen nicht');
  assert.equal((await web(`${at}/confirm`, 'POST', {})).status, 409);
  fx.gmailFound = true;
  now = (await web(`${at}/lookup`, 'POST', {})).data;
  assert.equal(now.deliveries[0].lookup, 'found');
  assert.match(sent('google_gmail_search')[0][1].query, /^in:sent filename:bhv[0-9a-f]{10}$/);
  assert.equal((await web(`${at}/release`, 'POST', {})).status, 409, 'gefunden: nicht erneut senden');
  now = (await web(`${at}/confirm`, 'POST', {})).data;
  assert.equal(now.status, 'Versendet');
  assert.equal(sent('google_gmail_send').length, 1);
});

test('Zeitüberschreitung ist „unklar“; nicht gefunden → „Erneut senden“ sendet erst nach neuem Klick', async () => {
  const s = await ready();
  fx.fail.google_gmail_send = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  await run([s]);
  let now = await get(s);
  assert.deepEqual(state(now, 'email'), ['unklar']);
  const at = `/api/shipments/${s.number}/deliveries/${now.deliveries[0].id}`;
  now = (await web(`${at}/lookup`, 'POST', {})).data;
  assert.equal(now.deliveries[0].lookup, 'missing');
  age(now.deliveries[0].id, 11);
  now = (await web(`${at}/release`, 'POST', {})).data;
  assert.deepEqual(state(now, 'email'), ['fehlgeschlagen']);
  assert.equal(sent('google_gmail_send').length, 1, 'die Freigabe allein sendet nichts');
  fx.fail = {};
  await run([now]);
  assert.equal((await get(s)).status, 'Versendet');
  assert.equal(sent('google_gmail_send').length, 2);
});

test('Sichere Ablehnung ist „fehlgeschlagen“, 5xx ist „unklar“', async () => {
  for (const [text, expected] of [['gmail.send Fehler 400: Invalid To header', 'fehlgeschlagen'], ['gmail.send Fehler 503: Backend Error', 'unklar'], ['Irgendetwas', 'unklar']]) {
    const s = await ready(); fx.fail.google_gmail_send = { toolText: text };
    await run([s]);
    assert.deepEqual(state(await get(s), 'email'), [expected], text);
  }
});

test('Regel 250 €: Post mit Einwurf-Einschreiben vorausgewählt, begründet und abwählbar; ohne E-Mail nur Post', async () => {
  assert.deepEqual([(await make({ amount_cents: 25000 })).post_on], [false], 'genau 250 € noch nicht');
  const high = await make({ amount_cents: 25001 });
  assert.deepEqual([high.email_on, high.post_on, high.registered], [true, true, 'einwurf']);
  assert.match(high.reason, /über 250,00\s€/);
  const off = (await web(`/api/shipments/${high.number}`, 'PATCH', { version: high.version, post_on: false })).data;
  assert.equal(off.post_on, false); assert.equal(off.reason, 'Von Hand festgelegt');
  const stays = (await web(`/api/shipments/${high.number}`, 'PATCH', { version: off.version, amount_cents: 90000 })).data;
  assert.equal(stays.post_on, false, 'von Hand gewählt bleibt');
  assert.equal((await make({ amount_cents: -90000 })).post_on, false, 'Guthaben');
  const paper = await make({ recipients: [{ ...PERSON, email: '' }] });
  assert.deepEqual([paper.email_on, paper.post_on], [false, true]);
  await web('/api/settings', 'PUT', { threshold_cents: 100000 });
  assert.equal((await make({ amount_cents: 50000 })).post_on, false, 'Grenze änderbar');
  await web('/api/settings', 'PUT', { threshold_cents: 25000 });
});

test('Guthaben zu klein: kein Brief, keine Mail; Briefe bleiben geplant; „Nur E-Mails senden“ geht', async () => {
  const a = await ready({ amount_cents: 40000 }); const b = await ready({ amount_cents: 40000 }); fx.balance = 5;
  const r = await run([a, b]);
  assert.equal(r.status, 409);
  assert.deepEqual([r.data.code, r.data.total_cents, r.data.balance_cents, r.data.missing_cents], ['credit', 662, 500, 162]);
  assert.equal(sent('letterxpress_send_letter').length + sent('google_gmail_send').length, 0);
  assert.deepEqual(state(await get(a), 'post'), ['geplant']);
  await run([await get(a), await get(b)], ['email']);
  assert.equal(sent('google_gmail_send').length, 2);
  assert.equal(sent('letterxpress_send_letter').length, 0);
  const now = await get(a);
  assert.equal(now.status, 'Teilweise versendet'); assert.deepEqual(state(now, 'post'), ['geplant']);
  fx.balance = 20;
  await run([now]);
  assert.equal(sent('google_gmail_send').length, 2, 'die Mail nicht noch einmal');
  assert.equal(sent('letterxpress_send_letter').length, 1);
  assert.equal((await get(a)).status, 'Versendet');
});

test('Guthaben oder Preis nicht abrufbar: Briefe gesperrt, nichts geraten', async () => {
  for (const tool of ['letterxpress_balance', 'letterxpress_price']) {
    reset(); const s = await ready({ amount_cents: 40000, title: tool, attachments: [{ name: 'a.pdf', base64: (await pdf(tool === 'letterxpress_price' ? 3 : 2, tool)).toString('base64') }] });
    fx.fail[tool] = new Error('LetterXpress antwortet nicht');
    const r = await run([s]);
    assert.equal(r.data.code, 'credit_unknown', tool);
    assert.equal(sent('letterxpress_send_letter').length + sent('google_gmail_send').length, 0);
  }
});

test('Zwei Läufe verplanen das Guthaben nicht doppelt', async () => {
  const a = await ready({ amount_cents: 40000 }); const b = await ready({ amount_cents: 40000 }); fx.balance = 4;
  const gate = deferred(); fx.hold = { tool: 'letterxpress_send_letter', promise: gate.promise };
  const first = await web('/api/send', 'POST', { items: [item(a)] });
  const second = await web('/api/send', 'POST', { items: [item(b)] });
  assert.equal(first.status, 200); assert.equal(second.data.code, 'busy');
  fx.balance = 0.69; // LetterXpress has taken the first letter
  gate.done(); await send.settled(); fx.hold = null;
  assert.equal((await run([b])).data.code, 'credit');
  assert.equal(sent('letterxpress_send_letter').length, 1);
});

test('Farbe und beidseitig: gelten für Preis, Prüfung und Druck, die Wege bleiben vorausgewählt', async () => {
  const made = await make({ amount_cents: 40000 });
  assert.deepEqual([made.color, made.duplex], [false, false]);
  let s = (await web(`/api/shipments/${made.number}`, 'PATCH', { color: true, duplex: true, version: made.version })).data;
  assert.deepEqual([s.color, s.duplex, s.manual], [true, true, false]);
  assert.match(s.events.at(-1).text, /Geändert: Druck, Papier/);
  s = await review(s); await run([s]);
  for (const tool of ['letterxpress_price', 'letterxpress_check_letter', 'letterxpress_send_letter']) assert.deepEqual([sent(tool).at(-1)[1].color, sent(tool).at(-1)[1].duplex], [true, true], tool);
});

test('Zuordnung: Vorgänge und Wohnungen kommen aus ihren Apps', async () => {
  const r = (await web('/api/assignments')).data;
  assert.deepEqual([r.cases.items[0].value, r.units.items[0]], ['V000001', { value: 'W1', label: 'Musterstraße 3a, WE 1' }]);
});

test('Empfänger: Kontakt aus dem Adressbuch nur bei gleichem Namen und gleicher E-Mail oder PLZ; andere Anschrift wird gemeldet', async () => {
  const s = await ready({ amount_cents: 40000 }); const ask = async (n) => (await web(`/api/shipments/${n}/contacts`)).data;
  const [c] = (await ask(s.number)).items;
  assert.deepEqual([c.number, c.phone, c.moved], ['C000001', '+49 30 123', false], 'another spelling is the same address');
  fx.contactStreet = 'Neuer Weg 9';
  try { assert.equal((await ask(s.number)).items[0].moved, true); } finally { fx.contactStreet = ''; }
  const other = await ready({ recipients: [{ name: 'Erika Mustermann', email: 'andere@beispiel.de', street: 'Weg 1', zip: '99999', city: 'Ort' }] });
  assert.deepEqual((await ask(other.number)).items, [null], 'the same name alone is not enough');
});

test('Einschreiben: überdeckt der Code die Anschrift, ist der Brief gesperrt; als Standardbrief geht er', async () => {
  const s = await ready({ amount_cents: 40000 }); fx.read = 'Frau Erika Mustermann, Musterstr. 3 a, 12345 Musterstadt';
  fx.windowProblem = 'Der Code für das Einschreiben würde Text im Fenster überdecken';
  try {
    const checked = (await web(`/api/shipments/${s.number}/check`, 'POST', {})).data;
    assert.deepEqual([checked.check.ok, checked.check.problem], [false, fx.windowProblem]);
    const r = await run([s]);
    assert.equal(r.status, 409); assert.match(r.data.error, /Code für das Einschreiben/);
    assert.equal(sent('letterxpress_send_letter').length, 0);
    const plain = (await web(`/api/shipments/${s.number}`, 'PATCH', { registered: 'none', version: checked.version })).data;
    assert.equal(plain.check, null, 'the way changed: checked again');
  } finally { fx.windowProblem = ''; }
});

test('Anschrift weicht ab: gesperrt mit Klartext, nichts geht raus', async () => {
  const s = await ready({ amount_cents: 40000 }); const fine = await ready();
  for (const [read, problem] of [['Erika Mustermann\nMusterstraße 3\n12345 Musterstadt', 'Hausnummer'], ['Erika Mustermann\nMusterstr. 3 a\n54321 Musterstadt', 'PLZ'], ['Max Beispiel\nMusterstr. 3a\n12345 Musterstadt', 'Name'], ['', 'keine Anschrift']]) {
    fx.read = read;
    const r = await run([s, fine]);
    assert.equal(r.status, 409, read); assert.ok(r.data.error.includes(problem), r.data.error);
  }
  assert.equal(sent('letterxpress_send_letter').length + sent('google_gmail_send').length, 0);
  fx.read = 'Frau Erika Mustermann, Musterstr. 3 a, 12345 Musterstadt';
  const checked = (await web(`/api/shipments/${s.number}/check`, 'POST', {})).data;
  assert.deepEqual([checked.check.ok, checked.check.problem], [true, '']);
  await run([s]);
  assert.equal(sent('letterxpress_send_letter').length, 1);
  assert.match(sent('letterxpress_send_letter')[0][1].notice, /^BH Versand VS-\d{4} bhv/);
  assert.equal(sent('letterxpress_send_letter')[0][1].registered, 'einwurf');
});

test('„Geprüft“ fällt bei Änderung an Inhalt oder Empfänger weg, beim Weg nur durch Werkzeuge', async () => {
  let s = await ready();
  assert.equal(s.reviewed.by, 'admin@beispiel.de');
  s = (await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, registered: 'einschreiben' })).data;
  assert.ok(s.reviewed, 'Weg im Browser gewählt');
  s = (await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, body: 'Neu' })).data;
  assert.equal(s.reviewed, null);
  s = await review(s);
  s = (await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, recipients: [{ ...PERSON, email: 'neu@beispiel.de' }] })).data;
  assert.equal(s.reviewed, null);
  s = await review(s);
  s = (await app(`/shipments/${s.number}`, 'PATCH', { version: s.version, post_on: true })).data;
  assert.equal(s.reviewed, null, 'a change by a tool');
});

test('Nach dem ersten Versand sind Inhalt, Empfänger und Dokumente unveränderlich; nicht verwerfbar', async () => {
  const s = await ready(); await run([s]); const now = await get(s);
  for (const patch of [{ title: 'x' }, { recipients: [{ ...PERSON, email: 'x@beispiel.de' }] }, { attachments: [{ name: 'b.pdf', base64: (await pdf()).toString('base64') }] }]) {
    assert.equal((await web(`/api/shipments/${s.number}`, 'PATCH', { version: now.version, ...patch })).status, 409);
  }
  assert.equal((await web(`/api/shipments/${s.number}/discard`, 'POST', {})).status, 409);
  const other = await make();
  assert.equal((await web(`/api/shipments/${other.number}/discard`, 'POST', {})).data.status, 'Verworfen');
});

test('Eine veränderte Datei wird nicht gesendet', async () => {
  const s = await ready();
  const fs = require('fs'); const files = require('../lib/files');
  const [a] = require('../lib/shipments').load(s.number).attachments;
  fs.appendFileSync(files.pathOf(a), 'x');
  assert.match((await run([s])).data.error, /verändert/);
  assert.equal(sent('google_gmail_send').length, 0);
});

test('Während des Versands geändert: die noch nicht begonnene Sendung bleibt liegen', async () => {
  const a = await ready(); const b = await ready(); const gate = deferred(); fx.hold = { tool: 'google_gmail_send', promise: gate.promise };
  await web('/api/send', 'POST', { items: [item(a), item(b)] });
  await new Promise((r) => setTimeout(r, 20));
  await web(`/api/shipments/${b.number}`, 'PATCH', { version: b.version, body: 'anders' });
  gate.done(); await send.settled();
  assert.equal(sent('google_gmail_send').length, 1);
  assert.equal((await get(b)).status, 'Zu prüfen');
});

test('Brief: 15 Minuten stornierbar, Sendungsnummer und Zustellung werden nachgeladen', async () => {
  const s = await ready({ amount_cents: 40000, recipients: [{ ...PERSON, email: '' }] });
  await run([s]);
  let now = await get(s); const [d] = now.deliveries;
  assert.equal(d.price_cents, 331);
  fx.job = { id: Number(d.external_id), status: 'done', letters: [{ tracking: 'RR123', trackingStatus: 'Die Sendung wurde zugestellt' }] };
  await web('/api/tracking', 'POST', {});
  now = await get(s);
  assert.deepEqual([now.status, now.deliveries[0].tracking, !!now.deliveries[0].delivered_at], ['Zugestellt', 'RR123', true]);
  assert.match(now.deliveries[0].tracking_url, /^https:\/\/www\.dhl\.de\/.*piececode=RR123$/);
  assert.deepEqual(now.tracking.map((t) => t.number), ['RR123']);
  const late = await ready({ amount_cents: 40000, recipients: [{ ...PERSON, email: '' }] }); await run([late]);
  let l = await get(late);
  getDb().prepare('UPDATE deliveries SET sent_at = ? WHERE id = ?').run(new Date(Date.now() - 16 * 60_000).toISOString(), l.deliveries[0].id);
  assert.equal((await web(`/api/shipments/${late.number}/deliveries/${l.deliveries[0].id}/cancel`, 'POST', {})).status, 409);
  getDb().prepare('UPDATE deliveries SET sent_at = ? WHERE id = ?').run(new Date().toISOString(), l.deliveries[0].id);
  l = (await web(`/api/shipments/${late.number}/deliveries/${l.deliveries[0].id}/cancel`, 'POST', {})).data;
  assert.deepEqual([l.deliveries[0].state, l.reviewed], ['storniert', null]);
});

test('Mehrere Empfänger: je Adresse eine Mail, ein Brief; verschiedene Anschriften sperren die Post', async () => {
  const two = [PERSON, { ...PERSON, name: 'Max Mustermann', email: 'max@beispiel.de' }];
  const s = await ready({ recipients: two, amount_cents: 40000 });
  await run([s]);
  assert.deepEqual(sent('google_gmail_send').map(([, a]) => a.to), ['erika@beispiel.de', 'max@beispiel.de']);
  assert.equal(sent('letterxpress_send_letter').length, 1);
  const apart = await make({ recipients: [PERSON, { ...two[1], street: 'Beispielweg 1' }], amount_cents: 40000 });
  assert.match(apart.blockers.join(), /Verschiedene Anschriften/);
  assert.equal((await web(`/api/shipments/${apart.number}/review`, 'POST', { version: apart.version, reviewed: true })).status, 409);
});
