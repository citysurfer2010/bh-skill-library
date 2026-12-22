'use strict';
/**
 * The papers behind a statement, read only: which receipt says what, the files themselves and the page counts of the enclosures.
 * Only documents that hang on the agreement and period (cost statements, their items, property tax notices, accepted repairs)
 * are handed out; everything else is a 404.
 */
const { PDFDocument } = require('pdf-lib');
const { all } = require('./db');
const apps = require('./apps');
const { gather, addressee } = require('./utility-data');
const { partsOf } = require('./utility-items');
const { periodOf } = require('./utility');
const repairs = require('./repairs');
const { resolve } = require('./values');
const { overlap } = require('./dates');
const { parsePages } = require('./pdf-pages');
const { statementOf, lettersOf, attachmentsOf } = require('./letter-info');
const { ALLOCATION_KEYS, COST_TYPES } = require('./model/masters');
const { addedByHand } = require('./statement-items');
const { fail } = require('./errors');

const KINDS = { weg: 'Hausgeldabrechnung', meter: 'Heizkostenabrechnung', tax: 'Grundsteuer', own: 'Kostenbelege', item: 'Einzelbeleg' };
const ORDER = Object.keys(KINDS);

function noticesOf(units, period) {
  const marks = units.map(() => '?').join(', ') || 'NULL';
  return all(`SELECT unit, annual_cents, document_ref, valid_from AS "from", valid_to AS "to" FROM tax_notice WHERE unit IN (${marks}) AND archived_at IS NULL ORDER BY valid_from`, ...units.map((u) => u.unit))
    .filter((n) => overlap(period, { from: n.from, to: n.to }));
}

