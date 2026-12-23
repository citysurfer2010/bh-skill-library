'use strict';
const { tool } = require('../../lib/api');
const { number, str } = require('../schema');

module.exports = tool('decideMail', 'POST', '/cases/:ref/mails/:message', 'Decide about a suggested mail (state "suggested" in mails): accept true puts it to the case and writes its internal note, false forgets it. Ask the person when unsure.', { number, message: str('Message id from mails.'), accept: { type: 'boolean' } }, ['number', 'message', 'accept']);
