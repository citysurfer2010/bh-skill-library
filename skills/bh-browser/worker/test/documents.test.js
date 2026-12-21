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

test('only real file content counts: empty, HEAD and HTML answers go to the page; base64 and data: are read', opts, async () => {
  await env.read('/open', { url: env.portal.url('/docs') }); page = await env.read();
  for (const name of ['Preflight.pdf', 'AusJson.pdf', 'AusText.pdf', 'Adresse.pdf', 'Kette.pdf', 'KetteSeite.pdf', 'KetteXhr.pdf', 'Downloadattribut.pdf']) {
    const r = await get(name);
    assert.equal(r.status, 200, `${name}: ${r.error}`); assert.ok(bytes(r).equals(PDF), name);
    // Preflight ends at a link that names its file itself; all others have no usable name and get the button's.
    assert.equal(r.filename, name === 'Preflight.pdf' ? 'Abrechnung 2025.pdf' : name, name);
  }
});

test('no file: the error says what came, without paths or contents', opts, async () => {
  const r = await get('Nichts.pdf');
  assert.equal(r.status, 409);
  assert.match(r.error, /GET 200 application\/json \d+ B 127\.0\.0\.1; GET 200 application\/pdf 0 B 127\.0\.0\.1\. Blob: ja, neuer Tab: nein, Dialog: ja, Download: nein\./);
  for (const secret of ['geheimes-token', '/doc/', 'Eintrag', 'nur Text']) assert.ok(!r.error.includes(secret), secret);
});

test('a folder with one document: the row keeps its own words, the document is listed and loads', opts, async () => {
  page = await env.read('/open', { url: env.portal.url('/docs') });
  const opened = await env.read('/click', { ref: button('Einzelordner (1)').ref });
  assert.equal(opened.status, 200, opened.error); page = opened;
  assert.ok(button('Einzelordner (1)'), 'still its own words after unfolding');
  const doc = button('Heizkosten WE 7.pdf'); assert.ok(doc);
  assert.equal((await env.read('/click', { ref: doc.ref })).code, 'submit');
  const r = await env.read('/download', { ref: doc.ref });
  assert.equal(r.status, 200, r.error); assert.ok(bytes(r).equals(PDF)); assert.equal(r.filename, 'Heizkosten WE 7.pdf');
});

test('folders built as real buttons open; with a changing word or inside a form they stay closed', opts, async () => {
  page = await env.read('/open', { url: env.portal.url('/docs') });
  for (const [text, opened] of [['Abrechnungen (3)', 'Ordner1'], ['WEG - Versammlungprotokolle (4)', 'Ordner2'], ['Dienst- & Wartungsverträge (1)', 'Ordner3'], ['Beschlüsse (4)', 'Ordner4'], ['Kündigungsschreiben (1)', 'Ordner5']]) {
    const r = await env.read('/click', { ref: button(text).ref });
    assert.equal(r.status, 200, `${text}: ${r.error}`); assert.match(r.text, new RegExp(`Geöffnet: ${opened}`), text);
  }
  env.reset();
  for (const text of ['Freigeben (2)', 'Abstimmen (1)', 'Alle bestätigen (3)', 'Als gelesen markieren (5)', 'Auswahl (2)', 'Offen (6)', 'Alte Belege entfernen (2)', 'Offene Posten (2)']) assert.equal((await env.read('/click', { ref: button(text).ref })).code, 'submit', text);
  assert.equal(env.posts().length, 0);
});

test('a redirect to another origin does not hand its answer to the page', opts, async () => {
  assert.match((await get('Fremd.pdf')).error, /keine Datei/);
  assert.match((await env.read()).text, /Geöffnet: verwehrt/);
});

test('without a portal session the rows are listed too, and ordering stays a submit', opts, async () => {
  const r = await env.call('/open', { url: env.portal.url('/docs') });
  assert.equal(r.buttons.find((b) => b.text === 'Protokolle (0)').kind, 'navigate');
  assert.equal(r.buttons.find((b) => b.text.startsWith('Jetzt kostenpflichtig')).kind, 'submit');
});

test('teardown', opts, async () => { await env.close(); });
