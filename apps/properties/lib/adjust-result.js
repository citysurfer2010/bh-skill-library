'use strict';
/** The one shape every calculator answers with. */
function result(type, more = {}) {
  return { type, send_from: null, effective_on: null, old_cents: null, max_cents: null, new_cents: null, lines: [], blockers: [], codes: [], notes: [], ...more };
}

/** possible: an amount and nothing that stands against it */
function done(out) {
  const possible = !out.blockers.length && out.new_cents !== null && out.new_cents !== out.old_cents;
  return { ...out, possible, notes: [...new Set(out.notes.filter(Boolean))], blockers: [...new Set(out.blockers)], codes: [...new Set(out.codes || [])] };
}

module.exports = { result, done };
