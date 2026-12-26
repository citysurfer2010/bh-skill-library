const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { step } = require('../../lib/people-run.js');
module.exports = { name: 'index_step', description: 'Performs one small step of the local face index: reads one album, analyses one picture, sorts one picture into its topic or groups new faces into people. Returns only counts.',
  inputSchema: { type: 'object', properties: {} },
  handler: guarded(() => step()) };
