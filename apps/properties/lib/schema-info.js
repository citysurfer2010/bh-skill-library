'use strict';
/** What objects and fields there are, for the forms of the page and for the tools. */
const { OBJECTS } = require('./model');
const { all } = require('./db');
const { fail } = require('./errors');

const masters = () => Object.fromEntries(['unit_kinds', 'roles', 'contract_types', 'account_purposes', 'term_types', 'cost_types'].map((t) => [t, all(`SELECT * FROM ${t}`)]));

const describe = (o) => ({ label: o.label, readonly: !!o.readonly, exactly_one: o.exactlyOne || null, part_of: o.partOf || null,
  fields: Object.fromEntries(Object.entries(o.fields).map(([n, d]) => [n, { type: d.type, label: d.label, required: !!d.required, ref: d.ref, master: d.master, scope: d.scope, values: d.values, signed: d.signed, auto: d.auto, server: d.server }])) });

/** One object with the masters it uses; without a name everything (page) or only the names (brief, tools). */
function schema(object, brief = false) {
  if (object) {
    if (!Object.hasOwn(OBJECTS, object)) throw fail('Unbekanntes Objekt', 404);
    const used = Object.values(OBJECTS[object].fields).filter((d) => d.master).map((d) => d.master);
    return { objects: { [object]: describe(OBJECTS[object]) }, masters: Object.fromEntries(Object.entries(masters()).filter(([k]) => used.includes(k))) };
  }
  if (brief) return { objects: Object.fromEntries(Object.values(OBJECTS).map((o) => [o.key, o.label])), hint: 'Mit object=<name> die Felder eines Objekts abfragen.' };
  return { objects: Object.fromEntries(Object.values(OBJECTS).map((o) => [o.key, describe(o)])), masters: masters() };
}

module.exports = { schema, masters };
