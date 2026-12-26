const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { undo } = require('../../lib/topic-review.js');
module.exports = { name: 'topic_undo', description: 'Takes back one choice made with topic_set.',
  inputSchema: { type: 'object', properties: { undo: { type: 'number' } }, required: ['undo'] },
  handler: guarded(async (args) => undo(args)) };
