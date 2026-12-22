'use strict';
/** The statement letter: fonts, attachment pages, template, release, the stored file and the handover to BH Versand. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const fx = require('./letter-fixtures');
const { PDFDocument } = require('pdf-lib');
const { startApp } = require('./helpers');
const { make, flat, save, release, me, records, one, closeDb } = require('./review-helpers');
const letter = require('../lib/letter');
const template = require('../lib/letter-template');
const pages = require('../lib/pdf-pages');
const epc = require('../lib/epc');
const { run } = require('../lib/db');

const skip = !fx.hasPdftotext && 'pdftotext fehlt';
let others; let app; let account;
const IBAN = 'DE02120300000000202051';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rejects = (p, status, pattern) => assert.rejects(p, (e) => e.status === status && pattern.test(e.message), `${status} ${pattern}`);
/** Every stream of a PDF unpacked, so that hidden leftovers are seen too. */
function everything(bytes) {
  const raw = bytes.toString('latin1'); let out = raw;
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) { try { out += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { /* not packed */ } }
  return out;
}
const hex = (s) => Buffer.from(s).toString('hex').toUpperCase();

before(async () => {
  others = await fx.startOthers();
  app = await startApp();
  account = make('bank_account', { valid_from: '2015-01-01', holder: 'Max Vermieter', label: 'Mietkonto', iban: IBAN, kind: 'current' }).number;
  fx.documents.D000001 = await fx.sharedPdf(['HAUSGELD-EIGENE', 'FREMDER-EIGENTUEMER', 'ANLAGE-DREI']);
  fx.documents.D000002 = await fx.sharedPdf(['NOTIERT'], { annotate: 0 });
});
after(async () => { await app.close(); await others.close(); closeDb(); });

