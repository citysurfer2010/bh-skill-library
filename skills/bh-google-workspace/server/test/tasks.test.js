'use strict';
/** Google Tasks tools and timed reminders on calendar events (08.12.2026). */
const test = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');

const calls = [];
let reply = null;
gapi.gapiJSON = async (method, url, body) => { calls.push({ method, url, body }); return reply ? reply(method, url, body) : { status: 200, data: {} }; };
const tool = (n) => require(`../tools/tasks/${n}.js`);
const text = (r) => r.content[0].text;

test('create: title required, date only, link shown', async () => {
  reply = () => ({ status: 200, data: { id: 't1', title: 'Zählerstand melden', due: '2026-12-10T00:00:00.000Z', status: 'needsAction', webViewLink: 'https://tasks.google.com/task/t1' } });
  assert.equal(tool('create').name, 'tasks.create');
  assert.match(text(await tool('create').handler({ title: 'Zählerstand melden', due: '2026-12-10' })), /fällig 10\.12\.2026[\s\S]*ID: t1[\s\S]*Link: https:\/\/tasks\.google\.com/);
  const last = calls.at(-1);
  assert.equal(last.method, 'POST'); assert.match(last.url, /\/lists\/%40default\/tasks$/); assert.equal(last.body.due, '2026-12-10T00:00:00.000Z');
  assert.equal((await tool('create').handler({ title: ' ' })).isError, true);
  assert.match(text(await tool('create').handler({ title: 'x', due: '10.12.2026 09:00' })), /YYYY-MM-DD[\s\S]*Termin mit Erinnerung/);
});

test('list: open tasks sorted by due, without date last, dueMax to end of day', async () => {
  reply = () => ({ status: 200, data: { items: [{ id: 'b', title: 'Ohne Datum', status: 'needsAction' }, { id: 'a', title: 'Müll', due: '2026-12-09T00:00:00.000Z', status: 'needsAction' }] } });
  const out = text(await tool('list').handler({ dueMax: '2026-12-31' }));
  assert.match(out, /2 Aufgabe\(n\):\n- Müll \(fällig 09\.12\.2026\) \[ID a\]\n- Ohne Datum \[ID b\]/);
  assert.match(calls.at(-1).url, /showCompleted=false.*dueMax=2026-12-31T23%3A59%3A59/);
  reply = () => ({ status: 200, data: {} });
  assert.equal(text(await tool('list').handler()), 'Keine offenen Aufgaben.');
});

test('update: done, reopen, remove date; delete; missing permission is explained', async () => {
  reply = (m, u, b) => ({ status: 200, data: { id: 't1', title: 'Müll', status: b?.status || 'needsAction' } });
  assert.match(text(await tool('update').handler({ taskId: 't1', done: true })), /erledigt: Müll/);
  assert.deepEqual(calls.at(-1).body, { status: 'completed' }); assert.equal(calls.at(-1).method, 'PATCH');
  await tool('update').handler({ taskId: 't1', done: false, due: '' });
  assert.deepEqual(calls.at(-1).body, { due: null, status: 'needsAction', completed: null });
  assert.equal((await tool('update').handler({ taskId: 't1' })).isError, true);
  reply = () => ({ status: 204, data: {} });
  assert.equal(text(await tool('delete').handler({ taskId: 't1' })), 'Aufgabe gelöscht.');
  reply = () => ({ status: 403, data: { error: { message: 'Request had insufficient authentication scopes.' } } });
  assert.match(text(await tool('get-lists').handler()), /Google neu verbinden/);
  reply = () => ({ status: 403, data: { error: { message: 'Google Tasks API has not been used in project 1 before or it is disabled.' } } });
  assert.match(text(await tool('list').handler()), /noch nicht eingeschaltet[\s\S]*Termin mit Erinnerung/);
});

test('calendar.createEvent: remindMinutes become own popup reminders', async () => {
  reply = (m, u, b) => ({ status: 200, data: { summary: b.summary, id: 'e1', htmlLink: 'https://calendar.google.com/x' } });
  const ev = require('../tools/calendar/create-event.js');
  await ev.handler({ summary: 'Erinnerung: Oma anrufen', startDateTime: '2026-12-09T09:00:00', endDateTime: '2026-12-09T09:15:00', remindMinutes: 0 });
  assert.deepEqual(calls.at(-1).body.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] });
  await ev.handler({ summary: 'Zahnarzt', startDateTime: '2026-12-09T09:00:00', endDateTime: '2026-12-09T10:00:00' });
  assert.equal(calls.at(-1).body.reminders, undefined, 'without remindMinutes the calendar default stays');
});
