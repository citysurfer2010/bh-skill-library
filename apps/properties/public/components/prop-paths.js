'use strict';
/**
 * The addresses of the records, in one place for the server (routes, redirects) and the page. Every address is written out
 * in English; the short paths of earlier versions are forwarded (server.js). Record numbers stay as they are.
 */
(() => {
  const BASE = '/properties';
  /** object → [path segment, list shown behind it] */
  const OBJECTS = { unit: ['units', 'units'], building: ['buildings', 'buildings'], property: ['properties', 'buildings'], agreement: ['agreements', 'agreements'],
    deposit: ['deposits', 'deposits'], contract: ['contracts', 'contracts'], bank_account: ['accounts', 'accounts'], meter: ['meters', 'units'], utility_statement: ['statements', 'statements'] };
  const href = (object, number) => `${BASE}/${OBJECTS[object][0]}/${number}`;
  /** A statement by its own number, or (not saved yet) by agreement and year. */
  const statement = (numberOrAgreement, year) => href('utility_statement', year ? `${numberOrAgreement}/${year}` : numberOrAgreement);
  /** path segment → [object, list] of the records shown in the side panel (the statement has its dialog). */
  const PANELS = Object.fromEntries(Object.entries(OBJECTS).filter(([object]) => object !== 'utility_statement').map(([object, [segment, list]]) => [segment, [object, list]]));
  /** short path of an earlier version → object of the number behind it; /p/ showed buildings (B-…) and properties (P-…) */
  const EARLIER = { u: () => 'unit', p: (number) => (/^P-/i.test(number) ? 'property' : 'building'), ra: () => 'agreement', kt: () => 'deposit', sc: () => 'contract', ba: () => 'bank_account', z: () => 'meter', nk: () => 'utility_statement' };

  const api = { BASE, href, statement, PANELS, EARLIER };
  if (typeof module !== 'undefined') module.exports = api; else window.PropPaths = api;
})();
