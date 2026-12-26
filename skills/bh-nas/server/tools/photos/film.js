const { guarded } = require('../../lib/dsm.js');
const { start } = require('../../lib/film-deliver.js');
module.exports = { name: 'film', description: 'Builds the memory film of a picture show and hands the storyboard to the Beamer. Deliver its pictures and clips with film_step. Returns only numbers.',
  inputSchema: { type: 'object', required: ['show'], properties: { show: { type: 'string', description: 'Id of the picture show from photoshows_list' } } },
  handler: guarded(async ({ show }) => start(String(show))) };
