const { guarded } = require('../../lib/dsm.js');
const { list } = require('../../lib/photo-shows.js');
module.exports = { name: 'list', description: 'Lists the picture shows: own ones, series over the years (family shootings, skiing, summer holidays, Christmas, trips) and single events found in the photos. Titles, dates, number of pictures and music only, never pictures. Play one with beamer_play_photos.',
  inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Only shows whose title, place or year contains all of these words' } } },
  handler: guarded(async ({ search = '' }) => { const words = String(search).toLowerCase().split(/\s+/).filter(Boolean); return list().filter((s) => { const t = `${s.label} ${s.when}`.toLowerCase(); return words.every((w) => t.includes(w)); }); }) };
