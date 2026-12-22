'use strict';
/**
 * The cost lines of a draft statement: show or hide one, correct it, add one, remove one added here. Each change writes the
 * cost item (its history stays) and computes the draft anew in the same transaction. A released statement is never touched.
 */
const crypto = require('crypto');
const { one } = require('./db');
const { resolve, only, yes } = require('./values');
const records = require('./records');
const utility = require('./utility');
const { fail } = require('./errors');

const MARK = 'statement-item:';
const EDITABLE = ['title', 'amount_cents', 'total_cents', 'allocation_key', 'key_share', 'key_total'];
const addedByHand = (item) => String(item.external_key || '').startsWith(MARK);

function draftOf(ref, input) {
  const row = resolve('utility_statement', ref);
  if (row.archived_at) throw fail('Die Abrechnung ist archiviert', 409);
  if (row.status === 'released') throw fail('Die Abrechnung ist freigegeben und bleibt unverändert; für eine Änderung eine Korrektur erstellen', 409);
  if (row.repairs_only) throw fail('Diese Abrechnung enthält nur Reparaturkosten, keine Kostenzeilen', 409);
  if (Number(input?.version) !== row.version) throw fail('Der Entwurf wurde inzwischen geändert oder version fehlt. Bitte neu laden.', 409, { code: 'version' });
  return row;
}

/** Only a line of a flat of this tenancy and exactly this period belongs to the statement. */
function itemOf(row, ref) {
  const item = resolve('cost_item', ref);
  const own = !item.archived_at && one(`SELECT 1 FROM cost_statement s JOIN agreement_unit au ON au.unit = s.unit AND au.agreement = ? AND au.archived_at IS NULL
    WHERE s.id = ? AND s.archived_at IS NULL AND s.period_from = ? AND s.period_to = ?`, row.agreement, item.cost_statement, row.period_from, row.period_to);
  if (!own) throw fail('Diese Zeile gehört nicht zu dieser Abrechnung', 404);
  return item;
}

/** Computes the draft anew; what was typed for it (advances, readings, method) stays, as the stored draft is its base. */
function recompute(row, version, actor, repairs) {
  const agreement = one('SELECT number FROM agreement WHERE id = ?', row.agreement).number;
  return utility.saveDraft(agreement, { period_from: row.period_from, period_to: row.period_to, version: Number(version) }, actor, repairs);
}

function change(ref, itemRef, input, actor, repairs = null) {
  only(input, ['version', 'item_version', 'allocatable', ...EDITABLE]);
  return records.guarded(() => {
    const row = draftOf(ref, input);
    const item = itemOf(row, itemRef);
    const changes = Object.fromEntries(EDITABLE.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));
    if (input.allocatable !== undefined) {
      if (yes(input.allocatable) && one('SELECT 1 FROM cost_exclusion WHERE agreement = ? AND cost_type = ? AND archived_at IS NULL', row.agreement, item.cost_type)) throw fail('Laut Mietvertrag nicht umlagefähig', 409);
      changes.allocatable = yes(input.allocatable);
    }
    if (!Object.keys(changes).length) throw fail('Keine Änderung angegeben');
    records.update('cost_item', item.number, { ...changes, version: input.item_version }, actor);
    return recompute(row, input.version, actor, repairs);
  });
}

/** The statement of the flat takes the new line, else the own receipts; the main unit comes first. */
function add(ref, input, actor, repairs = null) {
  only(input, ['version', 'cost_type', 'note', ...EDITABLE]);
  return records.guarded(() => {
    const row = draftOf(ref, input);
    const target = one(`SELECT s.number FROM cost_statement s JOIN agreement_unit au ON au.unit = s.unit AND au.agreement = ? AND au.archived_at IS NULL
      WHERE s.archived_at IS NULL AND s.period_from = ? AND s.period_to = ? AND s.source IN ('weg', 'own') ORDER BY s.source = 'weg' DESC, au.id LIMIT 1`, row.agreement, row.period_from, row.period_to);
    if (!target) throw fail('Für diesen Zeitraum gibt es keine Hausgeldabrechnung und keine eigenen Belege. Bitte zuerst an der Einheit anlegen.', 409);
    const { version, ...fields } = input;
    records.create('cost_item', { ...fields, cost_statement: target.number, external_key: `${MARK}${crypto.randomUUID()}` }, actor);
    return recompute(row, version, actor, repairs);
  });
}

/** Lines that came from a paper stay and can only be hidden. */
function remove(ref, itemRef, input, actor, repairs = null) {
  only(input, ['version', 'item_version']);
  return records.guarded(() => {
    const row = draftOf(ref, input);
    const item = itemOf(row, itemRef);
    if (!addedByHand(item)) throw fail('Nur selbst hinzugefügte Zeilen lassen sich entfernen; andere bitte ausblenden', 409);
    records.archive('cost_item', item.number, { version: input.item_version }, actor);
    return recompute(row, input.version, actor, repairs);
  });
}

module.exports = { change, add, remove, addedByHand };
