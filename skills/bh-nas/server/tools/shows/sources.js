const { guarded } = require('../../lib/dsm.js');
const { sources } = require('../../lib/photo-shows.js');
const { choices } = require('../../lib/photo-music.js');
module.exports = { name: 'sources', description: 'What an own picture show can be made of: found events and albums with id, name, date and number of pictures, plus the music to choose from. Call before save.',
  inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Only entries whose name, place or year contains all of these words' }, kind: { type: 'string', enum: ['shooting', 'ski', 'summer', 'christmas', 'travel', 'album'] } } },
  handler: guarded(async ({ search = '', kind }) => {
    const words = String(search).toLowerCase().split(/\s+/).filter(Boolean);
    const parts = sources().filter((s) => (!kind || s.kind === kind) && words.every((w) => `${s.label} ${s.when}`.toLowerCase().includes(w)));
    return { parts, music: choices() };
  }) };
