'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('followup', 'POST', '/cases/:ref/followups', 'Follow-up case (flat, tenant, reference taken over), e.g. handover after a termination; see followups of the case.', {
  number, type: str('type key'), title: str(),
}, ['number', 'type']);
