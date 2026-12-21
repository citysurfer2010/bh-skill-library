'use strict';
/** Files shown as buttons, their previews, and folder rows without any role, in the signed-in test portal. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, opts, PDF, PNG } = require('./site/app');

let env; let page;
const info = ' 14.10.2026 69.0 KB';
const button = (text) => page.buttons.find((b) => b.text === text);
const file = (name) => { const b = button(name + info); assert.ok(b, name); return b.ref; };
const get = (name) => env.read('/download', { ref: file(name) });
const bytes = (r) => Buffer.from(r.base64, 'base64');

test('setup', opts, async () => {
  env = await setup();
  assert.equal((await env.login('/login')).state, 'logged_in');
  page = await env.read('/open', { url: env.portal.url('/docs') });
});

test('folder rows are listed once, labelled and innermost only', opts, async () => {
  const texts = page.buttons.map((b) => b.text);
  for (const text of ['Haus- / Jahresabrechnung (7)', 'Protokolle (0)', 'Wirtschaftspläne (3)', 'Sonstiges', 'Verträge', 'Einstellungen', 'Innen (2)']) assert.equal(texts.filter((t) => t === text).length, 1, text);
  assert.equal(button('Haus- / Jahresabrechnung (7)').kind, 'navigate');
  for (const t of texts) assert.ok(t && !t.startsWith('Ein langer') && t !== '(7)', t);
});

test('folders and unfolding rows open; others stay closed', opts, async () => {
  for (const [text, opened] of [['Haus- / Jahresabrechnung (7)', 'Abrechnungen'], ['Protokolle (0)', 'Protokolle'], ['Wirtschaftspläne (3)', 'Plaene'], ['Sonstiges', 'Sonstiges'], ['Innen (2)', 'innen']]) {
    const r = await env.read('/click', { ref: button(text).ref });
    assert.equal(r.status, 200, `${text}: ${r.error}`); assert.match(r.text, new RegExp(`Geöffnet: ${opened}`), text);
  }
  assert.match((await env.read('/click', { ref: button('Verträge').ref })).text, /Mietvertrag/);
  for (const text of ['Einstellungen', 'Alle löschen (3)', 'Jetzt kostenpflichtig bestellen (1)']) assert.equal((await env.read('/click', { ref: button(text).ref })).code, 'submit', text);
});

test('a button named like a document: direct, blob, new tab, embedded, preview with its own button, picture', opts, async () => {
  for (const name of ['Jahresabrechnung 2025 WE 7.pdf', 'Protokoll.pdf', 'Wirtschaftsplan.pdf', 'Anschreiben.pdf', 'Hausordnung.pdf', 'Nachtrag.pdf']) {
    const r = await get(name);
    assert.equal(r.status, 200, `${name}: ${r.error}`); assert.ok(bytes(r).equals(PDF), name); assert.equal(r.mimeType, 'application/pdf');
    if (name === 'Protokoll.pdf') assert.equal(r.filename, 'Protokoll.pdf');
  }
  const picture = await get('Zaehlerfoto.jpg');
  assert.equal(picture.status, 200, picture.error); assert.ok(bytes(picture).equals(PNG)); assert.equal(picture.filename, 'Zaehlerfoto.jpg.png');
  assert.match((await get('Riesig.pdf')).error, /größer/);
  assert.match((await get('Leer.pdf')).error, /keine Datei/);
  const after = await env.read();
  assert.equal(after.title, 'Dokumente', 'the portal page stays'); assert.ok(!after.text.includes('Vorschau'));
});

test('download stays closed for buttons that change, other endings, forms, and click stays closed for files', opts, async () => {
  env.reset();
  for (const name of ['Abrechnung.pdf löschen', 'Vertrag.pdf unterschreiben', 'Beleg.pdf hochladen', 'Tabelle.xlsx']) assert.equal((await get(name)).code, 'submit', name);
  for (const text of ['Unterlagen', 'Formular.pdf']) assert.equal((await env.read('/download', { ref: button(text).ref })).code, 'submit', text);
  assert.equal((await env.read('/click', { ref: file('Protokoll.pdf') })).code, 'submit');
  assert.equal(env.portal.state.requests.length, 0);
});

test('paging links: listed with a ref and clickable inside a page navigation only', opts, async () => {
  for (const [text, opened] of [['1', 'Seite1'], ['2', 'Seite2'], ['›', 'Weiterblaettern'], ['»', 'Ende'], ['Nächste', 'Naechste'], ['Einträge pro Seite', 'jeSeite']]) {
    const b = button(text); assert.ok(b, `${text} is listed`);
    const r = await env.read('/click', { ref: b.ref });
    assert.equal(r.status, 200, `${text}: ${r.error}`); assert.match(r.text, new RegExp(`Geöffnet: ${opened}`), text);
  }
  assert.ok(page.links.some((l) => l.text === '»' && l.ref === button('»').ref));
  assert.equal((await env.read('/click', { ref: button('5').ref })).code, 'submit', 'a lone number is no paging');
});

test('many links: all of them up to 500, icon twins merged, the total named when cut', opts, async () => {
  const some = await env.read('/open', { url: env.portal.url('/many') });
  assert.equal(some.links.length, 201); assert.equal(some.linksTotal, undefined);
  assert.equal(some.links.filter((l) => !l.text).length, 1, 'a link with only an icon stays once');
  const last = some.links.find((l) => l.text === 'Laden 99');
  assert.ok(bytes(await env.read('/download', { ref: last.ref })).equals(PDF));
  const cut = await env.read('/open', { url: env.portal.url('/too-many') });
  assert.equal(cut.links.length, 500); assert.equal(cut.linksTotal, 601);
  assert.ok(JSON.stringify(cut).length < 150_000, String(JSON.stringify(cut).length));
});

test('without a portal session the rows are listed too, and ordering stays a submit', opts, async () => {
  const r = await env.call('/open', { url: env.portal.url('/docs') });
  assert.equal(r.buttons.find((b) => b.text === 'Protokolle (0)').kind, 'navigate');
  assert.equal(r.buttons.find((b) => b.text.startsWith('Jetzt kostenpflichtig')).kind, 'submit');
});

test('teardown', opts, async () => { await env.close(); });
