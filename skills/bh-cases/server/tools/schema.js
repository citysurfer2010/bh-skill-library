'use strict';
/** Parameters shared by the tools. Zottel passes on 1500 characters of a schema: short texts, required names first. */
const str = (description) => ({ type: 'string', ...(description ? { description } : {}) });
const oneOf = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) });
const number = str('V000001');
const linkKinds = ['unit', 'building', 'contact', 'document', 'contract', 'payment', 'mail', 'drive_file', 'url', 'case'];

const assignee = oneOf(['me', 'zottel', 'agent', 'person', 'external'], 'who acts: me = your person, agent = developer');
const editable = {
  title: str(),
  due_on: str('YYYY-MM-DD, "" removes'),
  next_step: str(),
  priority: oneOf(['low', 'normal', 'high', 'urgent']),
  assignee_ref: str('person: e-mail from types'),
  assignee_label: str('person/external: name'),
  waiting_for: str(),
  remind_on: str('YYYY-MM-DD'),
  topic: str('topic or billing year'),
  description: str(),
  fields: { type: 'object', description: 'fields of the type (see types); money in cents' },
  private: { type: 'boolean' },
};

module.exports = { str, oneOf, number, linkKinds, assignee, editable };
