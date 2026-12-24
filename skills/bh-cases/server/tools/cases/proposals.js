'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('proposals', 'GET', '/proposals', 'Matters out of new mails and documents that need a case and have none: title, type, description, reason, sources. Nothing exists yet; your person decides (decideProposal).', {});
