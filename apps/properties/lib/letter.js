'use strict';
/**
 * The letter of a released statement: chosen attachments, preview, release by a person (one PDF, stored with its SHA-256 and never
 * made again) and the handover of exactly that file to BH Versand. A change is a new version of the letter.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { run, nowIso, tx } = require('./db');
const apps = require('./apps');
const records = require('./records');
const events = require('./events');
const template = require('./letter-template');
const data = require('./letter-data');
const { render } = require('./letter-pdf');
const { parsePages } = require('./pdf-pages');
const { only, yes, validDay } = require('./values');
const { today } = require('./dates');
const { date } = require('./format');
const { fail } = require('./errors');
const { sha256, fileOf, lettersOf, attachmentsOf, statementOf, current, suggestions, status, file, sendInfo } = require('./letter-info');
const { handOver, handOverYear } = require('./letter-handover');

const MAX_BYTES = 4 * 1024 * 1024; // the limit of BH Versand per PDF
const MAX_ATTACHMENTS = 20;

/** input: { attachments: [{ document_ref, pages: "1, 11-16", label }] } in the order of the letter */
function setAttachments(ref, input, actor) {
  only(input, ['attachments']);
  if (!Array.isArray(input.attachments) || input.attachments.length > MAX_ATTACHMENTS) throw fail(`Anlagen als Liste (höchstens ${MAX_ATTACHMENTS})`);
  const list = input.attachments.map((a) => {
    only(a, ['document_ref', 'pages', 'label']);
    const document = String(a.document_ref || '').trim().toUpperCase();
    if (!/^D\d{6}$/.test(document)) throw fail('Anlage: Dokument wie D000001');
    const label = String(a.label || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!label) throw fail('Anlage: Bezeichnung fehlt');
    const chosen = String(a.pages || '').trim().slice(0, 200);
    if (chosen) parsePages(chosen); // empty: all pages
    return [document, chosen, label];
  });
  const row = statementOf(ref);
  tx(() => {
    run('DELETE FROM letter_attachment WHERE statement = ?', row.id);
    list.forEach(([document, chosen, label], i) => run('INSERT INTO letter_attachment (statement, position, document_ref, pages, label) VALUES (?, ?, ?, ?, ?)', row.id, i + 1, document, chosen, label));
    events.add('utility_statement', row.id, actor, { kind: 'change', field: 'attachments', next: list.map(([d, p]) => `${d} S. ${p}`).join('; ') });
  });
  return status(row.number);
}

function options(input) {
  const day = input.date || today();
  const dueOn = input.due_on || data.dueDefault(validDay(day) ? day : today());
  if (!validDay(day) || !validDay(dueOn)) throw fail('Datum als JJJJ-MM-TT, das es gibt');
  if (dueOn < day) throw fail('Das Zahlungsziel liegt vor dem Datum des Briefs');
  const creditMode = input.credit_mode || 'payout';
  if (!['payout', 'offset'].includes(creditMode)) throw fail('credit_mode ist payout oder offset');
  return { day, dueOn, creditMode };
}

/** → { content, files, problems } of a stored statement */
async function prepare(row, opts, user) {
  const { facts, problems, hints } = await data.facts(row, opts, user);
  const chosen = attachmentsOf(row.id);
  const content = data.compose({ ...facts, attached: chosen.length > 0 }, template.get().texts);
  if (!chosen.length && data.hasWegSum(facts)) hints.push('Die Einzelaufstellung zu „Betriebskosten laut WEG-Abrechnung“ fehlt: bitte als Anlage beifügen.');
  const files = [];
  content.attachments = [];
  for (const a of chosen) {
    try {
      const d = await apps.get('dms', `/documents/${a.document_ref}/file`, user, 90_000);
      const bytes = Buffer.from(String(d.base64 || ''), 'base64');
      files.push({ ...a, bytes });
      content.attachments.push({ ...a, source_sha256: sha256(bytes) });
    } catch (e) { problems.push(`${a.label} (${a.document_ref}): ${e.message}`); }
  }
  content.texts = template.get().texts;
  return { content, files, problems, hints };
}

/** What the person saw when checking: content, wording, attachments with their pages and the hashes of their files. */
const checkOf = (content) => sha256(Buffer.from(JSON.stringify(content)));

/** A look at the letter as it would be, with a watermark; nothing is stored. */
async function preview(ref, query, user) {
  only(query, ['date', 'due_on', 'credit_mode']);
  const row = statementOf(ref);
  const { content, files, problems, hints } = await prepare(row, options(query), user);
  const out = await render(content, files, { draft: true });
  return { bytes: out.bytes, pages: out.pages, problems: [...problems, ...out.problems], hints, recipient: content.recipient, check: checkOf(content), send: sendInfo(content),
    attachments: content.attachments.map(({ document_ref, pages, label }) => ({ document_ref, pages, label })) };
}

