'use strict';
/**
 * "Eine Anmeldung erlauben": the owner's release of exactly one sign-in of a bank entry, good for 10 minutes. It is set
 * only through the web routes of the signed-in owner, never through /api/external, and it is used up by the attempt.
 */
const { getDb, nowIso } = require('./db');

const RELEASE_MS = 10 * 60_000;

const allow = (id) => getDb().prepare('INSERT INTO login_releases (portal_id, until) VALUES (?, ?) ON CONFLICT DO UPDATE SET until = excluded.until')
  .run(id, new Date(Date.now() + RELEASE_MS).toISOString());

/** → until when a sign-in may still be made, or '' */
const until = (id) => getDb().prepare('SELECT until FROM login_releases WHERE portal_id = ? AND until > ?').get(id, nowIso())?.until || '';

/** Takes the release for one attempt. → false when there is none (any more). */
const take = (id) => getDb().prepare('DELETE FROM login_releases WHERE portal_id = ? AND until > ?').run(id, nowIso()).changes === 1;

const revoke = (id) => getDb().prepare('DELETE FROM login_releases WHERE portal_id = ?').run(id);

module.exports = { allow, until, take, revoke };
