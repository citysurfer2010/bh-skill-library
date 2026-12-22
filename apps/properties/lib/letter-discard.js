'use strict';
/**
 * Shipments of replaced or cancelled versions that were not sent yet are discarded in BH Versand, so that nobody sends an old
 * letter. What cannot be discarded is said plainly.
 */
const { all, one } = require('./db');
const apps = require('./apps');
const utility = require('./utility');
const { resolve } = require('./values');

/** Every shipment a series of versions (tenancy, period, kind) ever got: [{ statement, shipment }] */
const shipmentsOf = (row) => all(`SELECT DISTINCT x.statement, x.shipment FROM (
    SELECT id, number AS statement, dispatch_ref AS shipment FROM utility_statement
    UNION ALL SELECT s.id, s.number, l.shipment FROM utility_letter l JOIN utility_statement s ON s.id = l.statement
  ) x JOIN utility_statement v ON v.id = x.id
  WHERE x.shipment IS NOT NULL AND x.shipment <> '' AND v.agreement = ? AND v.period_from = ? AND v.period_to = ? AND v.repairs_only = ? ORDER BY x.shipment`,
row.agreement, row.period_from, row.period_to, row.repairs_only);

/** Discards all of them except `keep`. → notes for the person */
async function discardOld(row, keep, user) {
  const notes = [];
  for (const { statement, shipment } of shipmentsOf(row)) {
    if (shipment === keep) continue;
    try {
      const known = await apps.get('dispatch', `/shipments/${shipment}`, user);
      if (known.status === 'Verworfen') continue;
      await apps.post('dispatch', `/shipments/${shipment}/discard`, {}, user);
      notes.push(`Die frühere Sendung ${shipment} (${statement}) wurde in BH Versand verworfen.`);
    } catch (e) {
      notes.push(`Achtung: Die frühere Sendung ${shipment} (${statement}) ließ sich nicht verwerfen: ${e.message} Bitte in BH Versand prüfen, ob sie schon versendet ist.`);
    }
  }
  return notes;
}

/** Storno of a released statement, then the unsent shipments of its series are discarded. */
async function cancel(ref, input, user) {
  const out = utility.cancel(ref, input, user);
  const row = one('SELECT * FROM utility_statement WHERE id = ?', resolve('utility_statement', ref).id);
  return { ...out, notes: await discardOld(row, null, user) };
}

module.exports = { discardOld, cancel };
