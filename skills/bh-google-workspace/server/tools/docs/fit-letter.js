'use strict';
const gapi = require('../../lib/gapi.js');
const { fit } = require('../../lib/letter-fit.js');

module.exports = {
  name: 'docs.fitLetter',
  description: 'Moves sender line and address of an existing letter (made with docs.createLetter) into the window for LetterXpress, so that the code of a registered letter covers nothing. Text, wording and link of the Doc stay as they are. Use it when a letter is refused because of the window.',
  inputSchema: { type: 'object', properties: { documentId: { type: 'string', description: 'Google Doc ID' } }, required: ['documentId'] },
  handler: async ({ documentId }) => {
    if (!documentId) return gapi.err('documentId fehlt.');
    const problem = await fit(gapi, documentId);
    return problem ? gapi.err(problem) : gapi.ok(`Anschrift sitzt jetzt im Fenster, der Text ist unverändert (${documentId})`);
  },
};
