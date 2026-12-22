'use strict';
/** Addresses in a real browser: dialogs on small screens, date input, button placement, font. Skipped without Playwright. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./browser-app');

const OLD = { street: 'Musterstraße 3a', zip: '12345', city: 'Musterstadt' };
let app;
before(async () => { app = await start(); });
after(() => app?.close());
const run = (name, fn) => test(name, async (t) => (app ? fn() : t.skip('kein Playwright')));
const person = (extra = OLD) => app.api('POST', '/contacts', { type: 'person', first_name: 'Erika', last_name: 'Mustermann', ...extra });
const submit = (page) => page.click('.bh-modal [type=submit]');

run('an error in a dialog is in view and marks the field it is about, on every phone size', async () => {
  const c = await person();
  for (const [width, height] of [[390, 844], [390, 664], [844, 390]]) {
    const page = await app.open(c.number, width, height);
    await page.click('[data-act=new]');
    await page.fill('#ca-street', 'Musterstraße 5'); await page.fill('#ca-from', '31.02.2027'); await submit(page);
    await page.locator('.bh-modal-error:not([hidden])').waitFor();
    const seen = await page.evaluate(() => {
      const shows = (el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el === hit || el.contains(hit); };
      const invalid = [...document.querySelectorAll('.bh-modal [aria-invalid]')].map((e) => e.id);
      return { error: shows(document.querySelector('.bh-modal-error')), field: shows(document.querySelector('#ca-from')), invalid, focus: document.activeElement.id };
    });
    assert.deepEqual(seen, { error: true, field: true, invalid: ['ca-from'], focus: 'ca-from' }, `${width}x${height}`);
    await page.fill('#ca-from', 'gestern'); await submit(page);
    assert.match(await page.textContent('.bh-modal-error'), /Gültig ab bitte als TT\.MM\.JJJJ/);
    await page.context().close();
  }
});

run('a backdated address is asked about in the same dialog, with everything typed still there', async () => {
  for (const [choice, expected, width, height] of [['move', ['2025-01-01', null], 844, 390], ['former', ['2025-01-01', '2025-06-30'], 390, 664]]) {
    const c = await person();
    const page = await app.open(c.number, width, height);
    await page.click('[data-act=new]');
    await page.fill('#ca-street', 'Musterstraße 5'); await page.fill('#ca-note', 'Zweite Etage'); await page.fill('#ca-from', '01.01.2025'); await submit(page);
    await page.locator('.ct-choice').waitFor();
    assert.ok(await page.evaluate(() => document.querySelector('.bh-modal-title').getBoundingClientRect().top >= document.querySelector('.bh-modal').getBoundingClientRect().top), 'the question is read from the top');
    assert.equal(await page.isChecked('.ct-choice [value=move]'), true);
    assert.deepEqual([await page.inputValue('#ca-street'), await page.inputValue('#ca-note'), await page.inputValue('#ca-from')], ['Musterstraße 5', 'Zweite Etage', '01.01.2025']);
    assert.equal(await page.isVisible('#ca-to'), false);
    if (choice === 'former') {
      await page.check('.ct-choice [value=former]'); await submit(page);
      await page.locator('.bh-modal-error:not([hidden])').waitFor();
      assert.match(await page.textContent('.bh-modal-error'), /Gültig bis fehlt/);
      await page.fill('#ca-to', '30.06.2025');
    }
    await submit(page);
    await page.locator('.bh-modal').waitFor({ state: 'detached' });
    const made = (await app.api('GET', `/contacts/${c.number}`)).addresses.find((a) => a.street === 'Musterstraße 5');
    assert.deepEqual([made.valid_from, made.valid_to], expected, choice);
    await page.context().close();
  }
});

run('the error leaves the whole field it is about, with its label, free', async () => {
  const c = await person();
  await app.api('POST', `/contacts/${c.number}/addresses`, { ...OLD, street: 'Musterstraße 5' });
  for (const [width, height] of [[844, 390], [390, 664]]) {
    const page = await app.open(c.number, width, height);
    for (const [act, id, value] of [['new', 'ca-from', '31.02.2027'], ['correct', 'ca-from', ''], ['correct', 'ca-to', '31.02.2027']]) {
      await page.click(`[data-act=${act}] >> nth=0`);
      if (act === 'new') await page.fill('#ca-street', 'Musterstraße 7');
      await page.fill(`#${id}`, value); await submit(page);
      await page.locator('.bh-modal-error:not([hidden])').waitFor();
      const free = await page.evaluate((field) => {
        const box = (sel) => document.querySelector(sel).getBoundingClientRect();
        return { label: box(`label[for=${field}]`).top >= box('.bh-modal').top, input: box(`#${field}`).bottom <= box('.bh-modal-foot').top };
      }, id);
      assert.deepEqual(free, { label: true, input: true }, `${act} ${id} ${width}x${height}`);
      await page.click('.bh-modal [data-cancel]');
    }
    // however long the message is: here three lines and more
    await page.route('**/addresses', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Eine lange Meldung zu diesem Datum. '.repeat(8), field: 'valid_from' }) }));
    await page.click('[data-act=new]'); await page.fill('#ca-street', 'Musterstraße 7'); await submit(page);
    await page.locator('.bh-modal-error:not([hidden])').waitFor();
    assert.ok(await page.evaluate(() => document.querySelector('#ca-from').getBoundingClientRect().bottom <= document.querySelector('.bh-modal-foot').getBoundingClientRect().top), `long message ${width}x${height}`);
    await page.context().close();
  }
});

