'use strict';
/** The case number in texts that leave the app: once at the end of a subject, at the start of a payment reference. */
const one = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
const without = (text, number) => one(one(text).replace(new RegExp(`\\[\\s*${number}\\s*\\]|\\b${number}\\b`, 'g'), ' '));

/** "Kündigung Ihrer Wohnung [V000123]" */
const subjectFor = (text, number) => `${without(text, number).slice(0, 200 - number.length - 3).trim()} [${number}]`.trim();
/** "V000123 Title", at most the 140 characters of a transfer; the number always stays. */
const paymentReference = (number, text) => [...`${number} ${without(text, number)}`.trim()].slice(0, 140).join('');

module.exports = { subjectFor, paymentReference };
