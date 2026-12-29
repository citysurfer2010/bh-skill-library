'use strict';
/** One finished PDF into the DMS, then linked to its case, tenancy and prepared file. */
const apps = require('./apps.js');
const drive = require('./drive.js');
const { signedName, berlin } = require('./names.js');

const MAX = 8 * 1024 * 1024; // limit of the DMS route
const TYPES = [[/nachtrag/i, 'rental_amendment'], [/kündigung|kuendigung/i, 'termination'], [/übergabe|uebergabe/i, 'handover_protocol'],
  [/mietanpassung|mieterhöhung|mieterhoehung/i, 'rent_adjustment'], [/mietvertrag/i, 'rental_agreement']];
const docType = (name) => TYPES.find(([p]) => p.test(name))?.[1] || 'correspondence';

/** key: the same document or mail attachment always gives the same key, so the DMS files it once. */
async function fileOne({ key, at, filename, bytes, target, unit, tenancy, prepared }) {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Der Anhang ist kein PDF');
  if (bytes.length > MAX) throw new Error('Größer als 8 MB, bitte von Hand ins DMS laden');
  const name = signedName(filename);
  const type = docType(prepared?.appProperties?.kind ? `${prepared.appProperties.kind} ${name}` : name);
  const out = await apps.dms('POST', '/documents/filed', { body: {
    key, base64: bytes.toString('base64'), title: name.replace(/\.pdf$/, ''),
    file_name: name.replace(/^\d{6}_/, ''), doc_date: berlin(at), main_cat: 'immobilien', doc_type: type,
    ...(unit?.key ? { unit: { ref: unit.key, label: unit.label } } : {}),
    ...(tenancy?.tenants ? { tenant: tenancy.tenants, recipient: { name: tenancy.tenants } } : {}),
  } });
  const notes = [`${out.duplicate ? 'war schon im DMS' : 'abgelegt'} als ${out.number}`];
  const step = async (label, fn) => { try { const n = await fn(); if (n) notes.push(n); } catch (e) { notes.push(`${label}: ${e.message}`); } };
  if (target.case) await step('Vorgang nicht verknüpft', async () => {
    await apps.cases('POST', `/cases/${target.case}/links`, { body: { kind: 'document', ref: out.number, label: name.replace(/\.pdf$/, '') } });
    return `mit ${target.case} verknüpft`;
  });
  if (target.tenancy) await step('Mietverhältnis nicht geändert', async () => {
    if (type !== 'rental_agreement') return `${target.tenancy}: kein Mietvertrag, „Vertrag (DMS)“ unverändert`;
    const a = await apps.properties('GET', `/records/agreement/${target.tenancy}`);
    if (a.document_ref) return `${target.tenancy}: Vertrag ${a.document_ref} steht schon, unverändert`;
    await apps.properties('PATCH', `/records/agreement/${target.tenancy}`, { body: { version: a.version, document_ref: out.number } });
    return `Vertrag bei ${target.tenancy} eingetragen`;
  });
  if (prepared) await step('Vormerkung nicht gesetzt', async () => { await drive.mark(prepared.id, { filed: out.number }); });
  return notes.join('; ');
}

module.exports = { fileOne, docType };
