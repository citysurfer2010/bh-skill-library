const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { list, VIEWS } = require('../../lib/topic-review.js');
module.exports = { name: 'topic_list', description: 'For the review page: pictures of one view by month, as opaque ids with day and time. No paths, no places, no image data.',
  inputSchema: { type: 'object', properties: { view: { type: 'string', enum: VIEWS }, month: { type: 'string' }, offset: { type: 'number' } }, required: ['view'] },
  handler: guarded(async (args) => list(args)) };
