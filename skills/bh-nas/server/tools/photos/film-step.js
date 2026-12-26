const { guarded } = require('../../lib/dsm.js');
const { step } = require('../../lib/film-deliver.js');
module.exports = { name: 'film_step', description: 'Delivers the next picture, clip or music of the running film to the BH Home. The data never appears in the result.',
  inputSchema: { type: 'object', required: ['film'], properties: { film: { type: 'string', description: 'Id returned by film' } } },
  handler: guarded(async ({ film }) => step(String(film))) };
