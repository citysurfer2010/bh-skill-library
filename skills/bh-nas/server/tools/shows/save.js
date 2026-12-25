const { guarded } = require('../../lib/dsm.js');
const { store } = require('../../lib/photo-shows.js');
const { names } = require('../../lib/photo-music.js');
module.exports = { name: 'save', description: 'Puts together an own picture show from events and albums (ids from sources), or changes an own one (show). The pictures are chosen automatically and run in the order they were taken. It then appears on the Beamer and in the app.',
  inputSchema: { type: 'object', required: ['title', 'parts'], properties: { show: { type: 'string', description: 'Only to change an existing own show: its id from list' }, title: { type: 'string', description: 'German name of the show' }, parts: { type: 'array', items: { type: 'string' }, description: 'Ids from sources, always the complete list' }, per_part: { type: 'number', description: 'At most this many pictures per event or album, default 12' }, music: { type: 'string', enum: names(), description: 'Default relax' } } },
  handler: guarded(async (args) => store(args)) };
