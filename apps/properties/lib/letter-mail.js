'use strict';
/**
 * The e-mail that goes with a statement letter: the one source for subject and text (lib/letter-data.compose → mail).
 * The text carries the markup of lib/mail-markup.js; BH Versand sends it formatted.
 */
const { euro, date, ibanGroups } = require('./format');
const { fill } = require('./letter-template');

const SUBJECT_MAX = 200;
const strong = (text) => `**${text}**`;
const plain = (text) => String(text || '').replaceAll('**', '');

/** The result in the words of the letter; `values` decides whether the amounts are bold. */
function outcomeOf(f, texts, values, repairsCents, total) {
  const t = (key) => fill(texts[key], values);
  const out = [];
  if (!f.repairs_only) out.push(t(f.result_cents > 0 ? 'result_payment' : f.result_cents < 0 ? 'result_credit' : 'result_even'));
  if (repairsCents !== null) out.push(f.repairs_only ? `Die Reparaturkosten betragen ${values.repairs}.` : t(total >= 0 ? 'repairs_sum' : 'repairs_credit'));
  return out;
}

/** What to pay and where to, or what becomes of a credit; '' when nothing is owed either way. */
function paymentBlock(f, texts, values, total) {
  if (total < 0) return `${strong(`Guthaben: ${euro(-total)}`)}\n${fill(texts[f.credit_mode === 'offset' ? 'credit_offset' : 'credit_payout'], values)}`;
  if (!total) return '';
  const account = f.account || { holder: '(Mietkonto fehlt)', iban: '', bic: '' };
  return ['Ihre Zahlung:', `- Betrag: ${strong(euro(total))}`, `- Zahlungsziel: ${strong(date(f.due_on))}`, `- Kontoinhaber: ${plain(account.holder)}`,
    `- IBAN: ${ibanGroups(account.iban)}`, account.bic && `- BIC: ${account.bic}`, `- Verwendungszweck: ${plain(fill(texts.payment_purpose, values))}`].filter(Boolean).join('\n');
}

/** A case number stands at the end of the subject, once (the rule of BH Versand, which keeps it as it is). */
function subjectOf(f, texts, values) {
  const subject = fill(texts.email_subject, values).replace(/\s+/g, ' ').trim();
  if (!/^V\d{6}$/.test(f.case_ref || '')) return subject.slice(0, SUBJECT_MAX);
  const suffix = ` [${f.case_ref}]`;
  return `${subject.replaceAll(`[${f.case_ref}]`, '').trim().slice(0, SUBJECT_MAX - suffix.length).trim()}${suffix}`;
}

function mailOf(f, texts, values, repairsCents, total) {
  const marked = { ...values, result: strong(values.result), total: strong(values.total), repairs: strong(values.repairs), due_date: strong(values.due_date),
    salutation: plain(values.salutation), landlord: plain(values.landlord), address: plain(values.address) };
  marked.summary = outcomeOf(f, texts, marked, repairsCents, total).join('\n');
  marked.payment = paymentBlock(f, texts, marked, total);
  // an own wording without {payment} still tells what to pay: behind the result, else at the end
  let wording = texts.email_body;
  if (!wording.includes('{payment}')) wording = wording.includes('{summary}') ? wording.replace('{summary}', '{summary}\n\n{payment}') : `${wording}\n\n{payment}`;
  return { subject: subjectOf(f, texts, values), body: fill(wording, marked).replace(/\n{3,}/g, '\n\n').trim(), format: 'markup' };
}

module.exports = { mailOf, outcomeOf };
