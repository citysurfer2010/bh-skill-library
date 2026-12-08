'use strict';
/** Reminders and to-dos (08.12.2026): Google Tasks reading runs at once, writing needs a card; timed reminders are events with remindMinutes. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const store = require('../lib/store');
const { isSafe } = require('../lib/tool-policy');
const eventCard = require('../lib/event-card');
const { side } = require('../lib/side');
const { systemPrompt } = require('../lib/prompt');

const ME = `aufgabe-${Date.now().toString(36)}@beispiel.de`;

test('policy: tasks list and lists are reading, create, update and delete need a card', () => {
  for (const n of ['google_tasks_list', 'google_tasks_getLists']) assert.equal(isSafe(n), true, n);
  for (const n of ['google_tasks_create', 'google_tasks_update', 'google_tasks_delete']) assert.equal(isSafe(n), false, n);
});

test('event card: own reminder shown in words and kept when the card is edited', () => {
  assert.equal(eventCard.remindText(0), 'zum Beginn');
  assert.equal(eventCard.remindText([15, 60, 1440, 2880]), '15 Minuten vorher, 1 Stunde vorher, 1 Tag vorher, 2 Tage vorher');
  assert.equal(eventCard.remindText(undefined), '');
  const args = { summary: 'Erinnerung: Oma anrufen', startDateTime: '2026-12-09T09:00:00', endDateTime: '2026-12-09T09:15:00', remindMinutes: 0 };
  assert.equal(eventCard.view({ tool: 'google_calendar_createEvent', args }).remind, 'zum Beginn');
  assert.match(eventCard.summary('google_calendar_createEvent', args), /Erinnerung: zum Beginn/);
  assert.equal(eventCard.compose('google_calendar_createEvent', args, { summary: 'Erinnerung: Oma Thea anrufen' }).remindMinutes, 0);
});

test('prompt and overview: reminders as events, to-dos as tasks, created tasks are results', () => {
  const p = systemPrompt(ME, { kind: 'chat', mode: 'do' });
  assert.match(p, /remindMinutes 0/); assert.match(p, /google_tasks_create with due as YYYY-MM-DD/);
  const chat = store.createChat(ME);
  const c = store.addCard(chat.id, { tool: 'google_tasks_create', args: { title: 'Zählerstand melden', due: '2026-12-10' }, toolCallId: 't' });
  store.finishCard(c.id, 'done', 'Aufgabe angelegt: Zählerstand melden\nID: t1\nLink: https://tasks.google.com/task/t1');
  const [r] = side(ME, store.chatOf(ME, chat.id), () => false).results;
  assert.deepEqual([r.kind, r.title, r.url], ['Aufgabe', 'Zählerstand melden', 'https://tasks.google.com/task/t1']);
});
