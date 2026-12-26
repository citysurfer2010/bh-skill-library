const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { thumb } = require('../../lib/topic-thumb.js');
module.exports = { name: 'topic_thumb', description: 'For the review page only: the preview (JPEG, base64) of one picture, small or with large up to about 1600 px. Never use it in a conversation.',
  inputSchema: { type: 'object', properties: { id: { type: 'string' }, large: { type: 'boolean' } }, required: ['id'] },
  handler: guarded(thumb) };
