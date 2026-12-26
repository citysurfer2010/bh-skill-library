const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { choose, VIEWS } = require('../../lib/topic-review.js');
module.exports = { name: 'topic_set', description: 'Sets the topic a person chose (private, work, paper) for pictures (ids from topic_list) or for one whole day of a view. Returns the number changed and an undo number.',
  inputSchema: { type: 'object', properties: { topic: { type: 'string', enum: ['private', 'work', 'paper'] }, ids: { type: 'array', items: { type: 'string' } }, day: { type: 'string' }, view: { type: 'string', enum: VIEWS } }, required: ['topic'] },
  handler: guarded(async (args) => choose(args)) };
