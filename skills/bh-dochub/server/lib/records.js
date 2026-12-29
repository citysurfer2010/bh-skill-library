'use strict';
/** Flats, tenancies and cases of the person, as far as needed to say what a document belongs to. */
const apps = require('./apps.js');

const ALL = { limit: '2000' };

async function units() {
  const [u, b] = await Promise.all([apps.properties('GET', '/records/unit', { query: ALL }), apps.properties('GET', '/records/building', { query: ALL })]);
  return u.items.map((x) => {
    const house = b.items.find((h) => h.number === x.building) || {};
    return { number: x.number, unit_no: x.unit_no, key: x.finance_unit_key || '', street: house.street || '', house_no: house.house_no || '', label: `${house.street || ''} ${house.house_no || ''} ${x.unit_no || ''}`.trim() };
  });
}

async function tenancies() {
  return (await apps.properties('GET', '/lists/agreements', { query: { view: 'all', ...ALL } })).items;
}

const cases = async () => (await apps.cases('GET', '/cases', { query: { limit: '1000' } })).items;

/** Everything for matching; an app that does not answer is named, not silently treated as empty. */
async function all() {
  const problems = [];
  const safe = (label, p) => p.catch((e) => { problems.push(`${label}: ${e.message}`); return []; });
  const [u, t, c] = await Promise.all([safe('Wohnungen', units()), safe('Mietverhältnisse', tenancies()), safe('Vorgänge', cases())]);
  return { units: u, tenancies: t, cases: c, problems };
}

module.exports = { units, tenancies, all };
