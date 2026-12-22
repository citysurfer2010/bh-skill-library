'use strict';
/**
 * What is not filed on its own (21.12.2026): a file that probably holds a further statement (split.js), and the statements of a rented flat
 * when it is not clear where they belong (they feed the Nebenkostenabrechnung): the Heiz- and Betriebskosten of exactly one flat; what the
 * WEG sends (Hausgeld, Wirtschaftsplan, Protokoll) of one flat or, when it is about the whole house, of one building. A person can still
 * file them on the page.
 */
const links = require('./links');
const pdfWork = require('./pdf-work');

const ANNUAL = new Set(['hoa_statement', 'heating_costs', 'operating_costs', 'business_plan']);
const HOUSE = new Set(['hoa_statement', 'business_plan', 'meeting_minutes']);
const DOUBT = 'Enthält vermutlich auch:';

/** d = the stored document → why it waits for a person, '' when it may be filed */
function reviewReason(d) {
  const doubt = (d.hints || []).find(isMachineHint);
  if (doubt) return doubt;
  if (d.main_cat !== 'immobilien' || !(ANNUAL.has(d.doc_type) || HOUSE.has(d.doc_type))) return '';
  const linked = links.list(d.id); const count = (kind) => linked.filter((l) => l.kind === kind).length;
  const clear = !d.uncertain.includes('unit') && (count('unit') === 1 || (HOUSE.has(d.doc_type) && !count('unit') && count('building') === 1));
  return clear ? '' : 'Wohnung fehlt oder ist nicht eindeutig';
}

/** A hint the reading itself sets: it is made again when the document is read again */
const isMachineHint = (h) => h.startsWith(DOUBT) || h.startsWith('Text unvollständig') || h === pdfWork.BROKEN;

/** Yearly statements need their period: missing dates are marked for checking */
const unsurePeriod = (fields) => (ANNUAL.has(fields.doc_type) ? ['period_from', 'period_to'].filter((k) => !fields[k]) : []);

module.exports = { reviewReason, unsurePeriod, isMachineHint, ANNUAL, DOUBT };
