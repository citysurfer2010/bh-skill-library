'use strict';
/** Right column: plan, background work, routines and results (as in Buddy, 08.12.2026). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('./helpers');
const store = require('../lib/store');
const routines = require('../lib/routines');
const { side, linkOf } = require('../lib/side');

const RUN = Date.now().toString(36);
const ME = `seite-${RUN}@beispiel.de`;
const done = (chatId, tool, args, result) => { const c = store.addCard(chatId, { tool, args, toolCallId: `t${Math.random()}` }); store.finishCard(c.id, 'done', result); return c; };

test('results: confirmed cards with links, answer links, no duplicates, no rejected or plain actions', () => {
  const chat = store.createChat(ME);
  done(chat.id, 'google_sheets_createTable', { title: 'Haushaltsbuch' }, 'Tabelle erstellt: Haushaltsbuch\nID: s1\nLink: https://docs.google.com/spreadsheets/d/s1/edit');
  done(chat.id, 'google_gmail_send', { to: 'a@b.de', subject: 'Kündigung' }, 'E-Mail gesendet. ID: m1, Thread: th1');
  done(chat.id, 'homeassistant_climate_set_temperature', { temperature: 21 }, 'ok');
  const no = store.addCard(chat.id, { tool: 'google_docs_createLetter', args: { title: 'Nicht gewollt' }, toolCallId: 'x' }); store.finishCard(no.id, 'rejected', null);
  store.addMessage(chat.id, { role: 'assistant', content: 'Fertig: [Haushaltsbuch](https://docs.google.com/spreadsheets/d/s1/edit) und [Notizen](https://docs.google.com/document/d/d9/edit), siehe auch [Seite](https://example.com/x)' });
  const r = side(ME, store.chatOf(ME, chat.id), () => false).results;
  assert.deepEqual(r.map((x) => [x.kind, x.title]).sort(), [['Dokument', 'Notizen'], ['E-Mail', 'Kündigung'], ['Tabelle', 'Haushaltsbuch']]);
  assert.equal(r.find((x) => x.kind === 'E-Mail').url, 'https://mail.google.com/mail/u/0/#all/th1');
  assert.equal(linkOf('google_gmail_createDraft', 'Entwurf erstellt. ID: r1'), 'https://mail.google.com/mail/u/0/#drafts');
  assert.equal(linkOf('x_y', 'nichts'), null);
});

test('plan, activity and routines: own chats only, working before waiting, next routines first', () => {
  const a = store.createChat(ME); const b = store.createChat(ME); const other = store.createChat(`fremd-${RUN}@beispiel.de`);
  store.setSteps(a.id, [{ text: 'Mails lesen', done: true }, { text: 'Tabelle bauen', done: false }]);
  store.addCard(b.id, { tool: 'google_gmail_send', args: {}, toolCallId: 'p' });
  store.addCard(other.id, { tool: 'google_gmail_send', args: {}, toolCallId: 'q' });
  routines.create(ME, { title: 'Morgenüberblick', prompt: 'Was steht an?', time: '07:30', days: [1, 2, 3, 4, 5, 6, 7] });
  const s = side(ME, store.chatOf(ME, a.id), (id) => id === a.id);
  assert.deepEqual(s.plan, { busy: true, steps: [{ text: 'Mails lesen', done: true }, { text: 'Tabelle bauen', done: false }] });
  const act = Object.fromEntries(s.activity.map((x) => [x.id, x]));
  assert.equal(act[a.id].state, 'working'); assert.deepEqual(act[a.id].progress, { done: 1, total: 2, current: 'Tabelle bauen' });
  assert.equal(act[b.id].state, 'waiting'); assert.equal(act[other.id], undefined);
  assert.equal(s.routines[0].title, 'Morgenüberblick');
  assert.equal(side(ME, null, () => false).plan, null, 'no chat: no plan and no results');
});

test('route /api/side: own chat only, else just activity', async () => {
  const t = await startApp();
  try {
    const chat = store.createChat(ME); store.setSteps(chat.id, [{ text: 'Schritt', done: false }]);
    assert.equal((await (await t.call(`/api/side?chat=${chat.id}`, { as: ME })).json()).plan.steps.length, 1);
    const foreign = await (await t.call(`/api/side?chat=${chat.id}`, { as: `x-${RUN}@beispiel.de` })).json();
    assert.equal(foreign.plan, null); assert.deepEqual(foreign.results, []);
  } finally { await t.close(); }
});

test('client: column built, dates as TT.MM.JJJJ, CSS bundled, chat refreshes it', () => {
  const vm = require('node:vm'); const ctx = { window: { APP_BASE: '/zottel' }, AppShell: { esc: (s) => String(s) }, location: { pathname: '/zottel/c/ab' }, document: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/components/zottel-side.js'), 'utf8'), ctx);
  assert.match(ctx.window.ZottelSide.when('2030-01-05T07:30:00'), /^05\.01\.2030 07:30$/);
  assert.match(require('../lib/assets').APP_CSS, /\.zt-side-box/);
  assert.equal((fs.readFileSync(path.join(__dirname, '../public/components/zottel-chat.js'), 'utf8').match(/ZottelSide\?\.refresh\(\)/g) || []).length, 2);
});
