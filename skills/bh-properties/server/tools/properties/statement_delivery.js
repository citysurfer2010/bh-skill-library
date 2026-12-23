'use strict';
const { tool } = require('../../lib/api');
const { number, int, str } = require('../schema');

module.exports = tool('statement_delivery', 'POST', '/statements/:ref/delivery',
  'Record how a released statement (NK-…) was sent and received; it is done once received.',
  { number, version: int('Version of the statement.'), sent_on: str('YYYY-MM-DD.'), sent_via: str('email | post | handover.'), received_on: str('Day it reached the tenant.'), document_ref: str('Proof in DMS.'), note: str('Internal note; the tenant never sees it.') }, ['number', 'version']);
