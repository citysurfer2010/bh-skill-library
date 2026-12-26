const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { choose, ACTIONS } = require('../../lib/people-choose.js');
module.exports = { name: 'people_set', description: 'For the people page only (admin): names, confirms (name with person), rejects (no), removes, skips, merges, renames, hides, deletes persons, or takes the last choice back (undo).',
  inputSchema: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ACTIONS }, person: { type: 'number' }, name: { type: 'string' }, birth_year: { type: ['number', 'null'] }, group: { type: 'number' }, groups: { type: 'array', items: { type: 'number' } }, faces: { type: 'array', items: { type: 'number' } }, from: { type: 'number' }, into: { type: 'number' }, hidden: { type: 'boolean' }, undo: { type: 'number' } } },
  handler: guarded(async (args) => choose(args)) };
