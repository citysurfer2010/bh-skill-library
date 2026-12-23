'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('actions', 'GET', '/actions', 'What your person has to do in all cases, the earliest first: kind (mail = send a draft, link, todo, assign, payment, date, next, plan), title, detail, due_on, case.', { q: str('words') });
