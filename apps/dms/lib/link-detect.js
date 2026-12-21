'use strict';
/**
 * References of a freshly read document (21.12.2026): the flats and persons the model named are looked up in the finance and contacts apps,
 * the contract by its number. Only a hit with a fixed id becomes a link; where just a name is known (no or several hits, app not reachable)
 * no link is made and the document gets an entry in `uncertain` ("unit", "contact"), so a person decides.
 */
const apps = require('./apps');
const links = require('./links');
const documents = require('./documents');

/** d = the created document, read = extract.read result, parent = the package this document is an extract of */
async function attach(user, d, read, { parent = null } = {}) {
  const unsure = new Set(d.uncertain);
  // a link that cannot be made (id of the wrong shape, e.g.) is no reason to lose the document: it is marked uncertain instead
  const put = (link, mark) => { try { links.add(d.id, link); return true; } catch { unsure.add(mark); return false; } };
  if (parent) { // an extract of a package belongs to the same property
    for (const l of links.list(parent.id).filter((x) => x.kind === 'unit' || x.kind === 'building')) put(l, 'unit');
    unsure.delete('unit');
  }
  for (const text of read.units || []) {
    const u = await apps.matchUnit(user, text).catch(() => null);
    if (!u?.unit_key || !put({ kind: 'unit', ref: u.unit_key, label: u.label || text }, 'unit')) unsure.add('unit');
  }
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
