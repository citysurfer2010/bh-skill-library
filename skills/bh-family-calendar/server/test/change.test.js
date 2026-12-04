'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildChange, updateEvent, deleteEvent } = require('../lib/change.js');
const { list } = require('../lib/events.js');

process.env.BH_FAMILY_CALENDAR_ID = 'fam@group';
const OLD = { id: 'e1', summary: 'Essen', start: { dateTime: '2026-12-10T18:00:00+01:00' }, end: { dateTime: '2026-12-10T20:00:00+01:00' }, attendees: [{ email: 'a@b.de' }] };
const fake = (event, status = 200) => { const calls = []; const api = async (m, u, b) => { calls.push([m, u, b]); return m === 'GET' ? { status: event ? 200 : 404, data: event } : { status, data: { id: 'e1', summary: b?.summary || event.summary } }; }; return { calls, api }; };

test('Ändern: neuer Beginn behält die Dauer, nur genannte Felder', () => {
  assert.deepEqual(buildChange({ start: '2026-12-11T19:00' }, OLD), { start: { dateTime: '2026-12-11T19:00:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-12-11T21:00:00', timeZone: 'Europe/Berlin' } });
  assert.deepEqual(buildChange({ location: '' }, OLD), { location: '' });
  assert.throws(() => buildChange({}, OLD), /Keine Änderung/);
  assert.throws(() => buildChange({ summary: ' ' }, OLD), /Titel/);
  assert.throws(() => buildChange({ attendees: ['kaputt'] }, OLD), /kaputt/);
});

test('Ändern: Gäste werden informiert, Serien bleiben unangetastet', async () => {
  const f = fake(OLD); await updateEvent({ eventId: 'e1', summary: 'Abendessen' }, f.api);
  assert.match(f.calls[1][1], /events\/e1\?sendUpdates=all$/);
  const s = fake({ ...OLD, recurrence: ['RRULE:FREQ=WEEKLY'] });
  await assert.rejects(updateEvent({ eventId: 'e1', summary: 'X' }, s.api), /Serientermine/); assert.equal(s.calls.length, 1);
  await assert.rejects(updateEvent({ eventId: 'weg', summary: 'X' }, fake(null).api), /nicht mehr/);
});

test('Löschen nur mit dem richtigen Titel', async () => {
  const f = fake(OLD, 204);
  await assert.rejects(deleteEvent({ eventId: 'e1', summary: 'Kino' }, f.api), /heißt „Essen“/); assert.equal(f.calls.length, 1);
  assert.deepEqual(await deleteEvent({ eventId: 'e1', summary: ' essen ' }, f.api), { deleted: 'Essen', informed: ['a@b.de'] });
  assert.match(f.calls.at(-1)[1], /sendUpdates=all/);
});

test('Liste: mit Id, Berliner Zeit, letzter Tag, Suche und Serien markiert', () => {
  const items = [OLD, { id: 'e2', summary: 'Urlaub', start: { date: '2026-12-20' }, end: { date: '2026-12-24' }, location: 'Ostsee' }, { id: 'e3_x', recurringEventId: 'e3', summary: 'Training', start: { dateTime: '2026-12-11T17:00:00Z' }, end: { dateTime: '2026-12-11T18:00:00Z' } }, { id: 'e4', status: 'cancelled' }];
  assert.deepEqual(list(items).map((e) => e.id), ['e1', 'e2']);
  assert.deepEqual(list(items, '', true).map((e) => [e.id, e.start, e.end, !!e.series]), [['e1', '2026-12-10T18:00', '2026-12-10T20:00', false], ['e2', '2026-12-20', '2026-12-23', false], ['e3_x', '2026-12-11T18:00', '2026-12-11T19:00', true]]);
  assert.deepEqual(list(items, 'ostsee').map((e) => e.id), ['e2']);
});