/** input: { previous: number of the letter seen or null, check: hash of the preview, confirm_pages_checked, date, due_on, credit_mode } — a person only */
async function release(ref, input, actor) {
  only(input, ['previous', 'check', 'confirm_pages_checked', 'date', 'due_on', 'credit_mode']);
  const row = current(ref);
  const stale = () => fail('Der Brief wurde inzwischen neu freigegeben. Bitte neu laden.', 409, { code: 'version' });
  if ((lettersOf(row.id)[0]?.number || null) !== (input.previous || null)) throw stale();
  if (attachmentsOf(row.id).length && !yes(input.confirm_pages_checked)) throw fail('Bitte bestätigen: Die Seiten der Anlagen sind auf Daten anderer Eigentümer geprüft', 409, { code: 'confirm_pages' });
  const { content, files, problems } = await prepare(row, options(input), actor);
  if (problems.length) throw fail(problems.join(' '), 409, { code: 'blocked' });
  if (!input.check) throw fail('Bitte den Brief vor der Freigabe prüfen.', 409, { code: 'check' });
  if (input.check !== checkOf(content)) throw fail('Seit der Prüfung hat sich etwas geändert (Abrechnung, Anlagen, Konto, Anschrift, Vorlage oder Datum). Bitte erneut prüfen.', 409, { code: 'check' });
  const { bytes, pages } = await render(content, files);
  if (bytes.length > MAX_BYTES) {
    const size = (n) => `${(n / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
    throw fail(`Der Brief ist mit Anlagen ${size(bytes.length)} groß, BH Versand nimmt höchstens 4 MB. Bitte weniger Seiten wählen oder die Anlagen kleiner ablegen (${files.map((f) => `${f.label}: Datei ${size(f.bytes.length)}`).join(', ')}).`, 409, { code: 'too_large' });
  }
  const sha = sha256(bytes);
  fs.mkdirSync(path.dirname(fileOf(sha)), { recursive: true });
  fs.writeFileSync(fileOf(sha), bytes);
  records.guarded(() => {
    const again = current(row.number);
    const known = lettersOf(row.id);
    if (again.version !== row.version || (known[0]?.number || null) !== (input.previous || null)) throw stale();
    const revision = (known[0]?.revision || 0) + 1;
    const id = Number(run('INSERT INTO utility_letter (statement, revision, sha256, size, pages, content, released_by, released_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      row.id, revision, sha, bytes.length, pages, JSON.stringify(content), actor.email, nowIso()).lastInsertRowid);
    const number = `NB-${String(id).padStart(4, '0')}`;
    run('UPDATE utility_letter SET number = ? WHERE id = ?', number, id);
    events.add('utility_statement', row.id, actor, { kind: 'change', field: 'letter', next: `${number} (${sha.slice(0, 12)})` });
  });
  return status(row.number);
}

/** The wording on an invented case, so that a change can be seen before it is saved. */
async function templatePreview(input) {
  only(input, ['texts']);
  const texts = { ...template.get().texts, ...template.checked(input.texts) };
  const day = today(); const year = Number(day.slice(0, 4)) - 1;
  const line = (kind, label, amount, more = {}) => ({ kind, label, amount_cents: amount, base_cents: amount, numerator: 365, denominator: 365, way: '', total_cents: null, allocation_key: null, key_share: null, key_total: null, ...more });
  const content = data.compose({
    period: { from: `${year}-01-01`, to: `${year}-12-31` }, usage: { from: `${year}-01-01`, to: `${year}-12-31` }, settled: ['operating', 'heating'], repairs_only: false, day, due_on: data.dueDefault(day), credit_mode: 'payout',
    result_cents: 12345, tenants: [{ name: 'Erika Mustermann', salutation: 'Frau', last_name: 'Mustermann' }], target: { extra: [], street: 'Musterstraße 3a', zip: '10115', city: 'Berlin' }, landlord: 'Max Beispiel',
    sender: 'Max Beispiel, Beispielweg 7, 10115 Berlin', place: 'Berlin', address: 'Musterstraße 3a, 10115 Berlin', zip: '10115', city: 'Berlin', street: 'Musterstraße 3a',
    account: { holder: 'Max Beispiel', iban: 'DE02120300000000202051', bic: '' },
    lines: [line('cost', 'Wasserversorgung', 48000, { total_cents: 960000, allocation_key: 'area', key_share: 50, key_total: 1000 }), line('tax', `Grundsteuer ${year}`, 24345), line('co2', 'CO2-Anteil Vermieter', -2000),
      line('prepayment', `Betriebskosten-Vorauszahlung 01.01.${year} bis 31.12.${year} (12 Monate)`, -58000, { base_cents: 4833 })],
  }, texts);
  return (await render(content, [], { draft: true })).bytes;
}

module.exports = { status, setAttachments, preview, release, file, handOver, handOverYear, templatePreview, suggestions, MAX_BYTES };
