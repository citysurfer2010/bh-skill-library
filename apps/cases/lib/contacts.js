'use strict';
/** The contact behind a case field (e.g. the company doing a repair). The data lives in BH Kontakte. */
const { getDb } = require('./db');
const { fail } = require('./errors');
const { visibleSql } = require('./access');
const apps = require('./apps');

/** In how many cases the person can see this contact appears, in a field or as issuer of a cost. */
function casesOf(ref, viewer) {
  const vis = visibleSql(viewer, 'c.');
  return getDb().prepare(`SELECT count(*) AS n FROM cases c WHERE ${vis.sql} AND (c.fields LIKE ? OR EXISTS (SELECT 1 FROM case_costs k WHERE k.case_id = c.id AND k.issuer_ref = ?))`)
    .get(...vis.args, `%"ref":"${ref}"%`, ref).n;
}

async function info(ref, user) {
  if (!/^C\d{6}$/.test(String(ref))) throw fail('Kontaktnummer wie C000001');
  const c = await apps.get('contacts', `/contacts/${ref}`, user);
  return { ref, name: c.name, phone: c.phone || c.mobile || '', email: c.email || '', cases: casesOf(ref, user) };
}

async function create(input, user) {
  const name = String(input.name || '').trim().slice(0, 160);
  if (!name) throw fail('Name fehlt');
  const c = await apps.call('contacts', 'POST', '/contacts', user, {
    type: input.type === 'person' ? 'person' : 'company', name, phone: String(input.phone || '').trim(), email: String(input.email || '').trim(), roles: input.type === 'person' ? [] : ['craftsman'],
  });
  return { ref: c.number, name: c.name };
}

module.exports = { info, create };
