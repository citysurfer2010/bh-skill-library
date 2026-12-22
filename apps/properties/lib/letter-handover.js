'use strict';
/** Hands exactly the released PDF to BH Versand. Only drafts are made there; a person checks and sends them. */
const { all, run, nowIso } = require('./db');
const apps = require('./apps');
const records = require('./records');
const { resolve, only } = require('./values');
const { write } = require('./lifecycle');
const { OBJECTS } = require('./model');
const { fail } = require('./errors');
const { current, lettersOf, file } = require('./letter-info');
const { discardOld } = require('./letter-discard');
const { euro } = require('./format');

/** From this amount BH Versand proposes registered mail on its own (its default threshold). */
const REGISTERED_ABOVE = 25_000;

/**
 * The way chosen at the tenancy. „email“ is a decision for e-mail alone. „post“ adds the letter and leaves e-mail to BH Versand
 * (on where there is an address). Without a choice BH Versand proposes both.
 */
const ways = (delivery) => (delivery === 'email' ? { email_on: true, post_on: false, registered: 'none' } : delivery === 'post' ? { post_on: true, registered: 'einwurf' } : {});

const discarded = (s) => s.status === 'Verworfen';

/** A shipment of its own key; a discarded one never comes back, so the next key is taken. */
async function create(shipment, key, revision, from, user) {
  const suffixes = ['', `:L${revision}`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((i) => `:L${revision}.${i}`)];
  for (const suffix of suffixes.slice(from)) {
    const out = await apps.post('dispatch', '/shipments', { ...shipment, external_key: `${key}${suffix}` }, user);
    if (!(out.duplicate && discarded(out))) return out;
  }
  throw fail('Zu dieser Abrechnung wurden zu viele Sendungen verworfen. Bitte in BH Versand prüfen.', 409);
}

/** input: { version (statement), letter (number seen) } · handing over twice makes no second shipment */
async function handOver(ref, input, user) {
  only(input, ['version', 'letter', 'document_ref']); // document_ref: older pages send it; the letter itself is the document
  const row = current(ref);
  const latest = lettersOf(row.id)[0];
  if (!latest) throw fail('Erst den Brief freigeben (PDF), dann an Versand übergeben', 409, { code: 'no_letter' });
  if (input.letter && input.letter !== latest.number) throw fail('Es gibt eine neuere Brieffassung. Bitte neu laden.', 409, { code: 'version' });
  // what BH Versand says now counts, not what was true when it was handed over
  const known = row.dispatch_ref ? await apps.get('dispatch', `/shipments/${row.dispatch_ref}`, user) : null;
  if (known && latest.shipment === row.dispatch_ref && !discarded(known)) {
    return { statement: row.number, shipment: row.dispatch_ref, letter: latest.number, duplicate: true, unchanged: true, notes: await discardOld(row, row.dispatch_ref, user) };
  }
  if (input.version !== undefined && Number(input.version) !== row.version) throw fail('Die Abrechnung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
  const { bytes, name, content } = file(row.number);
  const shipment = { title: `${content.mail.subject} (${row.number})`.slice(0, 200), subject: content.mail.subject.slice(0, 200), kind: 'Nebenkostenabrechnung', body: content.mail.body, amount_cents: content.amount_cents,
    due_on: content.due_on, period_from: row.period_from, period_to: row.period_to, tenant: content.mail.recipients.map((r) => r.name).join(', ').slice(0, 80), recipients: content.mail.recipients, attachments: [{ name, base64: bytes.toString('base64') }],
    context: content.agreement, unit_key: content.unit_key, ...(content.case_ref && /^V\d{6}$/.test(content.case_ref) ? { case_ref: content.case_ref } : {}), ...ways(content.delivery) };
  const update = (s) => apps.patch('dispatch', `/shipments/${s.number}`, { ...shipment, version: s.version }, user);

  let out;
  if (known && !discarded(known)) out = await update(known);
  else {
    out = await create(shipment, `properties:${row.number}`, latest.revision, known ? 1 : 0, user);
    if (out.duplicate && out.attachments?.[0] && out.attachments[0].sha256 !== latest.sha256) out = { ...(await update(out)), duplicate: true };
  }
  if (!out.number) throw fail('BH Versand antwortet nicht wie erwartet', 502);
  records.guarded(() => {
    if (row.dispatch_ref !== out.number) write(OBJECTS.utility_statement, resolve('utility_statement', row.id), { dispatch_ref: out.number }, user);
    run('UPDATE utility_letter SET shipment = ?, handed_over_at = ? WHERE id = ?', out.number, nowIso(), latest.id);
  });
  const notes = await discardOld(row, out.number, user);
  if (content.delivery === 'email' && content.mail.recipients.every((r) => !r.email)) notes.push('Versandweg ist E-Mail, aber kein Mieter hat eine E-Mail-Adresse: in BH Versand prüfen.');
  if (content.delivery === 'email' && content.amount_cents > REGISTERED_ABOVE) {
    notes.push(`Nachzahlung über ${euro(REGISTERED_ABOVE)}: Am Mietverhältnis ist nur E-Mail festgelegt. Für den Zugangsnachweis Post mit Einschreiben prüfen.`);
  }
  return { statement: row.number, shipment: out.number, letter: latest.number, duplicate: !!out.duplicate, notes };
}

/** Every released statement of a year that is not handed over yet; the shipments stay unsent. */
async function handOverYear(input, user) {
  only(input, ['year']);
  const year = String(input.year ?? '');
  if (!/^(19|20|21)\d{2}$/.test(year)) throw fail('year: Jahr vierstellig');
  const rows = all("SELECT number, tenant_names FROM utility_statement WHERE status = 'released' AND archived_at IS NULL AND cancel_reason IS NULL AND substr(period_to, 1, 4) = ? ORDER BY id", year);
  const handedOver = []; const open = [];
  for (const { number, tenant_names: tenant } of rows) {
    let row;
    try { row = current(number); } catch { continue; } // replaced by a newer version or cancelled
    const latest = lettersOf(row.id)[0];
    if (!latest) { open.push({ statement: number, tenant, reason: 'Brief noch nicht freigegeben' }); continue; }
    try {
      const { unchanged, ...out } = await handOver(number, {}, user);
      if (!unchanged) handedOver.push({ tenant, ...out });
      else if (out.notes.length) open.push({ statement: number, tenant, reason: out.notes.join(' ') });
    } catch (e) { if (!e.status) throw e; open.push({ statement: number, tenant, reason: e.message }); }
  }
  return { year: Number(year), handed_over: handedOver, open };
}

module.exports = { handOver, handOverYear };
