'use strict';
/** A list cut to the limit, saying how much of it is shown. */
function page(all, limit) {
  const items = all.slice(0, Math.max(1, Math.min(Number(limit) || all.length || 1, 2000)));
  return { items, total: all.length, shown: `${items.length} von ${all.length}` };
}

module.exports = page;
