'use strict';
/** How and when a released statement reached the tenant. */
const { present } = require('./present');
const records = require('./records');
const { resolve, only, parse } = require('./values');
const { write } = require('./lifecycle');
const { today } = require('./dates');
const { OBJECTS } = require('./model');
const { PAST_DEADLINE } = require('./utility-compute');
const { currentRelease } = require('./utility-data');
const { fail } = require('./errors');

const DELIVERY = { sent_on: 'sent_on', sent_via: 'sent_via', received_on: 'received_on', document_ref: 'delivery_document_ref', note: 'delivery_note' };

/** How and when a released statement reached the tenant; the only thing that may be added to it. It counts as done with its receipt. */
function delivery(ref, input, actor) {
  only(input, ['version', ...Object.keys(DELIVERY)]);
  return records.guarded(() => {
    const row = currentRelease(resolve('utility_statement', ref));
    if (Number(input.version) !== row.version) throw fail('Die Abrechnung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
    const changes = {};
    for (const [name, column] of Object.entries(DELIVERY)) if (input[name] !== undefined) changes[column] = parse(OBJECTS.utility_statement.fields[column], input[name]);
    const next = { ...row, ...changes };
    for (const day of [next.sent_on, next.received_on]) if (day && day > today()) throw fail('Versand und Zugang: nicht in der Zukunft');
    if (next.sent_on && next.received_on && next.received_on < next.sent_on) throw fail('Zugegangen am: nicht vor dem Versand');
    write(OBJECTS.utility_statement, row, changes, actor);
    const done = resolve('utility_statement', row.id);
    const out = present('utility_statement', done);
    return { ...out, warnings: out.late && done.result_cents > 0 ? [PAST_DEADLINE] : [] };
  });
}

module.exports = { delivery };