/** A released statement of 2025 with owner and rent account. advance per month in cents decides between payment and credit. */
function released({ advance = 1000, owner = true, tenant = 'C000001', delivery, end = null, forwarding, items, repair } = {}) {
  const f = flat({ advance, end, items });
  if (tenant !== 'C000001') {
    const party = records.list('agreement_party', { agreement: f.agreement }).items[0];
    records.update('agreement_party', party.number, { contact_ref: tenant, contact_label: fx.contacts[tenant].name, version: party.version }, me);
  }
  if (delivery || forwarding) records.update('agreement', f.agreement, { ...(delivery ? { delivery } : {}), ...(forwarding ? { forwarding_address: forwarding } : {}), version: records.get('agreement', f.agreement).version }, me);
  if (owner) make('property_role', { unit: f.unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Max Vermieter', share_pct: 100 });
  make('account_assignment', { bank_account: account, unit: f.unit, purpose: 'rent' });
  if (repair) repair(f);
  const draft = save(f);
  release(draft);
  return { ...f, nk: draft.statement.number, version: records.get('utility_statement', draft.statement.number).version };
}
const releaseLetter = async (nk, more = {}) => {
  const { date: day, due_on: due, credit_mode: credit } = more;
  const seen = await letter.preview(nk, JSON.parse(JSON.stringify({ date: day, due_on: due, credit_mode: credit })), me);
  return letter.release(nk, { previous: null, check: seen.check, ...more }, me);
};

test('font: every letter a name can have, no missing glyph silently', { skip }, async () => {
  const { loadFonts } = require('../lib/pdf-font');
  const doc = await PDFDocument.create();
  const fonts = loadFonts(doc);
  const page = doc.addPage([595, 842]);
  const words = 'Łukasz Şimşek Größe Ağaoğlu Őry Čapek 1.234,56 €';
  fonts.regular.draw(page, words, { x: 50, y: 700, size: 11 });
  fonts.bold.draw(page, words, { x: 50, y: 650, size: 11 });
  assert.throws(() => fonts.regular.draw(page, 'Zeichen 漢', { x: 0, y: 0, size: 9 }), /Zeichen.*漢/);
  fonts.finish();
  const bytes = Buffer.from(await doc.save());
  assert.equal(fx.textOf(bytes).split(words).length, 3);
  assert.ok(bytes.length < 200_000, `fonts are subsetted (${bytes.length})`);
});

test('page selection: "1, 11-16"', () => {
  assert.deepEqual(pages.parsePages('1, 3-5', 6), [1, 3, 4, 5]);
  assert.deepEqual(pages.parsePages(' 2 ', 2), [2]);
  for (const bad of ['', '0', '7', '3-2', '1,,2', 'a', '1-99']) assert.throws(() => pages.parsePages(bad, 6), /Seiten/, bad);
});

test('attachment pages: nothing of the other pages comes along', { skip }, async () => {
  const out = await PDFDocument.create();
  await pages.append(out, fx.documents.D000001, [1], 'Beleg');
  const bytes = Buffer.from(await out.save({ useObjectStreams: false }));
  const raw = everything(bytes);
  assert.ok(raw.includes(hex('HAUSGELD-EIGENE')) || raw.includes('HAUSGELD-EIGENE'));
  for (const other of ['FREMDER-EIGENTUEMER', 'ANLAGE-DREI']) assert.ok(!raw.includes(hex(other)) && !raw.includes(other), other);
  assert.doesNotMatch(raw, /\/Subtype\s*\/Image/, 'the image of page 3 stays behind');
  await assert.rejects(() => pages.append(out, fx.documents.D000002, [1], 'Beleg'), /Anmerkungen/);
});

test('template: default, own wording with placeholders, reset', () => {
  assert.match(template.get().texts.intro, /§556 BGB/);
  assert.deepEqual(template.get().changed, []);
  assert.throws(() => template.save({ texts: { closing: 'Gruß {nobody}' } }, me), /Platzhalter.*nobody/);
  assert.throws(() => template.save({ texts: { unknown: 'x' } }, me), /Unbekannt/);
  template.save({ texts: { closing: 'Herzliche Grüße' } }, me);
  assert.equal(template.get().texts.closing, 'Herzliche Grüße');
  assert.deepEqual(template.get().changed, ['closing']);
  template.save({ reset: ['closing'] }, me);
  assert.equal(template.get().texts.closing, 'Viele Grüße');
});

test('EPC code: the format of BH Finanzen', () => {
  const p = { payee: 'Max Vermieter', iban: IBAN, amount_cents: 148911, reference: 'NK-Abr. vom 22.12.2026', bic: '' };
  assert.equal(epc.payload(p), 'BCD\n002\n1\nSCT\n\nMax Vermieter\nDE02120300000000202051\nEUR1489.11\n\n\nNK-Abr. vom 22.12.2026');
});

test('preview: watermark, nothing stored; problems are named', { skip }, async () => {
  const r = released({ owner: false });
  const view = await letter.preview(r.nk, {}, me);
  assert.match(fx.textOf(view.bytes, false).replace(/\s/g, ''), /ENTWURF/);
  assert.match(view.problems.join(' '), /Vermieter/);
  assert.equal(one('SELECT count(*) AS n FROM utility_letter').n, 0);
  await rejects(releaseLetter(r.nk), 409, /Vermieter/);
});

test('letter with a back payment: content of the stored statement, QR, address field, stored once', { skip }, async () => {
  const r = released();
  const out = await releaseLetter(r.nk, { date: '2026-12-22' });
  const stored = letter.file(r.nk);
  assert.equal(sha(stored.bytes), out.letter.sha256);
  const text = fx.textOf(stored.bytes);
  const nk = records.get('utility_statement', r.nk);
  const result = `${(nk.result_cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`;
  for (const part of ['Sehr geehrte Frau Mustermann,', 'Max Vermieter, Beispielweg 7, 14057 Berlin', 'Erika Mustermann', 'Betriebskostenabrechnung 01.01.2025 - 31.12.2025', 'Berlin, 22.12.2026',
    `Nachzahlung in Höhe von ${result}`, 'bis zum 31.01.2027', 'DE02 1203 0000 0000 2020 51', 'NK-Abr. vom 22.12.2026', 'überweisen Sie den Nachzahlungsbetrag', 'Seite 1 von 2', 'Seite 2 von 2', 'Abrechnung der einzelnen Kostenpositionen', 'Wasser', 'Grundsteuer', 'Ihre Nachzahlung']) {
    assert.ok(text.includes(part), `fehlt: ${part}\n${text}`);
  }
  assert.doesNotMatch(fx.textOf(stored.bytes, false).replace(/\s/g, ''), /ENTWURF/);
  assert.doesNotMatch(text, /Schätzung|Reparaturkosten|bitte mit den tatsächlichen/);
  assert.ok((everything(stored.bytes).match(/^f$/gm) || []).length > 200, 'the GiroCode is drawn as filled squares');
  // window field: return line above 50 mm, 50 to 67 mm empty for the code of a registered letter, recipient from 67 to 90 mm (Matti 22.12.2026)
  const { execFileSync } = require('child_process');
  const file = path.join(fx.dir, 'a.pdf'); fs.writeFileSync(file, stored.bytes);
  const xml = execFileSync('pdftotext', ['-bbox', '-f', '1', '-l', '1', file, '-'], { encoding: 'utf8' });
  // the first „Erika“ is in the header line: take the one below it
  const word = [...xml.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>Erika<\/word>/g)].find((m) => m[2] / 72 * 25.4 > 40);
  assert.ok(Math.abs(word[1] / 72 * 25.4 - 25) < 1.5 && word[2] / 72 * 25.4 > 67 && word[2] / 72 * 25.4 < 70, `${word[1]} ${word[2]}`);
  const inWindow = [...xml.matchAll(/yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)"/g)].map((m) => [m[1] / 72 * 25.4, m[2] / 72 * 25.4]);
  assert.deepEqual(inWindow.filter(([top, bottom]) => bottom > 50 && top < 67), [], 'the zone of the registered code stays empty');
  // later changes never touch the stored file
  records.update('agreement', r.agreement, { forwarding_address: 'Neue Gasse 1, 20095 Hamburg', version: records.get('agreement', r.agreement).version }, me);
  template.save({ texts: { closing: 'Anders' } }, me);
  assert.equal(sha(letter.file(r.nk).bytes), out.letter.sha256);
  template.save({ reset: true }, me);
  assert.throws(() => run('UPDATE utility_letter SET sha256 = ? WHERE number = ?', 'x', out.letter.number), /FROZEN/);
  assert.throws(() => run('DELETE FROM utility_letter WHERE number = ?', out.letter.number), /FROZEN/);
  await rejects(releaseLetter(r.nk), 409, /inzwischen/);
  fs.writeFileSync(path.join(fx.dir, 'letters', `${out.letter.sha256}.pdf`), '%PDF-anders');
  assert.throws(() => letter.file(r.nk), (e) => e.status === 409 && /verändert/.test(e.message));
});

test('credit: payout or set off against arrears, no payment block', { skip }, async () => {
  const r = released({ advance: 30000, tenant: 'C000002' });
  const paid = fx.textOf((await letter.preview(r.nk, {}, me)).bytes);
  for (const part of ['Guten Tag Łukasz Şimşek,', 'ein Guthaben in Höhe von', 'auf Ihr uns bekanntes Konto', 'Ihr Guthaben:']) assert.ok(paid.includes(part), part);
  assert.doesNotMatch(paid, /IBAN|Verwendungszweck/);
  const set = fx.textOf((await letter.preview(r.nk, { credit_mode: 'offset' }, me)).bytes);
  assert.match(set, /verrechnen das Guthaben mit Ihrem bestehenden Mietrückstand/);
});

test('moved out: the new address; without one the letter is not released', { skip }, async () => {
  const gone = released({ end: '2025-09-30', forwarding: 'c/o Beispiel, Neue Gasse 1, 20095 Hamburg' });
  const text = fx.textOf((await letter.preview(gone.nk, {}, me)).bytes);
  assert.match(text, /c\/o Beispiel/); assert.match(text, /20095 Hamburg/); assert.match(text, /01\.01\.2025\s+-\s+30\.09\.2025/);
  const lost = released({ end: '2025-09-30', tenant: 'C000002' });
  assert.match((await letter.preview(lost.nk, {}, me)).problems.join(' '), /Anschrift/);
});

test('attachments: suggestion, chosen pages, inside the letter file, limit of 4 MB', { skip }, async () => {
  const r = released();
  const cs = records.list('cost_statement', { unit: r.unit }).items[0];
  records.update('cost_statement', cs.number, { document_ref: 'D000001', version: cs.version }, me);
  assert.deepEqual(letter.status(r.nk).suggestions, [], 'the owners’ statement shows more than the tenant pays: not proposed');
  records.update('cost_statement', cs.number, { source: 'meter', version: cs.version + 1 }, me);
  assert.deepEqual(letter.status(r.nk).suggestions.map((s) => [s.document_ref, s.label]), [['D000001', 'Heizkostenabrechnung 2025']]);
  assert.throws(() => letter.setAttachments(r.nk, { attachments: [{ document_ref: 'D000001', pages: 'x', label: 'a' }] }, me), /Seiten/);
  letter.setAttachments(r.nk, { attachments: [{ document_ref: 'D000001', pages: '1', label: 'Hausgeld-Einzelabrechnung 2025' }] }, me);
  // nothing to tick for the pages (26.12.5); a page loaded before that still sends the field, which is ignored
  const out = await releaseLetter(r.nk, { confirm_pages_checked: false });
  assert.equal(out.letter.pages, 3);
  const text = fx.textOf(letter.file(r.nk).bytes);
  assert.match(text, /Anlage:\s*\n\s*\+\+ Hausgeld-Einzelabrechnung 2025/);
  assert.match(text, /HAUSGELD-EIGENE/); assert.doesNotMatch(text, /FREMDER/);
  // 5 MB of attachment
  const big = await PDFDocument.create();
  const page = big.addPage([595, 842]);
  const noise = crypto.randomBytes(5 * 1024 * 1024);
  const stream = big.context.register(big.context.stream(noise));
  page.node.set(require('pdf-lib').PDFName.of('Contents'), stream);
  fx.documents.D000003 = Buffer.from(await big.save());
  const r2 = released();
  letter.setAttachments(r2.nk, { attachments: [{ document_ref: 'D000003', pages: '1', label: 'Zu groß' }] }, me);
  await rejects(releaseLetter(r2.nk), 409, /4 MB|nicht lesbar/);
});

test('hand over: exactly the stored PDF, once; ways of the agreement; a new version updates the same shipment', { skip }, async () => {
  const r = released({ delivery: 'email' });
  await rejects(letter.handOver(r.nk, {}, me), 409, /Brief freigeben/);
  const first = await releaseLetter(r.nk);
  const posts = fx.state.posts;
  const out = await letter.handOver(r.nk, { version: r.version }, me);
  assert.equal(out.duplicate, false);
  const s = fx.shipments.find((x) => x.number === out.shipment);
  assert.equal(sha(Buffer.from(s.files[0].base64, 'base64')), first.letter.sha256);
  assert.equal(s.files.length, 1);
  assert.deepEqual([s.registered, s.tenant], ['none', 'Erika Mustermann']);
  assert.deepEqual([s.email_on, s.post_on, s.external_key, s.kind, s.period_from, s.period_to], [true, false, `properties:${r.nk}`, 'Nebenkostenabrechnung', '2025-01-01', '2025-12-31']);
  assert.equal(s.recipients[0].contact, 'C000001'); assert.equal(s.recipients[0].email, 'erika@beispiel.de');
  assert.ok(s.amount_cents > 0); assert.match(s.due_on, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(s.body, /Sehr geehrte Frau Mustermann/);
  const again = await letter.handOver(r.nk, {}, me);
  assert.deepEqual([again.duplicate, again.shipment, fx.state.posts], [true, out.shipment, posts + 1]);
  assert.equal(records.get('utility_statement', r.nk).dispatch_ref, out.shipment);
  const second = await releaseLetter(r.nk, { previous: first.letter.number, date: '2026-12-01' });
  assert.equal(second.letter.revision, 2);
  const updated = await letter.handOver(r.nk, {}, me);
  assert.deepEqual([updated.shipment, fx.state.posts, fx.state.patches], [out.shipment, posts + 1, 1]);
  assert.equal(sha(Buffer.from(s.files[0].base64, 'base64')), second.letter.sha256);

  const post = released({ delivery: 'post' });
  await releaseLetter(post.nk);
  const { shipment } = await letter.handOver(post.nk, {}, me);
  const p = fx.shipments.find((x) => x.number === shipment);
  assert.deepEqual([p.email_on, p.post_on, p.registered], [undefined, true, 'einwurf']); // e-mail is left to BH Versand
});

test('all open letters of a year at once; a storno is never handed over', { skip }, async () => {
  const a = released(); const b = released(); const c = released(); const old = released();
  await releaseLetter(a.nk); await releaseLetter(c.nk); await releaseLetter(old.nk);
  const corrected = save(old, { correct: 1, paid_override_cents: 5000 });
  release(corrected);
  const { cancel } = require('../lib/utility');
  cancel(c.nk, { version: c.version, reason: 'Fehler' }, me);
  const out = await letter.handOverYear({ year: 2025 }, me);
  assert.ok(out.handed_over.some((x) => x.statement === a.nk));
  assert.ok(out.open.some((x) => x.statement === b.nk && /Brief/.test(x.reason)));
  assert.ok(!out.handed_over.some((x) => x.statement === c.nk));
  await rejects(letter.handOver(c.nk, {}, me), 409, /storniert|neuere/i);
  // the replaced version has a letter and is still never handed over; its correction waits for its own letter
  await rejects(letter.handOver(old.nk, {}, me), 409, /neuere Fassung/);
  assert.ok(!fx.shipments.some((s) => s.external_key.includes(old.nk) || s.external_key.includes(c.nk)));
  assert.ok(out.open.some((x) => x.statement === corrected.statement.number));
  assert.deepEqual(fx.state.other, [], 'only shipments are created and changed, nothing is sent or reviewed');
});

test('repair costs stand apart, their invoice is suggested as attachment', { skip }, async () => {
  const r = released({ repair: (f) => {
    run(`INSERT INTO repair_decision (number, agreement, unit, cost_ref, decision, rating, hint, description, done_on, amount_cents, document_ref, created_by, created_at, updated_by, updated_at)
      SELECT 'RD-' || a.id, a.id, u.id, 'R-' || a.id, 'accepted', 'risk', 'INTERN-GEHEIM', 'Dichtung erneuert', '2025-06-03', 10520, 'D000001', 'x', 'x', 'x', 'x' FROM agreement a, unit u WHERE a.number = ? AND u.number = ?`, f.agreement, f.unit);
  } });
  assert.ok(letter.status(r.nk).suggestions.some((s) => s.document_ref === 'D000001' && /Rechnung/.test(s.label)));
  const text = fx.textOf((await letter.preview(r.nk, {}, me)).bytes);
  for (const part of ['Reparaturkosten (keine Betriebskosten, gesonderte Position)', 'Dichtung erneuert', '105,20 €', 'Gesamtbetrag']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /INTERN-GEHEIM|Kleinreparaturklausel/);
});

test('long statements break onto further pages with the table head again', { skip }, async () => {
  const known = require('../lib/model/masters').COST_TYPES.filter((c) => c[3] && !c[4] && c[0] !== 'property_tax').map((c) => c[0]);
  const items = Array.from({ length: 45 }, (_, i) => ({ cost_type: known[i % known.length], amount_cents: 1000 + i, total_cents: 100000, key_share: 66, key_total: 1000, allocation_key: 'mea' }));
  const r = released({ items });
  const bytes = (await letter.preview(r.nk, {}, me)).bytes;
  const text = fx.textOf(bytes);
  assert.ok(text.split('Kostenposition ').length >= 3);
  assert.match(text, /Seite 3 von [34]/);
});

test('routes: release only in the browser; the PDF with its own guard', { skip }, async () => {
  const { ROUTES, PERSON_ROUTES } = require('../routes/table');
  assert.ok(PERSON_ROUTES.some(([m, p]) => m === 'post' && p === '/statements/:ref/letter'));
  assert.ok(!ROUTES.some(([m, p]) => m === 'post' && p === '/statements/:ref/letter'));
  const r = released();
  const admin = { as: me.email, role: 'admin' };
  const url = `/api/statements/${r.nk}/letter`;
  assert.equal((await app.call(`/api/external/statements/${r.nk}/letter`, { method: 'POST', headers: { 'x-act-as-secret': 'k'.repeat(40), 'x-act-as-email': me.email, 'x-act-as-role': 'admin' }, body: { previous: null } })).status, 404);
  const preview = await app.call(`${url}-preview.pdf`, admin);
  assert.equal(preview.status, 200); assert.equal(preview.headers.get('content-type'), 'application/pdf');
  assert.match(preview.headers.get('content-disposition'), /^inline;/, 'the embedded preview must not be downloaded');
  assert.equal(preview.headers.get('x-letter-check'), (await (await app.call(`${url}-check`, admin)).json()).check, 'the hash of exactly this file');
  assert.equal((await app.call(`${url}.pdf`, admin)).status, 404);
  assert.equal((await app.call(`${url}.pdf`, {})).status, 401);
  const { check } = await (await app.call(`${url}-check`, admin)).json();
  const done = await app.call(url, { ...admin, method: 'POST', body: { previous: null, check } });
  assert.equal(done.status, 200);
  const file = await app.call(`${url}.pdf`, admin);
  assert.match(file.headers.get('content-disposition'), /^inline;/);
  assert.equal(sha(Buffer.from(await file.arrayBuffer())), (await done.json()).letter.sha256);
  const sample = await app.call('/api/letter-template/preview.pdf', { ...admin, method: 'POST', body: { texts: { closing: 'Probe' } } });
  assert.match(fx.textOf(Buffer.from(await sample.arrayBuffer())), /Probe/);
});
