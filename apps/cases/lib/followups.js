'use strict';
/** "Folgevorgang" by button: a new main case with flat, tenant and a reference to where it comes from. */
const { tx } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const links = require('./links');
const cases = require('./cases');
const view = require('./view');

function create(ref, input, actor) {
  return tx(() => {
    const c = load(ref, actor);
    const wanted = types.get(c.type).extra.followups?.find((f) => f.type === input.type);
    const type = wanted && types.get(wanted.type);
    if (!type?.active) throw fail('Diesen Folgevorgang gibt es hier nicht');
    const own = links.list(c, actor);
    for (const l of own.filter((x) => x.kind === 'case')) {
      const other = load(l.ref, actor);
      if (other.type === type.key && !['done', 'cancelled'].includes(other.phase)) return { ...view.detail(other, actor), duplicate: true };
    }
    const values = JSON.parse(c.fields);
    const fields = values.tenant && type.fields.some((f) => f.key === 'tenant' && f.kind === 'contact') && typeof values.tenant === 'object' ? { tenant: values.tenant } : {};
    const title = String(input.title || '').trim() || `${type.label}: ${c.title}`.slice(0, 200);
    return cases.create({
      type: type.key, title, fields, private: !!c.private, assignee_kind: c.assignee_kind, assignee_ref: c.assignee_ref, assignee_label: c.assignee_label,
      links: [...own.filter((l) => l.kind === 'unit').map((l) => ({ kind: 'unit', ref: l.ref, label: l.label })), { kind: 'case', ref: c.number }],
    }, actor);
  });
}

module.exports = { create };
