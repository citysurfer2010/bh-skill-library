const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { status } = require('../../lib/topic-review.js');
module.exports = { name: 'topic_status', description: 'Numbers of the topic classification: pictures per topic (private, work, paper, unsure), chosen by a person, still open.',
  inputSchema: { type: 'object', properties: {} },
  handler: guarded(async () => status()) };
