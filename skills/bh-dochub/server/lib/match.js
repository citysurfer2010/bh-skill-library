'use strict';
/**
 * What a file name belongs to. "sure" only for a number in the name, or street with the house number right behind it that
 * fits exactly one tenancy together with the tenant's surname. An address alone is only a suggestion: the account also has
 * documents of owners' associations and business documents, and those must never be filed by guess.
 */
const { words } = require('./names.js');

const hasAll = (have, need) => need.length > 0 && need.every((w) => have.has(w));
const address = (street, houseNo) => (street && houseNo ? words(`${street} ${houseNo}`) : []);
/** The words of the address follow each other in the name, the house number right behind the street. */
const inOrder = (have, need) => need.length > 0 && have.some((w, i) => need.every((n, j) => have[i + j] === n));
const surnames = (tenants) => String(tenants || '').split(',').map((n) => words(n).at(-1)).filter(Boolean);

/** → { case?, tenancy?, unit?, sure: boolean, why } | null */
function match(name, data) {
  const list = words(name.replace(/^\d{6}_/, ''));
  const have = new Set(list);
  const caseNo = name.match(/(?<![a-z])V[- ]?(\d{6})(?!\d)/i);
  const raNo = name.match(/(?<![a-z])RA[- ]?(\d{4})(?!\d)/i);
  if (caseNo || raNo) {
    const c = caseNo && data.cases.find((x) => x.number === `V${caseNo[1]}`);
    const t = raNo && data.tenancies.find((x) => x.number === `RA-${raNo[1]}`);
    if (c || t) return { ...(c ? { case: c.number } : {}), ...(t ? { tenancy: t.number } : {}), sure: true, why: 'Nummer im Dateinamen' };
  }
  const street = (t) => String(t.address || '').split(',')[0];
  const here = data.tenancies.filter((t) => /\d/.test(street(t)) && inOrder(list, words(street(t))));
  const named = here.filter((t) => surnames(t.tenants).some((s) => have.has(s)));
  if (named.length === 1) return { tenancy: named[0].number, unit: named[0].units[0]?.number, sure: true, why: 'Anschrift und Mietername' };
  const flats = data.units.filter((u) => inOrder(list, address(u.street, u.house_no)));
  // suggestions
  if (named.length) return { tenancy: named[0].number, sure: false, why: `${named.length} Mietverhältnisse passen` };
  const tenant = data.tenancies.find((t) => surnames(t.tenants).some((s) => have.has(s)));
  if (tenant) return { tenancy: tenant.number, sure: false, why: 'nur der Nachname passt' };
  const c = data.cases.find((x) => words(x.title).filter((w) => w.length > 2).length >= 2 && hasAll(have, words(x.title).filter((w) => w.length > 2)));
  if (c) return { case: c.number, sure: false, why: 'Titel des Vorgangs passt' };
  if (flats.length) return { unit: flats[0].number, sure: false, why: flats.length === 1 ? 'nur die Anschrift passt' : 'mehrere Wohnungen an der Anschrift' };
  return null;
}

const describe = (m) => [m.case, m.tenancy, m.unit].filter(Boolean).join(', ');

module.exports = { match, describe };
