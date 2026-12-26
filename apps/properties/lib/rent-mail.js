'use strict';
/**
 * The fixed wording of the reminder before a stage: the one source for preview and dispatch. Every number comes from the facts
 * (stored data), none from a model. Markup of lib/mail-markup.js; BH Versand sends it formatted.
 */
const { euro, date, ibanGroups } = require('./format');

const plain = (text) => String(text || '').replaceAll('**', '').replace(/\s+/g, ' ').trim();
const strong = (text) => `**${text}**`;
const NAMES = { cold_rent: 'Kaltmiete', parking: 'Stellplatzmiete', service_advance: 'Betriebskosten-Vorauszahlung', heating_advance: 'Heizkosten-Vorauszahlung', flat_fee: 'Pauschale', other: 'Zuschlagszahlung' };

/** f: { number, date, kinds (changed by a stage), amounts, salutation, unit_text, surnames, account: { holder, iban }, landlord } */
function compose(f) {
  const due = strong(date(f.date));
  const news = f.amounts.rows.filter((r) => f.kinds.includes(r.kind)).map((r) => `eine neue ${NAMES[r.kind]} von ${strong(euro(r.new_cents))}`);
  const list = f.amounts.rows.map((r) => `- ${r.label}: bisher ${euro(r.old_cents)}, neu ${euro(r.new_cents)}`);
  list.push(`- ${strong(`Gesamt monatlich: bisher ${euro(f.amounts.old_total_cents)}, neu ${euro(f.amounts.total_cents)}`)}`);
  const body = [
    plain(f.salutation),
    `laut Ihrem Mietvertrag (Staffelmiete) gilt ab dem ${due} ${news.join(' und ')} für ${plain(f.unit_text)}.`,
    'Ihre monatliche Zahlung im Überblick:',
    list.join('\n'),
    `Bitte passen Sie Ihren Dauerauftrag zum ${due} auf ${strong(euro(f.amounts.total_cents))} an.`,
    [`- Kontoinhaber: ${plain(f.account.holder)}`, `- IBAN: ${ibanGroups(f.account.iban)}`, `- Verwendungszweck: ${plain(`Miete ${f.unit_text}, ${f.surnames}`)}`].join('\n'),
    'Vielen Dank.',
    ['Mit freundlichen Grüßen', plain(f.landlord)].filter(Boolean).join('\n'),
  ].join('\n\n');
  return { subject: `Neue Miete ab ${date(f.date)} (Mietverhältnis ${f.number})`, body };
}

module.exports = { compose };
