'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('comment', 'POST', '/cases/:ref/comments', 'Add a comment to the history of a case (cannot be changed later).', { number, text: str('The comment, in German.') }, ['number', 'text']);
