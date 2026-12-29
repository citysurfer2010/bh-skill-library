'use strict';
const { tool } = require('../../lib/api');
const { number, str, int } = require('../schema');

module.exports = tool('notice_record', 'POST', '/agreements/:ref/notice',
  'Record a notice („Kündigung erfassen“) in one step: tenancy, cases for notice, handover and re-letting, and a Gmail DRAFT of the confirmation (never sent). Use the values of notice_prepare and let the person confirm them and its hints. Calling again finishes missing steps.',
  { number, version: int('Version of the tenancy (notice_prepare).'), terminated_by: str('tenant | landlord.'), letter_on: str('Date of the letter, YYYY-MM-DD.'), received_on: str('Day it arrived, YYYY-MM-DD.'), end_on: str('Last day, YYYY-MM-DD.'), document_ref: str('DMS number D….'), language: str('de (default) | en, of the confirmation.') }, ['number']);
