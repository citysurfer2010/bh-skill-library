'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('decideProposal', 'POST', '/proposals/:id', 'Decide about a suggestion (proposals, or an action with "proposal"): accept true creates the case with its mails and documents (or links the document); with case they go to that existing case instead; false forgets it, reopen true takes a refusal back. Only when your person said so.', { id: { type: 'number' }, accept: { type: 'boolean' }, case: str('existing case, V000001'), reopen: { type: 'boolean' } }, ['id']);
