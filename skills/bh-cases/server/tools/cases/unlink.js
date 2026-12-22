'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, linkKinds } = require('../schema');

module.exports = tool('unlink', 'DELETE', '/cases/:ref/links', 'Remove a link of a case.', { number, kind: oneOf(linkKinds, 'Kind of the link.'), ref: str('Ref as shown on the case.') }, ['number', 'kind', 'ref']);
