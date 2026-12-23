'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf } = require('../schema');

module.exports = tool('addAction', 'POST', '/cases/:ref/tasks', 'Add something the person has to do in a case. kind mail: a Gmail draft (draft_id from google gmail.createDraft of the same person), sent only by their click; link: open url; todo: tick off.',
  { number, title: str('What, short, in German.'), kind: oneOf(['todo', 'mail', 'link']), detail: str('How, one or two sentences.'), due_on: str('YYYY-MM-DD'), draft_id: str(), url: str('https://…') }, ['number', 'title']);
