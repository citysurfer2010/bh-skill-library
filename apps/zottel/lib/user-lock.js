'use strict';
/** One thing at a time per user: the invoice run and the handover of documents to finance never overlap. */
const tails = new Map();

function locked(email, fn) {
  const next = (tails.get(email) || Promise.resolve()).then(() => fn());
  tails.set(email, next.catch(() => {}));
  return next;
}

module.exports = { locked };
