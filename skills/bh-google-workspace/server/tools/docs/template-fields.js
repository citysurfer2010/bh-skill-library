'use strict';
const gapi = require('../../lib/gapi.js');
const { fieldsOf } = require('../../lib/doc-template.js');

module.exports = {
  name: 'docs.templateFields',
  description: 'Lists the placeholders {{Name}} of a template (Google Doc), so that docs.fillTemplate gets a value for each.',
  inputSchema: { type: 'object', properties: { documentId: { type: 'string' } }, required: ['documentId'] },
  handler: async ({ documentId }) => {
    const doc = await gapi.gapiJSON('GET', `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`);
    return doc.status === 200 ? gapi.okJson({ title: doc.data.title, fields: fieldsOf(doc.data) }) : gapi.apiErr('docs.templateFields', doc.status, doc.data);
  },
};
