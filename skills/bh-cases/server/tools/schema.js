'use strict';
/** Parameters shared by the tools. Zottel passes on 1500 characters of a schema: short texts, required names first. */
const str = (description) => ({ type: 'string', ...(description ? { description } : {}) });
const oneOf = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) });
const number = str('V000001');
const id = { type: 'integer', description: 'cost row (listCosts)' };
const cents = { type: 'integer', description: 'cents' };
const linkKinds = ['unit', 'building', 'contact', 'document', 'contract', 'payment', 'mail', 'drive_file', 'url', 'case'];

const assignee = oneOf(['me', 'zottel', 'agent', 'person', 'external'], 'me = your person, agent = developer');
const editable = {
  title: str(),
  due_on: str('YYYY-MM-DD'),
  next_step: str(),
  priority: oneOf(['low', 'normal', 'high', 'urgent']),
  assignee_ref: str('e-mail'),
  assignee_label: str('name'),
  waiting_for: str(),
  remind_on: str('YYYY-MM-DD'),
  topic: str('or billing year'),
  subtype: str(),
  description: str(),
  fields: { type: 'object', description: 'see types; money in cents' },
  private: { type: 'boolean' },
};

const costFields = {
  description: str(), amount_cents: { type: 'integer', description: 'gross, a refund is negative' }, invoice_no: str(), invoice_on: str('YYYY-MM-DD'),
  issuer: { type: 'object', description: '{ref: C000001, label}' }, document_ref: str('proof D000001'), bearer: oneOf(['owner', 'tenant', 'hoa', 'insurance', 'open']),
  paid_by: oneOf(['owner', 'tenant', 'hoa', 'insurance', 'other']), paid_by_name: str(), account: str('see accounts'), allocate: oneOf(['yes', 'no', 'open'], 'pass on to the tenant'),
};

module.exports = { str, oneOf, number, id, cents, linkKinds, assignee, editable, costFields };
