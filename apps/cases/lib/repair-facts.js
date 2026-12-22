'use strict';
/** What other apps need to know about a repair, from the repair case itself. Not entered = null (unknown), never guessed. */
const { getDb } = require('./db');

const WORK = { Reparatur: 'repair', 'Austausch oder Neuanschaffung': 'replacement', Wartung: 'maintenance', 'Schaden durch Mieter': 'tenant_damage' };
const FREQUENT = { Ja: 'yes', Nein: 'no' };
const LOCATION = { Sondereigentum: 'unit', Gemeinschaftseigentum: 'common' };

/** The case or the nearest repair case above it. */
function repairFacts(c) {
  let x = c;
  for (let n = 0; x && x.type !== 'damage' && n < 3; n += 1) x = x.parent_id ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(x.parent_id) : null;
  const f = x?.type === 'damage' ? JSON.parse(x.fields) : {};
  return { work_kind: WORK[f.work_kind] || null, frequent_use: FREQUENT[f.frequent_use] || null, location: LOCATION[f.location] || null, done_on: f.finished_on || null };
}

module.exports = { repairFacts, WORK, FREQUENT, LOCATION };
