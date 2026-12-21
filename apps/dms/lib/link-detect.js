'use strict';
/**
 * References of a freshly read document (21.12.2026): the flats and persons the model named are looked up in the finance and contacts apps,
 * the contract by its number. Only a hit with a fixed id becomes a link; where just a name is known (no or several hits, app not reachable)
 * no link is made and the document gets an entry in `uncertain` ("unit", "contact"), so a person decides.
 * A flat the finance app does not find by its written address is matched loosely (place-match.js), only when unambiguous.
 */
const apps = require('./apps');
const links = require('./links');
const documents = require('./documents');
const propertyFolders = require('./property-folders');
const placeMatch = require('./place-match');

/** d = the created document, read = extract.read result, parent = the package this document is an extract of */
async function attach(user, d, read, { parent = null } = {}) {
  const unsure = new Set(d.uncertain);
  // a link that cannot be made (id of the wrong shape, e.g.) is no reason to lose the document: it is marked uncertain instead
  const put = (link, mark) => { try { links.add(d.id, link); return true; } catch { unsure.add(mark); return false; } };
  let units = null; // the flats of the finance app, asked once and only when needed
  /** The flat (or, with several own flats in one house, the building) a text names → linked? */
  const locate = async (text, loose = false) => {
    const u = await apps.matchUnit(user, text).catch(() => null);
    if (u?.unit_key) return put({ kind: 'unit', ref: u.unit_key, label: u.label || text }, 'unit');
    units ||= await apps.units(user).catch(() => []);
    const hit = placeMatch.match(units, text, { loose });
    if (hit?.unsure) { unsure.add('unit'); return false; }
    if (hit?.unit) return put({ kind: 'unit', ref: hit.unit.unit_key, label: hit.unit.label }, 'unit');
    if (!hit) return false;
    const folder = await propertyFolders.find(user.email, { property: hit.building, kind: 'sonstiges' }).catch(() => null); // the building is its property folder, if there is exactly one
    return !!folder?.property?.key && put({ kind: 'building', ref: folder.property.key, label: hit.building }, 'unit');
  };
  let own = 0;
  for (const text of read.units || []) if (await locate(text)) own += 1; else unsure.add('unit');
  if (parent && !own) { // an extract of a package that names no flat of its own belongs to the property of the whole
    for (const l of links.list(parent.id).filter((x) => x.kind === 'unit' || x.kind === 'building')) put(l, 'unit');
    if (!read.units?.length) unsure.delete('unit');
  }
  // only when the content names no property: the one of the mail subject or file name
  if (!parent && !read.units?.length && (!d.main_cat || d.main_cat === 'immobilien')) for (const text of read.hints || []) if (await locate(text, true)) break;
  if (d.main_cat === 'immobilien' && !links.list(d.id).some((l) => l.kind === 'unit' || l.kind === 'building')) unsure.add('unit');
  for (const name of read.persons || []) {
    const c = await apps.matchContact(user, { name }).catch(() => null);
    if (!c?.number || !put({ kind: 'contact', ref: c.number, label: c.name || name }, 'contact')) unsure.add('contact');
  }
  const contract = await apps.matchContract(user, d.contract_no).catch(() => null);
  if (contract?.number) put({ kind: 'contract', ref: contract.number, label: contract.title || '' }, 'contract');
  documents.update(d.id, { uncertain: [...unsure] });
  return documents.retitle(d.id) && documents.get(d.id);
}

module.exports = { attach };
