'use strict';
/**
 * The folder inside a property folder (21.12.2026). The rules (which kind of document goes into which subfolder, how a flat is found)
 * live only in the Google skill (tools google_drive_filing_target / _filing_rules, BUSINESS_LOGIC.md „Immobilienordner in Drive“).
 * Here stays only what belongs to the DMS: which kind a document type of „Immobilien“ is, and the call.
 */
const gateway = require('./gateway');

/** document type (doc-types.js, Immobilien) → kind of the filing rules; unlisted types go to „sonstiges“ */
const DOC_KIND = { purchase_contract: 'notar', land_register: 'grundbuch', declaration_of_division: 'teilungserklaerung', rental_agreement: 'mieter', rental_amendment: 'mieter', rent_adjustment: 'mieter',
  termination: 'mieter', handover_protocol: 'mieter', meeting_invitation: 'etv_protokoll', meeting_minutes: 'etv_protokoll', hoa_statement: 'hausgeld', business_plan: 'hausgeld',
  operating_costs: 'hausgeld', heating_costs: 'hausgeld', property_tax_notice: 'grundsteuer', invoice: 'rechnung', quote: 'rechnung', correspondence: 'sonstiges' };
const kindOf = (docType) => DOC_KIND[docType] || 'sonstiges';

/** → { id, path, property: { key, label } } | { problem } ; kind = kindOf(doc_type), year = "2026". The person's roots are kept by the skill (google_drive_places). */
async function find(email, { property, kind, year, tenant, sub }) {
  if (!property) return { problem: 'Immobilie fehlt' };
  const r = JSON.parse(await gateway.callTool(email, 'google_drive_filing_target', { property, kind, year: year || undefined, tenant: tenant || undefined, sub: sub || undefined }));
  if (r.problem) return { problem: r.candidates?.length ? `${r.problem}: ${r.candidates.join('; ')}` : r.problem };
  return { id: r.id, path: r.path, property: r.property };
}

/** document type → subfolder of the tenancy folder in 06_Vermietung */
const TENANT_SUB = { rental_agreement: 'mietvertrag', rental_amendment: 'mietvertrag', rent_adjustment: 'mietvertrag', termination: 'mietvertrag', handover_protocol: 'übergabeprotokolle' };

/** The tenancy folder for a tenant's document: the one folder the names lead to; none, several or an unclear name: the folder 06_Vermietung as before. */
async function findTenancy(email, { property, docType, year, names }) {
  const base = await find(email, { property, kind: 'mieter', year });
  if (base.problem) return base;
  let hit = null;
  for (const tenant of names) {
    const r = await find(email, { property, kind: 'mieter', year, tenant, sub: TENANT_SUB[docType] });
    if (r.problem || (hit && r.id !== base.id && r.id !== hit.id)) return base;
    if (r.id !== base.id) hit = r;
  }
  return hit || base;
}

/** The person's property roots [{ id, label }] and replacing them. */
const roots = async (email) => JSON.parse(await gateway.callTool(email, 'google_drive_places', { action: 'get' })).roots;
const setRoots = async (email, list) => JSON.parse(await gateway.callTool(email, 'google_drive_places', { action: 'set', roots: list })).roots;

module.exports = { find, findTenancy, TENANT_SUB, kindOf, roots, setRoots };
