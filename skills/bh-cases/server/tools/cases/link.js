'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, linkKinds } = require('../schema');

module.exports = tool('link', 'POST', '/cases/:ref/links', 'Link a case to a flat, building, contact, document, contract, payment, mail, Drive file, address or another case. Take ref from search_targets.', {
  number, kind: oneOf(linkKinds, 'What it is.'), ref: str('Exact ref.'), url: str('For mail, drive_file, url.'), label: str('Name shown.'),
}, ['number', 'kind']);
