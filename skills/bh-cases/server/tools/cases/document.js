'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf } = require('../schema');

module.exports = tool('document', 'PUT', '/cases/:ref/documents', 'Tick a required document of a case or link its proof. The status does not change by itself; the case answers with a suggestion when all are there.', {
  number,
  item: str('Name of the required document, exactly as in the case.'),
  done: { type: 'boolean', description: 'Tick or untick (false also removes the proof).' },
  kind: oneOf(['document', 'drive_file', 'url', ''], 'Kind of proof; empty string removes it.'),
  ref: str('With document: DMS number D000001.'),
  url: str('With drive_file or url: the address.'),
  label: str('Name shown for the proof.'),
}, ['number', 'item']);
