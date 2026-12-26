const { guarded } = require('../../../../bh-nas/server/lib/dsm.js');
const { overview, facesOfPerson } = require('../../lib/people-review.js');
module.exports = { name: 'people_list', description: 'For the people page only (admin): named persons, open questions and unnamed groups as numbers and face ids; with person, that person\'s faces.',
  inputSchema: { type: 'object', properties: { person: { type: 'number' }, offset: { type: 'number' } } },
  handler: guarded(async (args) => (args.person === undefined ? overview() : facesOfPerson(args))) };
