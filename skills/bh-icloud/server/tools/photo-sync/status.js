const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { counts, health } = require('../../lib/photo-sync.js');
module.exports = { name: 'status', description: 'Shows the progress of the iCloud photo upload as counts, whether Apple wants a new login and when the last upload was.', inputSchema: { type: 'object', properties: {} }, handler: guarded(async () => ({ ...counts(), ...health() })) };
