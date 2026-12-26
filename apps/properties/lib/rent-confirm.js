'use strict';
/**
 * A stage goes out only when a person confirmed in the browser exactly what will be mailed. The fingerprint covers subject, full
 * text and the recipient addresses, nothing that depends on the day it is computed. Any change in them asks again.
 */
const crypto = require('crypto');
const { one, run } = require('./db');
const clock = require('./clock');

const fingerprintOf = (notice) => crypto.createHash('sha256')
  .update(JSON.stringify([notice.subject, notice.body, notice.recipients.map((r) => r.email.toLowerCase()).sort()])).digest('hex');

const isConfirmed = (group, fingerprint) => !!one('SELECT 1 FROM rent_confirm WHERE agreement = ? AND valid_from = ? AND fingerprint = ?', group.agreement.id, group.date, fingerprint);

function store(group, fingerprint, email) {
  run('INSERT OR IGNORE INTO rent_confirm (agreement, valid_from, fingerprint, confirmed_by, confirmed_at) VALUES (?, ?, ?, ?, ?)',
    group.agreement.id, group.date, fingerprint, email, clock.now().toISOString());
}

module.exports = { fingerprintOf, isConfirmed, store };
