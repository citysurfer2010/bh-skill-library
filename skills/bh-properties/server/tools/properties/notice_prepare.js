'use strict';
const { tool } = require('../../lib/api');
const { number, str, int } = require('../schema');

module.exports = tool('notice_prepare', 'GET', '/agreements/:ref/notice',
  'Before recording the notice of a tenancy (RA-…): suggested values, the letter found in DMS, next statutory end, hints and what saving will do. Changes nothing. state=1: only whether a notice is recorded and its cases.',
  { number, state: int('1 = only the state.'), terminated_by: str('tenant | landlord.'), received_on: str('YYYY-MM-DD.'), end_on: str('YYYY-MM-DD.'), letter_on: str('YYYY-MM-DD.'), document_ref: str('DMS number D….') }, ['number']);
