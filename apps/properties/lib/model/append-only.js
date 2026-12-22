'use strict';
/**
 * Tables whose rows are written once and only countered (by a row that names them in `counter`): no change but the number
 * right after the insert, no delete, no replace, never archived.
 */
const trigger = (name, when, on, condition, message) => `CREATE TRIGGER IF NOT EXISTS ${name} ${when} ON ${on}${condition ? ` WHEN ${condition}` : ''} BEGIN SELECT RAISE(ABORT, '${message}'); END;`;

/** The same row by id, number or key of another app: INSERT OR REPLACE would swap it without an update. */
const sameRow = (other) => `${other}.number = NEW.number OR (${other}.created_by = NEW.created_by AND ${other}.external_key = NEW.external_key)`;

function appendOnly(table, object) {
  const columns = ['id', 'external_key', ...Object.keys(object.fields), 'archived_at', 'created_by', 'created_at', 'updated_by', 'updated_at', 'version'];
  const changed = columns.map((c) => `NEW."${c}" IS NOT OLD."${c}"`).join(' OR ');
  return [
    trigger(`${table}_live`, 'AFTER INSERT', table, 'NEW.archived_at IS NOT NULL', 'IMMUTABLE'),
    trigger(`${table}_frozen`, 'BEFORE UPDATE', table, `OLD.number IS NOT NULL OR ${changed} OR EXISTS (SELECT 1 FROM ${table} o WHERE o.id <> OLD.id AND o.number = NEW.number)`, 'IMMUTABLE'),
    trigger(`${table}_kept`, 'BEFORE DELETE', table, '', 'IMMUTABLE'),
    trigger(`${table}_no_replace`, 'BEFORE INSERT', table, `EXISTS (SELECT 1 FROM ${table} o WHERE o.id = NEW.id OR o.${object.counter} = NEW.${object.counter} OR ${sameRow('o')})`, 'IMMUTABLE'),
  ].join('\n');
}

module.exports = { appendOnly, trigger, sameRow };
