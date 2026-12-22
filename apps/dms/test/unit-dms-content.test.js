'use strict';
/** The file of a document for the viewer (/api/documents/:ref/content) and the pdf.js files. Fake Drive (dms-fixture.js), data made up. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./dms-fixture');
const documents = require('../lib/documents');
const content = require('../lib/content');

const { drive, calls, A } = fx;
before(fx.setup); after(async () => { content.clear(); await fx.teardown(); });

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
let n = 0;
function doc({ bytes, name = 'Abrechnung.pdf', mime = 'application/pdf', owner = 'admin@beispiel.de', ...rest }) {
  const id = `content-${process.pid}-${n += 1}`;
  if (bytes) drive[id] = { name, pdf: bytes, mime };
  return documents.create({ drive_id: id, file_name: name, mime, ...rest }, owner);
}
const get = (ref, as = A) => fx.t.call(`/api/documents/${ref}/content`, as);
const fetches = () => calls.filter(([name]) => name === 'google_drive_pdfBytes').length;

test('PDF kommt inline mit Namen, ohne Zwischenspeicher im Browser', async () => {
  const d = doc({ bytes: Buffer.from('%PDF-1.4 Musterstraße 3a'), name: 'Abrechnung Musterstraße (2025).pdf' });
  const res = await get(d.number);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /^inline; filename="Abrechnung Musterstra_e \(2025\)\.pdf"; filename\*=UTF-8''Abrechnung%20Musterstra%C3%9Fe%20%282025%29\.pdf$/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), '%PDF-1.4 Musterstraße 3a');
  assert.equal((await fx.json(`/api/documents/${d.number}`)).view_type, 'application/pdf');
});

test('Zweiter Abruf aus dem Speicher; jede Person holt mit ihren eigenen Drive-Rechten', async () => {
  const d = doc({ bytes: Buffer.from('%PDF-1.4 einmal') });
  const before1 = fetches();
  await (await get(d.number)).arrayBuffer();
  await (await get(d.number)).arrayBuffer();
  assert.equal(fetches(), before1 + 1);
  await (await get(d.number, { ...A, as: 'other@beispiel.de' })).arrayBuffer();
  assert.equal(fetches(), before1 + 2, 'the copy of one person is not handed to another');
});

test('Gleichzeitige Abrufe laden die Datei einmal', async () => {
  const d = doc({ bytes: Buffer.from('%PDF-1.4 gleichzeitig') });
  const before1 = fetches();
  const all = await Promise.all([get(d.number), get(d.number), get(d.number)]);
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200]);
  assert.equal(fetches(), before1 + 1);
});

test('Bild wird mit seinem Typ ausgeliefert, der Typ kommt aus den Bytes', async () => {
  const d = doc({ bytes: PNG, name: 'foto.jpg', mime: 'image/jpeg' });
  const res = await get(d.number);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
});

test('Nur Admins, nur vorhandene Dokumente mit Datei', async () => {
  const d = doc({ bytes: Buffer.from('%PDF-1.4 geheim'), confidential: true, owner: 'owner@beispiel.de' });
  assert.equal((await get(d.number, { as: 'owner@beispiel.de', role: 'user' })).status, 403);
  assert.equal((await get(d.number, {})).status, 401);
  assert.equal((await get('D999999')).status, 404);
  const waiting = documents.create({ drive_id: `pending:upload:${process.pid}`, file_name: 'kommt.pdf' }, 'admin@beispiel.de');
  const res = await get(waiting.number);
  assert.equal(res.status, 404);
  assert.match((await res.json()).error, /noch keine Datei/);
});

test('Andere Dateiarten: 415, im Panel bleibt der Drive-Rahmen', async () => {
  const d = doc({ bytes: Buffer.from('PK kein pdf'), name: 'brief.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  assert.equal((await get(d.number)).status, 415);
  const shown = await fx.json(`/api/documents/${d.number}`);
  assert.equal(shown.view_type, '');
  assert.match(shown.preview_url, /\/preview$/);
});

test('Zu groß: nach gemerkter Größe ohne Abruf, sonst nach dem ersten Teil', async () => {
  const known = doc({ bytes: Buffer.from('%PDF-1.4 x'), size_bytes: content.MAX + 1 });
  const before1 = fetches();
  const res = await get(known.number);
  assert.equal(res.status, 413);
  assert.match((await res.json()).error, /zu groß.*In|zu groß/);
  assert.equal(fetches(), before1);
  const big = Buffer.alloc(content.MAX + 10, 32); big.write('%PDF-1.4');
  const unknown = doc({ bytes: big });
  assert.equal((await get(unknown.number)).status, 413);
  assert.equal(fetches(), before1 + 1, 'stops after the first part');
});

test('Fehler aus Drive: Klartext ohne Interna', async () => {
  const gone = doc({ name: 'weg.pdf' }); // no file in the fake Drive
  const res = await get(gone.number);
  assert.ok([404, 502].includes(res.status), String(res.status));
  assert.match((await res.json()).error, /^Die Datei (ist in Drive nicht erreichbar|ließ sich nicht aus Drive laden)\.$/);
});

test('pdf.js kommt aus node_modules von eigener Adresse, mit Skript-Typ', async () => {
  for (const f of ['legacy/build/pdf.min.mjs', 'legacy/build/pdf.worker.min.mjs']) {
    const res = await fx.t.call(`/vendor/pdfjs/${f}`, A);
    assert.equal(res.status, 200, f);
    assert.match(res.headers.get('content-type'), /javascript/);
    await res.arrayBuffer();
  }
  assert.equal((await fx.t.call('/vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf', A)).status, 200);
  assert.equal((await fx.t.call('/vendor/pdfjs/package.json', A)).status, 404, 'only the folders the viewer needs');
});
