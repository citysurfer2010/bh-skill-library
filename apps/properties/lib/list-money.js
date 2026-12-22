'use strict';
/** Lists that ask another app: running payments (bookings of BH Finanzen) and repair costs (BH Vorgänge). */
const payments = require('./payments');
const repairs = require('./repairs');
const { today } = require('./dates');
const { fail } = require('./errors');

const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);

const running = {
  views: [['all', 'Alle', () => true], ['adjust', 'Anpassen', (r) => r.adjust], ['no_order', 'Ohne Auftrag', (r) => r.no_order], ['mismatch', 'Abweichung', (r) => r.mismatch]],
  load: (query, user) => payments.load(user),
  summary: (rows) => ({ month_cents: sum(rows, 'month_cents'), year_cents: sum(rows, 'year_cents') }),
  text: (r) => [r.number, r.label, r.payee_account, ...r.obligations.flatMap((o) => [o.number, o.unit, o.unit_no])].join(' '),
};

const clauseOpen = (r) => !r.billed && r.rating === 'risk';
const repairList = {
  params: ['year'],
  views: [['all', 'Alle', () => true], ['billable', 'Abrechenbar', (r) => !r.billed && !r.locked.length && r.rating !== 'not_proposed' && r.decision?.decision !== 'rejected'],
    ['unpaid', 'Zahlung offen', (r) => !r.billed && r.locked.includes('Zahlung durch uns nicht belegt')], ['check_clause', 'Klausel prüfen', clauseOpen],
    ['billed', 'Abgerechnet', (r) => !!r.billed], ['landlord', 'Trägt Vermieter', (r) => !r.billed && (r.decision?.decision === 'rejected' || r.rating === 'not_proposed')]],
  async load(query, user) {
    const year = query.year === undefined || query.year === '' ? Number(today().slice(0, 4)) : Number(query.year);
    if (!Number.isInteger(year) || year < 1900 || year > 2100) throw fail('year: Kalenderjahr');
    const { rows, failed } = await repairs.listRows(year, user);
    // never "no repairs" when they could not be read
    return { rows, year, checked: !failed.length, message: failed.length ? `Reparaturen konnten nicht geprüft werden (${failed.length} Mietverhältnisse): ${failed[0].message}` : '' };
  },
  text: (r) => [r.number, r.agreement, r.unit, r.unit_no, r.description, r.supplier_label].join(' '),
};

module.exports = { payments: running, repairs: repairList };