/** → [{ document_ref (null: none stored), kind, title, items, allocatable_cents, other_cents }] */
function group(data, notices) {
  const out = new Map();
  const receipt = (ref, kind, key = ref || `none:${kind}`) => {
    if (!out.has(key)) out.set(key, { document_ref: ref || null, kind, title: KINDS[kind], items: [], allocatable_cents: 0, other_cents: 0 });
    return out.get(key);
  };
  const unitNo = (id) => data.units.find((u) => u.unit === id)?.unit_no || '';
  const excluded = new Set(data.exclusions.map((x) => x.cost_type));
  for (const s of data.statements) Object.assign(receipt(s.document_ref, s.source), s.source === 'weg' ? { paper_sum_cents: s.paper_sum_cents, paper_note: s.paper_note } : {});
  for (const i of data.items) {
    const ref = i.document_ref || i.statement_ref;
    const own = data.statements.find((s) => s.document_ref === ref);
    const r = receipt(ref, own ? own.source : ref ? 'item' : i.source);
    const allocatable = !!i.allocatable && !excluded.has(i.cost_type);
    r.items.push({ label: i.label, unit: unitNo(i.unit), amount_cents: i.amount_cents, allocatable, number: i.number, version: i.version, cost_type: i.cost_type, heating: !!i.heating,
      type_allocatable: !!i.type_allocatable, excluded: excluded.has(i.cost_type), removable: addedByHand(i), paper_cents: i.paper_cents, total_cents: i.total_cents, allocation_key: i.allocation_key, key_share: i.key_share, key_total: i.key_total });
    r[allocatable ? 'allocatable_cents' : 'other_cents'] += i.amount_cents;
    if (addedByHand(i)) r.added_cents = (r.added_cents || 0) + i.amount_cents;
  }
  for (const n of notices) {
    const r = receipt(n.document_ref, 'tax');
    r.items.push({ label: 'Grundsteuer (Jahresbetrag)', unit: unitNo(n.unit), amount_cents: n.annual_cents, allocatable: true });
    r.allocatable_cents += n.annual_cents;
  }
  return [...out.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** Which receipt a line of the calculation comes from: found again by its label and the amount of the paper. */
function sourcesOf(data, notices, period) {
  const out = [];
  const add = (label, base, ref, heating, item = null) => out.push({ label, base_cents: base, document_ref: ref || null, heating: !!heating, item });
  for (const i of data.items) {
    const unit = data.units.find((u) => u.unit === i.unit);
    if (!unit) continue;
    // as entered and split into heating and hot water: the calculation uses one of both
    for (const part of [...partsOf(i, null, { heating: null, hot: null }, [], ''), ...partsOf(i, 'degree_days', { heating: null, hot: null }, [], '')]) {
      add(`${unit.label}: ${part.label}`, part.amount, i.document_ref || i.statement_ref, i.heating, i.number);
      if (part.co2) add(`${unit.label}: CO2-Anteil Vermieter (${part.label})`, -part.co2, i.document_ref || i.statement_ref, true, i.number);
    }
  }
  for (const n of notices) {
    const unit = data.units.find((u) => u.unit === n.unit);
    for (let year = Number(period.from.slice(0, 4)); unit && year <= Number(period.to.slice(0, 4)); year += 1) add(`${unit.label}: Grundsteuer ${year}`, n.annual_cents, n.document_ref, false);
  }
  return out;
}

function collect(ref, query) {
  const agreement = resolve('agreement', ref);
  const period = periodOf(query);
  const data = gather(agreement, period);
  const notices = noticesOf(data.units, period);
  return { agreement, period, data, notices };
}

/** Other tenants of these flats in the period: the lines hang on the flat, so a change counts for them as well. */
function neighbours(agreement, period, units) {
  const marks = units.map(() => '?').join(', ') || 'NULL';
  return all(`SELECT DISTINCT a.id, a.number, a.start_on AS "from", a.end_on AS "to" FROM agreement a JOIN agreement_unit au ON au.agreement = a.id AND au.archived_at IS NULL
    WHERE a.archived_at IS NULL AND a.id <> ? AND au.unit IN (${marks})`, agreement.id, ...units.map((u) => u.unit))
    .filter((a) => overlap(period, { from: a.from, to: a.to })).map((a) => addressee({ id: a.id, start_on: a.from, end_on: a.to }, period, units).tenant_names || a.number);
}

function receipts(ref, query) {
  const { agreement, period, data, notices } = collect(ref, query);
  // what a line added in step 1 can be; the property tax is only recorded as a notice
  const types = COST_TYPES.filter((t) => t[0] !== 'property_tax').map(([value, label, , allocatable]) => ({ value, label, allocatable: !!allocatable }));
  return { others: neighbours(agreement, period, data.units), receipts: group(data, notices), sources: sourcesOf(data, notices, period), keys: ALLOCATION_KEYS, types };
}

const bytesOf = async (document, user) => Buffer.from(String((await apps.get('dms', `/documents/${document}/file`, user, 90_000)).base64 || ''), 'base64');
const typeOf = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : 'application/pdf');

/** The file of one receipt of this agreement and period. */
async function file(ref, query, user) {
  const { agreement, period, data, notices } = collect(ref, query);
  const document = String(query.document || '').toUpperCase();
  const known = new Set([...group(data, notices).map((r) => r.document_ref),
    ...[false, true].flatMap((only) => repairs.lines(agreement, period, only).map((l) => l.document_ref))].filter(Boolean));
  if (!known.has(document)) throw fail('Dieser Beleg gehört nicht zu dieser Abrechnung', 404);
  const bytes = await bytesOf(document, user);
  return { bytes, type: typeOf(bytes), name: `${document}.${typeOf(bytes).split('/')[1]}` };
}

/** Pages of every enclosure (of the released letter, else as chosen now): in the document and in the letter. */
async function enclosures(ref, query, user) {
  const row = statementOf(ref);
  const released = query.released ? lettersOf(row.id)[0] : null;
  const list = released ? JSON.parse(released.content).attachments : attachmentsOf(row.id);
  const items = [];
  for (const a of list) {
    try {
      const total = (await PDFDocument.load(await bytesOf(a.document_ref, user), { ignoreEncryption: true })).getPageCount();
      items.push({ document_ref: a.document_ref, total, count: a.pages ? parsePages(a.pages, total).length : total });
    } catch (e) { items.push({ document_ref: a.document_ref, error: e.message }); }
  }
  return { items };
}

module.exports = { receipts, file, enclosures };
