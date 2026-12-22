'use strict';
/**
 * People who opened the app (the platform has no user directory). Used to offer them in "wer ist dran" and to know who the
 * gateway user "name" is: the tools only work for an admin who signed in here at least once.
 */
const { getDb, nowIso } = require('./db');

function remember({ email, name, role }) {
  getDb().prepare('INSERT INTO people (email, name, role, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role, seen_at = excluded.seen_at WHERE name <> excluded.name OR role <> excluded.role')
    .run(email, name || email, role, nowIso());
}
const get = (email) => getDb().prepare('SELECT email, name, role FROM people WHERE email = ?').get(email) || null;
const admins = () => getDb().prepare("SELECT email, name FROM people WHERE role = 'admin' ORDER BY name").all().map((r) => ({ ...r }));
/** The one person whose address starts with "<user>@" | null when none or several: never guessed. */
function byUser(user) {
  const u = String(user || '').toLowerCase();
  const hits = getDb().prepare('SELECT email, name, role FROM people').all().filter((p) => p.email.split('@')[0] === u);
  return hits.length === 1 ? { ...hits[0] } : null;
}

module.exports = { remember, get, admins, byUser };