run('dates may be typed with . , / - or as TTMMJJJJ', async () => {
  for (const [typed, stored] of [['1.3.2027', '2027-03-01'], ['02,03,2027', '2027-03-02'], ['3/3/2027', '2027-03-03'], ['04-03-2027', '2027-03-04'], ['05032027', '2027-03-05']]) {
    const c = await person();
    const page = await app.open(c.number);
    await page.click('[data-act=new]');
    await page.fill('#ca-street', 'Musterstraße 5'); await page.fill('#ca-from', typed); await submit(page);
    await page.locator('.bh-modal').waitFor({ state: 'detached' });
    assert.ok((await app.api('GET', `/contacts/${c.number}`)).addresses.some((a) => a.valid_from === stored), typed);
    await page.context().close();
  }
});

run('"Neue Anschrift" sits in the heading row and is in view; its dialog starts in the street', async () => {
  const c = await person({});
  for (const kind of ['main', 'postal', 'billing']) await app.api('POST', `/contacts/${c.number}/addresses`, { ...OLD, kind });
  const page = await app.open(c.number, 390, 664);
  const [title, button] = [await page.locator('#ct-addresses h3').first().boundingBox(), await page.locator('[data-act=new]').boundingBox()];
  assert.ok(Math.abs((title.y + title.height / 2) - (button.y + button.height / 2)) < 4, 'same row');
  assert.ok(button.y + button.height <= 664 && button.height >= 44);
  await page.click('[data-act=new]');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ca-street');
  assert.equal(await page.getAttribute('#ca-street', 'autofocus'), '');
  await page.context().close();
});

run('ending suggests a day that is not before the start', async () => {
  const c = await person({});
  const made = await app.api('POST', `/contacts/${c.number}/addresses`, OLD);
  const page = await app.open(c.number);
  await page.click('[data-act=end]');
  assert.equal(await page.inputValue('#ca-to'), made.addresses[0].valid_from.split('-').reverse().join('.'));
  await page.fill('#ca-to', ''); await submit(page);
  await page.locator('.bh-modal-error:not([hidden])').waitFor();
  assert.match(await page.textContent('.bh-modal-error'), /Letzter gültiger Tag fehlt/);
  await page.context().close();
});

run('panel and dialog are set in Inter', async () => {
  const c = await person();
  const page = await app.open(c.number);
  await page.click('[data-act=new]');
  for (const sel of ['.ct-address-lines', '.bh-modal-title', '#ca-street']) {
    assert.match(await page.$eval(sel, (e) => getComputedStyle(e).fontFamily), /^"?Inter/, sel);
  }
  await page.context().close();
});
