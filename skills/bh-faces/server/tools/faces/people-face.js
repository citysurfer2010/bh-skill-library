const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { crop } = require('../../lib/people-review.js');
module.exports = { name: 'people_face', description: 'For the people page only: the small cut-out (JPEG, base64) of one face. Never use it in a conversation.',
  inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'number' } } },
  handler: guarded(async (args) => crop(args)) };
