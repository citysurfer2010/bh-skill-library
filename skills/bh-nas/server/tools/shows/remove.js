const { guarded } = require('../../lib/dsm.js');
const { remove, restore } = require('../../lib/photo-shows.js');
module.exports = { name: 'remove', description: 'Deletes an own picture show, or hides one that was found automatically (undo: true brings a hidden one back). Pictures are never deleted.',
  inputSchema: { type: 'object', required: ['show'], properties: { show: { type: 'string', description: 'Id from list' }, undo: { type: 'boolean' } } },
  handler: guarded(async ({ show, undo }) => (undo ? restore(String(show)) : remove(String(show)))) };
