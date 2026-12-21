'use strict';
/**
 * The folder inside a property folder (21.12.2026). Same rules as Zottel's lib/property-folder.js and
 * skills/bh-google-workspace/BUSINESS_LOGIC.md („Immobilienordner in Drive“): levels found by keywords, the property by
 * street, number and flat (WE). Keep the KINDS in sync with Zottel; DOC_KIND says which kind a document type of „Immobilien“ goes to.
 */
const gateway = require('./gateway');

const FOLDER = 'application/vnd.google-apps.folder';
const KINDS = {
  rechnung: [['buchhaltung'], ['rechnung']], kontoauszug: [['buchhaltung'], ['kontoausz']], vertrag: [['buchhaltung'], ['vertr']],
  darlehen: [['finanzierung'], ['finanzierungsvertrag', 'darlehn', 'darlehen', 'vertr']], notar: [['notar'], ['kaufvertrag']], steuer: [['finanzamt', 'steuer']],
  weg: [['weg']], etv_protokoll: [['objektunterlagen'], ['eigentümerversammlung', 'etv']], hausgeld: [['objektunterlagen'], ['hausgeld', 'wirtschaftsplan']], wirtschaftsplan: [['objektunterlagen'], ['hausgeld', 'wirtschaftsplan']], betriebskosten: [['objektunterlagen'], ['hausgeld', 'wirtschaftsplan']],
  teilungserklaerung: [['objektunterlagen'], ['teilungserkl']], energieausweis: [['objektunterlagen'], ['energieausweis']], grundbuch: [['objektunterlagen'], ['grundbuch']],
  grundriss: [['objektunterlagen'], ['grundriss']], grundsteuer: [['objektunterlagen'], ['grundsteuer']], bilder: [['objektunterlagen'], ['bilder']],
  bewertung: [['objektunterlagen'], ['bewertung', 'marktwert']], mieter: [['vermietung']], nebenkosten: [['vermietung']], sanierung: [['sanierung']], sonstiges: [['sonstiges']],
};

/** document type (doc-types.js, Immobilien) → kind of folder inside the property folder */
const DOC_KIND = { purchase_contract: 'notar', land_register: 'grundbuch', declaration_of_division: 'teilungserklaerung', rental_agreement: 'mieter', rental_amendment: 'mieter', rent_adjustment: 'mieter',
  termination: 'mieter', handover_protocol: 'mieter', meeting_invitation: 'etv_protokoll', meeting_minutes: 'etv_protokoll', hoa_statement: 'hausgeld', business_plan: 'wirtschaftsplan',
  operating_costs: 'betriebskosten', property_tax_notice: 'grundsteuer', invoice: 'rechnung', quote: 'rechnung', correspondence: 'sonstiges' };
const kindOf = (docType) => DOC_KIND[docType] || 'sonstiges';

const plain = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/ß/g, 'ss').replace(/str\.(?=\s|,|$)/g, 'strasse').replace(/straße/g, 'strasse')
  .replace(/\b(wohnung|whg\.?|wohneinheit)\s*(nr\.?)?\s*(?=\d)/g, 'we ');
const label = (name) => plain(name).replace(/^[#\d_\s.-]+/, '');
const tokens = (s) => plain(s).split(/[^a-z0-9äöü]+/).filter((t) => t.length > 1 || /\d/.test(t));
const weOf = (s) => (plain(s).match(/\bwe\s*0*(\d+)/g) || []).map((w) => w.replace(/\D/g, '').replace(/^0+/, ''));

async function children(email, folderId) {
  const raw = await gateway.callTool(email, 'google_drive_list_folder', { folderId, format: 'json', pageSize: 200 });
  try { return (JSON.parse(raw).files || []).filter((f) => f.mimeType === FOLDER); } catch { throw new Error(String(raw).slice(0, 200)); }
}
const pick = (folders, words) => folders.find((f) => words.some((w) => label(f.name).includes(plain(w))));

function bestProperty(folders, query) {
  const want = tokens(query); const wantWe = weOf(query);
  const scored = folders.filter((f) => !f.name.startsWith('#')).map((f) => {
    const have = new Set(tokens(f.name)); const we = weOf(f.name);
    let score = want.filter((t) => have.has(t) || [...have].some((h) => h.length > 4 && t.length > 4 && (h.startsWith(t) || t.startsWith(h)))).length;
    if (wantWe.length && we.length) score += wantWe.some((w) => we.includes(w)) ? 2 : -3;
    return { f, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return { none: true };
  if (scored[1] && scored[1].score === scored[0].score) return { unclear: scored.filter((x) => x.score === scored[0].score).map((x) => x.f) };
  return { folder: scored[0].f };
}

/** → { id, path } | { problem } ; roots = [{ id }] of the person, kind = kindOf(doc_type), year = "2026". */
async function find(email, roots, { property, kind, year }) {
  if (!roots.length) return { problem: 'Keine Immobilien-Wurzelordner hinterlegt' };
  if (!property) return { problem: 'Immobilie fehlt' };
  const all = (await Promise.all(roots.map((r) => children(email, r.id)))).flat();
  const hit = bestProperty(all, property);
  if (hit.none) return { problem: `Keine Immobilie passt zu „${property}“` };
  if (hit.unclear) return { problem: `Mehrere Immobilien passen zu „${property}“: ${hit.unclear.map((f) => f.name).join('; ')}` };
  const trail = [hit.folder];
  for (const words of KINDS[kind] || KINDS.sonstiges) {
    const next = pick(await children(email, trail.at(-1).id), words);
    if (!next) break;
    trail.push(next);
  }
  if (year) { const y = (await children(email, trail.at(-1).id)).find((f) => f.name.trim() === String(year)); if (y) trail.push(y); }
  return { id: trail.at(-1).id, path: trail.map((f) => f.name).join(' / '), property: { key: hit.folder.id, label: hit.folder.name } };
}

module.exports = { find, bestProperty, weOf, kindOf, KINDS };
