const { guarded } = require('../../lib/dsm.js');
const { prepare } = require('../../lib/film-prepare.js');
const { busy } = require('../../lib/film-deliver.js');
module.exports = { name: 'film_prepare', description: 'Night work: cuts one short clip that the memory films need. Returns only whether something was done.',
  inputSchema: { type: 'object', properties: {} },
  handler: guarded(async () => (busy() ? { paused: true } : prepare())) };
