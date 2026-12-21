'use strict';
/** Creating contracts from approved suggestions (26.12.11): partner from the contacts app when it is there, then the usual create + assign. */
const contracts = require('./contracts');
const contactsClient = require('./contacts-client');
const suggest = require('./contract-suggest');
const { normalize } = require('./counterparty');

const sourceNote = (s) => ['Aus Vorschlag.', ...s.sources.map((x) => (x.type === 'bank' ? `Bank: ${x.count} Zahlungen, zuletzt ${x.last_on}` : `Steuererklärung ${x.year || ''}`.trim())), ...s.notes].join(' ');

/** The contact with this name, if exactly one exists (contacts unreachable → none, the contract keeps the name). */
async function partnerOf(user, name, withPartner) {
  try {
    const hits = (await contactsClient.partners(user, name)).filter((c) => normalize(c.name) === normalize(name));
    return hits.length === 1 ? await withPartner({ partner: hits[0].number }, user) : { partner_name: name };
  } catch { return { partner_name: name }; }
}

async function apply(keys, user, withPartner) {
  const all = suggest.list({ persons: true }).items; const created = []; const failed = [];
  for (const key of keys || []) {
    const s = all.find((x) => x.key === key);
    if (!s) { failed.push({ key, error: 'Vorschlag nicht mehr vorhanden' }); continue; }
    try {
      const c = contracts.create({ ...(await partnerOf(user, s.partner_name, withPartner)), title: `${s.partner_name} (${contracts.KINDS[s.kind]})`, kind: s.kind, interval: s.interval,
        amount_cents: s.amount_cents, start_on: s.start_on, account: s.account, unit_key: s.unit_key, contract_no: s.contract_no, note: sourceNote(s) }, user.email);
      created.push({ key, id: c.id, number: c.number, assigned: contracts.get(c.id).transactions.length });
    } catch (e) { failed.push({ key, error: e.message }); }
  }
  return { created, failed };
}

module.exports = { apply };
