'use strict';
/** Findings of the review of 26.12.1, each as a test: held letters, sending again, failed tries, time limit, lock, case note, ways, subject, text, balance, dates. Fakes only. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, setup, teardown, web, make, ready, review, item, run, get, sent, reset, age, forgetRecent, PERSON } = require('./fixture');
const send = require('../lib/send');
const runs = require('../lib/runs');
const rules = require('../lib/rules');
const { berlinDay } = require('../lib/format');

before(setup); after(teardown); beforeEach(() => { reset(); fx.dms = []; forgetRecent(); });
const letterOnly = { email_on: false, post_on: true };
const post = (s) => s.deliveries.filter((d) => d.channel === 'post').at(-1);
const listed = async (view, s) => (await web(`/api/shipments?view=${view}`)).data.items.some((x) => x.number === s.number);
const hold = () => { let release; const promise = new Promise((r) => { release = r; }); return { promise, release }; };

test('B2: ein angehaltener oder unbekannter Stand beim Senden ist kein Erfolg und steht unter Offen/Fehler', async () => {
  for (const [status, text] of [['hold', /Angehalten beim Anbieter/], ['wasneues', /Unbekannter Stand beim Anbieter.*wasneues/]]) {
    fx.sendStatus = status;
    const s = await ready(letterOnly); await run([s]);
    const now = await get(s);
    assert.equal(post(now).state, 'angehalten', status);
    assert.match(post(now).error, text);
    assert.equal(now.status, 'Fehler');
    assert.ok(await listed('open', s) && !(await listed('sent', s)));
    assert.equal(fx.dms.length, 0, 'nothing is archived as sent');
    assert.equal((await web('/api/send', 'POST', { items: [item(await review(now))] })).status, 409, 'and never sent a second time');
  }
});

test('B2: beim Nachladen wird „hold“ angehalten, „queue“ geht wieder weiter, angehalten ist stornierbar', async () => {
  const s = await ready(letterOnly); await run([s]);
  fx.job = { status: 'hold', letters: [{}] };
  await web('/api/tracking', 'POST', {});
  assert.deepEqual([post(await get(s)).state, (await get(s)).status], ['angehalten', 'Fehler']);
  fx.job = { status: 'queue', letters: [{}] };
  await web('/api/tracking', 'POST', {});
  assert.equal(post(await get(s)).state, 'gesendet');
  fx.job = { status: 'hold', letters: [{}] };
  await web('/api/tracking', 'POST', {});
  const d = post(await get(s)); age(d.id, 60);
  assert.equal((await web(`/api/shipments/${s.number}/deliveries/${d.id}/cancel`, 'POST', {})).status, 200);
});

test('B3: erneut senden erst nach 10 Minuten, mit frischer Suche, E-Mail auch nach Empfänger und Betreff', async () => {
  fx.fail.google_gmail_send = new Error('socket hang up');
  const s = await ready(); await run([s]); fx.fail = {};
  const [d] = (await get(s)).deliveries; const url = `/api/shipments/${s.number}/deliveries/${d.id}`;
  await web(`${url}/lookup`, 'POST', {});
  const queries = sent('google_gmail_search').map((c) => c[1].query);
  assert.ok(queries.some((q) => q.includes('filename:bhv')), 'by token');
  assert.ok(queries.some((q) => q.includes('to:erika@beispiel.de') && /subject:\(?"Nebenkostenabrechnung/.test(q) && /after:\d+/.test(q)), queries.join(' | '));
  const early = await web(`${url}/release`, 'POST', {});
  assert.equal(early.status, 409); assert.match(early.data.error, /10 Minuten/);
  assert.ok(Date.parse((await get(s)).deliveries[0].retry_at) > Date.now());
  age(d.id, 11); fx.calls = []; fx.gmailFound = true; // it has turned up in the meantime
  const found = await web(`${url}/release`, 'POST', {});
  assert.equal(found.status, 409); assert.match(found.data.error, /gefunden/);
  assert.ok(sent('google_gmail_search').length >= 1);
  assert.equal((await get(s)).deliveries[0].state, 'unklar');
  fx.gmailFound = false;
  assert.equal((await web(`${url}/release`, 'POST', {})).status, 409, 'once found it needs a new look');
  await web(`${url}/lookup`, 'POST', {});
  assert.equal((await web(`${url}/release`, 'POST', {})).status, 200);
});

test('1: Fehlversuche zählen nur, solange Weg und Empfänger noch gewollt sind', async () => {
  fx.fail.google_gmail_send = { toolText: 'gmail.send Fehler 400: Invalid To header' };
  const s = await ready(); await run([s]); fx.fail = {};
  let now = await get(s); assert.equal(now.status, 'Fehler');
  now = (await web(`/api/shipments/${s.number}`, 'PATCH', { version: now.version, recipients: [{ ...PERSON, email: 'neu@beispiel.de' }] })).data;
  assert.equal(now.status, 'Zu prüfen', 'the old recipient is gone');
  fx.fail.letterxpress_send_letter = { toolText: 'LetterXpress 422: invalid' };
  const l = await ready({ amount_cents: 40000 }); await run([l]); fx.fail = {};
  let both = await get(l); assert.equal(both.status, 'Fehler');
  both = (await web(`/api/shipments/${l.number}`, 'PATCH', { version: both.version, post_on: false })).data;
  assert.equal(both.status, 'Versendet', 'the letter is not wanted any more');
});

test('2: /send antwortet, auch wenn die Vorprüfung dauert; der Stand ist abfragbar, ein Fehler kommt an', async () => {
  runs.limits.waitMs = 50;
  try {
    for (const [balance, phase] of [[100, 'done'], [0.5, 'failed']]) {
      reset(); forgetRecent(); fx.balance = balance;
      const s = await ready(letterOnly);
      const h = hold(); fx.hold = { tool: 'letterxpress_price', promise: h.promise };
      const r = await web('/api/send', 'POST', { items: [item(s)] });
      assert.deepEqual([r.status, r.data.checking], [200, true]);
      assert.equal((await web('/api/run')).data.phase, 'checking');
      h.release(); await send.settled();
      const state = (await web('/api/run')).data;
      assert.equal(state.phase, phase);
      if (phase === 'failed') assert.deepEqual([state.code, sent('letterxpress_send_letter').length], ['credit', 0]);
    }
  } finally { runs.limits.waitMs = 5000; }
});

test('3: während archiviert wird, kann schon der nächste Versand laufen', async () => {
  const h = hold(); fx.dmsHold = h.promise;
  const a = await ready(); const b = await ready();
  assert.equal((await web('/api/send', 'POST', { items: [item(a)] })).status, 200);
  for (let i = 0; i < 100 && (await web('/api/run')).data.phase !== 'done'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await web('/api/send', 'POST', { items: [item(b)] })).status, 200);
  h.release(); await send.settled();
  assert.equal((await get(b)).archive_state, 'done');
});

test('5: der Vorgang bekommt je Stand des Nachweises einen Vermerk', async () => {
  const s = await ready({ ...letterOnly, case_ref: 'V000001' }); await run([s]);
  const comments = () => fx.caseCalls.filter(([, u]) => u.endsWith('/comments')).map((c) => c[2].text);
  assert.equal(comments().length, 1);
  fx.job = { status: 'done', letters: [{ trackingStatus: 'zugestellt', tracking: 'RR1' }] };
  await require('../lib/jobs').tick(); await require('../lib/jobs').tick();
  assert.equal(comments().length, 2);
  assert.match(comments()[1], /zugestellt/i);
});

test('6: Post ausdrücklich an ohne Angabe zum Einschreiben bekommt die Vorgabe; „ohne“ bleibt ohne', async () => {
  assert.equal((await make({ post_on: true })).registered, 'einwurf');
  assert.equal((await make({ post_on: true, registered: 'none' })).registered, 'none');
});

test('7: die Nummer steht immer in Klammern am Ende, eine vorhandene wandert dorthin', () => {
  assert.equal(rules.caseSubject('Zu [V000123] die Abrechnung', 'V000123'), 'Zu die Abrechnung [V000123]');
  assert.equal(rules.caseSubject('Zu V000123: Abrechnung', 'V000123'), 'Abrechnung [V000123]');
  assert.equal(rules.caseSubject('[v000123] Abrechnung [V000123]', 'V000123'), 'Abrechnung [V000123]');
});

test('8: leerer E-Mail-Text ist ein Sperrgrund, gesendet wird genau der gezeigte Text', async () => {
  const s = await make({ body: '  ' });
  assert.match(s.blockers.join(), /E-Mail-Text/);
  assert.equal((await web(`/api/shipments/${s.number}/review`, 'POST', { version: s.version, reviewed: true })).status, 409);
  const ok = await ready({ body: 'Nur dieser Satz.' });
  const q = (await web('/api/preview', 'POST', { numbers: [ok.number] })).data.items[0];
  assert.deepEqual([q.subject, q.body, q.documents], [ok.subject, 'Nur dieser Satz.', ['NKA.pdf']]);
  await run([ok]);
  assert.equal(sent('google_gmail_send')[0][1].body, 'Nur dieser Satz.');
});

test('9: eben gesendete Briefe werden abgezogen, bis der Anbieter sie selbst abgezogen hat', async () => {
  fx.balance = 5;
  await run([await ready(letterOnly)]);
  const credit = async () => (await web('/api/credit')).data.balance_cents;
  assert.equal(await credit(), 169, 'not yet booked at the provider');
  const second = await run([await ready(letterOnly)]);
  assert.deepEqual([second.status, second.data.code, sent('letterxpress_send_letter').length], [409, 'credit', 1]);
  fx.balance = 1.69; assert.equal(await credit(), 169, 'booked: not taken off twice');
  fx.balance = 50; assert.equal(await credit(), 4669, 'topped up: the letter may still not be booked');
});

test('4: Zeitraum wird angenommen und ans DMS gegeben; das Dokumentdatum ist der Tag in Berlin', async () => {
  assert.equal(berlinDay('2026-12-31T23:30:00.000Z'), '2027-01-01');
  const s = await ready({ period_from: '2025-01-01', period_to: '2025-12-31' });
  assert.deepEqual([s.period_from, s.period_to], ['2025-01-01', '2025-12-31']);
  await run([s]);
  assert.deepEqual([fx.dms[0].period_from, fx.dms[0].period_to, fx.dms[0].doc_date], ['2025-01-01', '2025-12-31', berlinDay(new Date().toISOString())]);
  assert.equal((await web('/api/shipments', 'POST', { title: 'x', period_from: '1.1.2025' })).status, 400);
});

const uncertain = async () => { // an e-mail whose answer never came
  fx.fail.google_gmail_send = new Error('socket hang up');
  const s = await ready(); await run([s]); fx.fail = {}; fx.gmailFound = true;
  const [d] = (await get(s)).deliveries; return { s, d, url: `/api/shipments/${s.number}/deliveries/${d.id}` };
};

test('Nachsehen: ein Treffer mit fremder Kennung zählt nicht, einer ohne Kennung ist nur „ähnlich“ und braucht eine ausdrückliche Wahl', async () => {
  let { s, url } = await uncertain();
  fx.hitToken = 'bhv0000000000';
  assert.equal((await web(`${url}/lookup`, 'POST', {})).data.deliveries[0].lookup, 'missing', 'belongs to another delivery');
  fx.hitToken = '';
  assert.equal((await web(`${url}/lookup`, 'POST', {})).data.deliveries[0].lookup, 'similar');
  const plain = await web(`${url}/confirm`, 'POST', {});
  assert.equal(plain.status, 409); assert.match(plain.data.error, /ähnlich/i);
  assert.equal((await get(s)).deliveries[0].state, 'unklar');
  assert.equal((await web(`${url}/confirm`, 'POST', { similar: true })).data.deliveries[0].state, 'gesendet');
  ({ url } = await uncertain()); fx.hitToken = undefined;
  assert.equal((await web(`${url}/lookup`, 'POST', {})).data.deliveries[0].lookup, 'found', 'its own mark');
});

test('Nachsehen: eine ähnliche E-Mail, die erst beim erneuten Senden auftaucht, hält die Freigabe auf', async () => {
  const { d, url } = await uncertain(); fx.gmailFound = false;
  await web(`${url}/lookup`, 'POST', {}); age(d.id, 11); fx.gmailFound = true; fx.hitToken = '';
  const r = await web(`${url}/release`, 'POST', {});
  assert.equal(r.status, 409); assert.match(r.data.error, /ähnlich/i);
  assert.equal((await web(`${url}/release`, 'POST', {})).status, 200, 'seen and decided');
});

test('Vorprüfung: Stand je Lauf; ein unbekannter Lauf (Neustart) heißt „lost“; eine übersprungene Sendung wird genannt', async () => {
  const s = await ready(letterOnly);
  const h = hold(); fx.hold = { tool: 'letterxpress_price', promise: h.promise };
  runs.limits.waitMs = 50;
  try {
    const r = (await web('/api/send', 'POST', { items: [item(s)] })).data;
    assert.ok(r.run);
    assert.equal((await web(`/api/run?id=${r.run}`)).data.phase, 'checking');
    assert.equal((await web('/api/run?id=gibtsnicht')).data.phase, 'lost');
    await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, title: 'inzwischen geändert' });
    h.release(); await send.settled();
    const done = (await web(`/api/run?id=${r.run}`)).data;
    assert.deepEqual([done.phase, done.skipped], ['done', [s.number]]);
    assert.equal(sent('letterxpress_send_letter').length, 0);
  } finally { runs.limits.waitMs = 5000; }
});

test('Anschrift prüfen: dauert es, antwortet die Seite trotzdem, der Fehler kommt über den Stand', async () => {
  const s = await ready(letterOnly);
  const h = hold(); fx.hold = { tool: 'letterxpress_check_letter', promise: h.promise };
  fx.fail.letterxpress_check_letter = new Error('weg'); runs.limits.waitMs = 50;
  try {
    const r = await web(`/api/shipments/${s.number}/check`, 'POST', {});
    assert.deepEqual([r.status, r.data.checking], [200, true]);
    h.release();
    let state; for (let i = 0; i < 50 && (state = (await web(`/api/run?id=${r.data.run}`)).data).phase === 'checking'; i++) await new Promise((done) => setTimeout(done, 10));
    assert.deepEqual([state.phase, state.kind], ['failed', 'check']); assert.match(state.error, /nicht prüfen/);
  } finally { runs.limits.waitMs = 5000; }
});

test('Betreff: die freistehende gleiche Nummer fällt weg, andere bleiben', () => {
  for (const [from, to] of [['V000123 - Abrechnung', 'Abrechnung'], ['Abrechnung (V000123)', 'Abrechnung'], ['Abrechnung, Vorgang V000123', 'Abrechnung'], ['Abrechnung V0001234 und V000999', 'Abrechnung V0001234 und V000999']]) {
    assert.equal(rules.caseSubject(from, 'V000123'), `${to} [V000123]`, from);
  }
});

test('Ablage: Mietername geht als „tenant“ mit, der Nachweis soll neben das Dokument', async () => {
  const s = await ready({ tenant: 'Mustermann' }); await run([s]);
  assert.equal(s.tenant, 'Mustermann');
  const [main, proof] = fx.dms;
  assert.deepEqual([main.tenant, main.beside, proof.tenant], ['Mustermann', undefined, 'Mustermann']);
  assert.equal(proof.beside, (await get(s)).attachments[0].document_ref);
});
