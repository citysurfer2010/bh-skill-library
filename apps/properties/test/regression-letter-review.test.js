'use strict';
/** Findings of the review of the chain statement → letter → BH Versand (22.12.2026). Invented data only. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const fx = require('./letter-fixtures');
const { flat, save, release, make, me, records, utility, one, closeDb } = require('./review-helpers');
const { getDb } = require('../lib/db');
const letter = require('../lib/letter');
const discard = require('../lib/letter-discard');
const { handOver, handOverYear } = require('../lib/letter-handover');
const { addressKey } = require('../lib/letter-checks');

let others; let account; const home = { ...fx.contacts.C000001 };
const IBAN = 'DE02120300000000202051';
const rejects = (p, status, pattern) => assert.rejects(p, (e) => e.status === status && pattern.test(e.message), `${status} ${pattern}`);
const newAccount = (iban, label) => make('bank_account', { valid_from: '2015-01-01', holder: 'Max Vermieter', label, iban, kind: 'current' }).number;

before(async () => {
  others = await fx.startOthers();
  account = newAccount(IBAN, 'Mietkonto');
  fx.documents.D000001 = await fx.sharedPdf(['AUFSTELLUNG']);
});
after(async () => { await others.close(); closeDb(); });

function released({ end = null, delivery, items, advance = 1000, prepare } = {}) {
  const f = flat({ advance, end, items });
  if (delivery) records.update('agreement', f.agreement, { delivery, version: records.get('agreement', f.agreement).version }, me);
  make('property_role', { unit: f.unit, role: 'owner', contact_ref: 'C000009', contact_label: 'Max Vermieter', share_pct: 100 });
  make('account_assignment', { bank_account: account, unit: f.unit, purpose: 'rent' });
  if (prepare) prepare(f);
  const draft = save(f);
  release(draft);
  return { ...f, warnings: draft.warnings || [], nk: draft.statement.number, street: one('SELECT house_no FROM building WHERE number = ?', f.building).house_no };
}
const check = (nk) => letter.preview(nk, {}, me);
const lettered = async (nk) => letter.release(nk, { previous: null, check: (await check(nk)).check }, me);
const versionOf = (nk) => records.get('utility_statement', nk).version;
const sent = (number) => fx.shipments.find((s) => s.number === number);
const movedTo = (patch) => Object.assign(fx.contacts.C000001, home, patch);

test('moved out without a new address: blocks by post, only a hint by e-mail alone', async () => {
  try {
    movedTo({ street: '', zip: '', city: '' });
    const byPost = released({ end: '2025-12-31', delivery: 'post' });
    assert.match((await check(byPost.nk)).problems.join(' '), /keine neue Anschrift/);
    const byMail = released({ end: '2025-12-31', delivery: 'email' });
    const seen = await check(byMail.nk);
    assert.deepEqual(seen.problems, []);
    assert.ok(seen.hints.includes('Neue Anschrift unbekannt, Versand nur per E-Mail'), seen.hints.join(' '));
    assert.ok(seen.recipient.includes(`Musterstraße ${byMail.street}`), 'the flat stands in the window');
    await lettered(byMail.nk);
    const out = await handOver(byMail.nk, {}, me);
    assert.equal(sent(out.shipment).recipients[0].street, '', 'no address to post to');
    movedTo({ street: '', zip: '', city: '', email: '' });
    const noMail = released({ end: '2025-12-31', delivery: 'email' });
    assert.match((await check(noMail.nk)).problems.join(' '), /keine neue Anschrift/);
  } finally { movedTo(); }
});

test('the flat written differently is no new address; a real one is shown; two different ones block', async () => {
  assert.equal(addressKey('Muster Str. 3 a', '10115'), addressKey('musterstraße 3a', '10115'));
  assert.equal(addressKey('Musterstrasse 3a', '10115'), addressKey('MUSTERSTR.3A', '10115'));
  assert.notEqual(addressKey('Strandweg 1', '10115'), addressKey('Strweg 1', '10115'));
  try {
    const r = released({ end: '2025-12-31' });
    movedTo({ street: `muster str. ${r.street}` });
    assert.match((await check(r.nk)).problems.join(' '), /keine neue Anschrift/);
    movedTo({ street: 'Neuer Weg 2', zip: '20095', city: 'Hamburg' });
    const seen = await check(r.nk);
    assert.deepEqual(seen.problems, []);
    assert.ok(seen.recipient.includes('Neuer Weg 2'));
    fx.contacts.C000002.street = 'Anderer Weg 5'; fx.contacts.C000002.zip = '50667'; fx.contacts.C000002.city = 'Köln';
    const two = released({ end: '2025-12-31', prepare: (f) => make('agreement_party', { agreement: f.agreement, role: 'tenant_co', contact_ref: 'C000002', contact_label: 'Łukasz Şimşek' }) });
    assert.match((await check(two.nk)).problems.join(' '), /verschiedene neue Anschriften/);
  } finally { movedTo(); Object.assign(fx.contacts.C000002, { street: '', zip: '', city: '' }); }
});

test('a name with a comma does not look like another tenant', async () => {
  try {
    movedTo({ name: 'Mustermann, Erika' });
    const r = released({ prepare: (f) => {
      const party = records.list('agreement_party', { agreement: f.agreement }).items[0];
      records.update('agreement_party', party.number, { contact_label: 'Mustermann, Erika', version: party.version }, me);
    } });
    assert.deepEqual((await check(r.nk)).problems, []);
  } finally { movedTo(); }
});

test('release needs the hash of the check: without it or after a change it says so', async () => {
  const r = released();
  await rejects(letter.release(r.nk, { previous: null }, me), 409, /vor der Freigabe prüfen/);
  const seen = await check(r.nk);
  await letter.setAttachments(r.nk, { attachments: [{ document_ref: 'D000001', pages: '', label: 'Aufstellung' }] }, me);
  await rejects(letter.release(r.nk, { previous: null, check: seen.check }, me), 409, /etwas geändert/);
  const again = await check(r.nk);
  const original = fx.documents.D000001;
  fx.documents.D000001 = await fx.sharedPdf(['AUSGETAUSCHT']);
  try { await rejects(letter.release(r.nk, { previous: null, check: again.check }, me), 409, /etwas geändert/); } finally { fx.documents.D000001 = original; }
  await lettered(r.nk);
});

test('start, end and way of settling changed after the release of the statement block the letter', async () => {
  const change = (r, patch) => records.update('agreement', r.agreement, { ...patch, version: records.get('agreement', r.agreement).version }, me);
  const shortened = released();
  change(shortened, { end_on: '2025-06-30' });
  assert.match((await check(shortened.nk)).problems.join(' '), /anders als bei der Freigabe/);
  const flatFee = released();
  change(flatFee, { heating_arrangement: 'flat_rate' });
  assert.match((await check(flatFee.nk)).problems.join(' '), /anders als bei der Freigabe/);
  const later = released();
  change(later, { end_on: '2026-10-31' });
  assert.doesNotMatch((await check(later.nk)).problems.join(' '), /anders als bei der Freigabe/, 'a later move-out leaves the period as it was');
});

test('two valid rent accounts: the letter names the one it takes', async () => {
  const r = released();
  assert.ok(!(await check(r.nk)).hints.some((h) => /Mietkonten/.test(h)));
  make('account_assignment', { bank_account: newAccount('DE89370400440532013000', 'Zweitkonto'), unit: r.unit, purpose: 'rent' });
  assert.match((await check(r.nk)).hints.join(' '), /Mehrere gültige Mietkonten: im Brief steht DE/);
});

test('delivery: post leaves e-mail to BH Versand; e-mail alone above the registered amount is noted', async () => {
  const post = released({ delivery: 'post' });
  await lettered(post.nk);
  const posted = sent((await handOver(post.nk, {}, me)).shipment);
  assert.deepEqual([posted.email_on, posted.post_on, posted.registered], [undefined, true, 'einwurf']);
  const mail = released({ delivery: 'email', items: [{ cost_type: 'water', amount_cents: 90000 }] });
  await lettered(mail.nk);
  const out = await handOver(mail.nk, {}, me);
  assert.deepEqual([sent(out.shipment).email_on, sent(out.shipment).post_on], [true, false]);
  assert.match(out.notes.join(' '), /Einschreiben/);
});

test('cancel discards the unsent shipment and says when it cannot', async () => {
  const unsent = released();
  await lettered(unsent.nk);
  const first = (await handOver(unsent.nk, {}, me)).shipment;
  const done = await discard.cancel(unsent.nk, { version: versionOf(unsent.nk), reason: 'Falscher Betrag' }, me);
  assert.equal(sent(first).status, 'Verworfen');
  assert.match(done.notes.join(' '), /verworfen/);
  const gone = released();
  await lettered(gone.nk);
  const second = (await handOver(gone.nk, {}, me)).shipment;
  sent(second).sent = true;
  const told = await discard.cancel(gone.nk, { version: versionOf(gone.nk), reason: 'Falscher Betrag' }, me);
  assert.match(told.notes.join(' '), new RegExp(`Achtung: .*${second}.*nicht mehr verwerfbar`));
});

test('the shipment of a corrected statement discards the one of the old version', async () => {
  const r = released();
  await lettered(r.nk);
  const old = (await handOver(r.nk, {}, me)).shipment;
  records.update('cost_item', records.list('cost_item', { cost_statement: r.statement }).items[0].number, { amount_cents: 48000, version: records.list('cost_item', { cost_statement: r.statement }).items[0].version }, me);
  const draft = save(r, { correct: true });
  release(draft);
  const next = draft.statement.number;
  assert.notEqual(next, r.nk);
  await lettered(next);
  const out = await handOver(next, {}, me);
  assert.notEqual(out.shipment, old);
  assert.equal(sent(old).status, 'Verworfen');
  assert.match(out.notes.join(' '), /verworfen/);
});

test('a shipment discarded in BH Versand is made anew, also by the handover of a year', async () => {
  const r = released();
  await lettered(r.nk);
  const first = (await handOver(r.nk, {}, me)).shipment;
  assert.equal((await handOver(r.nk, {}, me)).duplicate, true);
  sent(first).status = 'Verworfen';
  const second = (await handOver(r.nk, {}, me)).shipment;
  assert.notEqual(second, first);
  sent(second).status = 'Verworfen';
  const year = await handOverYear({ year: 2025 }, me);
  const mine = year.handed_over.find((x) => x.statement === r.nk);
  assert.ok(mine && mine.shipment !== second && mine.shipment !== first, JSON.stringify(year));
  assert.ok(!(await handOverYear({ year: 2025 }, me)).handed_over.some((x) => x.statement === r.nk));
});

test('a lump sum of the owners’ statement keeps the letter back; its allocatable items stand in the letter one by one', async () => {
  const lump = released({ items: [{ cost_type: 'weg_operating', amount_cents: 60000 }] });
  assert.match(lump.warnings.join(' '), /nur als eine Summe/);
  assert.match((await check(lump.nk)).problems.join(' '), /einzeln erfassen/);
  await assert.rejects(lettered(lump.nk), /einzeln erfassen/);
  const r = released({ items: [
    { cost_type: 'street_waste', title: 'Winterdienst', amount_cents: 2100, total_cents: 44952, allocation_key: 'area', key_share: 29.8, key_total: 637.9 },
    { cost_type: 'street_waste', title: 'Müllkosten', amount_cents: 8748, total_cents: 187265, allocation_key: 'area', key_share: 29.8, key_total: 637.9 },
    { cost_type: 'management_fee', title: 'Verwaltergebühr', amount_cents: 30000, allocatable: false }] });
  assert.ok(!r.warnings.some((w) => /Summe|Verteilerschlüssel/.test(w)), r.warnings.join(' '));
  const done = await lettered(r.nk);
  const { rows } = JSON.parse(one('SELECT content FROM utility_letter WHERE number = ?', done.letter.number).content).page.costs;
  assert.deepEqual(rows.find((x) => x[0] === 'Winterdienst').slice(1, 4), ['449,52 €', 'Wohnfläche: 29,8 von 637,9', '21,00 €']);
  assert.ok(rows.some((x) => x[0] === 'Müllkosten') && !JSON.stringify(rows).includes('Verwaltergebühr'), 'what the owner bears stays out');
  assert.ok(!letter.suggestions({ ...one('SELECT * FROM utility_statement WHERE number = ?', r.nk) }).some((x) => /Hausgeld/.test(x.label)), 'the owners’ statement is not proposed');
});

test('the new cost type arrives in an existing database at the start', () => {
  const find = () => getDb().prepare("SELECT label, betrkv_no, allocatable, heating FROM cost_types WHERE key = 'weg_operating'").get();
  const probe = require('node:sqlite').DatabaseSync;
  const file = require('../lib/config').DB_PATH;
  closeDb();
  const raw = new probe(file);
  raw.exec("PRAGMA foreign_keys = OFF; DELETE FROM cost_types WHERE key = 'weg_operating'");
  assert.equal(raw.prepare("SELECT count(*) AS n FROM cost_types WHERE key = 'weg_operating'").get().n, 0);
  raw.close();
  assert.deepEqual({ ...find() }, { label: 'Betriebskosten laut WEG-Abrechnung', betrkv_no: null, allocatable: 1, heating: 0 });
});

// the script lies outside the app: the release copies only the app folder and skips this one
const BACKUP = path.join(__dirname, '../../../platform/host/bh-backup.sh');
test('the nightly backup takes the released letters along', { skip: !fs.existsSync(BACKUP) && 'only in the whole repository' }, () => {
  const script = fs.readFileSync(BACKUP, 'utf8');
  assert.match(script, /^FOLDERS=\(.*\/srv\/bh-apps\/properties\/data\/letters\)/m);
});
