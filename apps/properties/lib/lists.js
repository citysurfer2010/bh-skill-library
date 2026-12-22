'use strict';
/**
 * One list per object with its views, filtered at the server: { list, view, views: [{ key, label, count }], items, total, shown }.
 * The counters are those of every view, within the search words.
 */
const { only } = require('./values');
const { fail } = require('./errors');
const page = require('./page');
const letting = require('./list-letting');
const estate = require('./list-estate');
const deposit = require('./list-deposits');
const money = require('./list-money');

const LISTS = { ...estate, ...letting, ...deposit, ...money };

/** query: view, q, limit; for statements and repairs also year. Lists that ask another app for the user answer later (a promise). */
function list(name, query = {}, user = null) {
  if (!Object.hasOwn(LISTS, name)) throw fail('Unbekannte Liste', 404);
  const def = LISTS[name];
  only(query, ['view', 'q', 'limit', ...(def.params || [])]);
  const view = String(query.view || def.views[0][0]);
  const chosen = def.views.find(([key]) => key === view);
  if (!chosen) throw fail(`Unbekannte Ansicht: ${view}`);
  const loaded = def.load(query, user);
  return loaded.then ? loaded.then((l) => shape(name, def, chosen, query, l)) : shape(name, def, chosen, query, loaded);
}

function shape(name, def, chosen, query, { rows, ...extra }) {
  const view = chosen[0];
  const words = String(query.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hits = rows.filter((r) => words.every((w) => def.text(r).toLowerCase().includes(w)));
  const views = def.views.map(([key, label, test]) => ({ key, label, count: hits.filter(test).length }));
  const shown = hits.filter(chosen[2]);
  // totals are those of the whole view, not of the page
  return { list: name, view, views, ...extra, ...(def.summary ? { summary: def.summary(shown) } : {}), ...page(shown, query.limit) };
}

module.exports = { list, LISTS };
