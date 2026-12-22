'use strict';
/** Entries of one person. Every function takes the owner: a foreign entry does not exist, for admins too. */
const { getDb, tx, nowIso } = require('./db');
const vault = require('./vault');
const attempts = require('./attempts');
const releases = require('./releases');
const { hostOf } = require('./hosts');
const { isBankHost } = require('./bank-hosts');

const notFound = () => vault.fail('not_found', 'Diesen Eintrag gibt es nicht.', 404);
const COLS = ['name', 'url', 'origin', 'provider', 'valid_from', 'valid_to', 'auto', 'bank'];

function row(owner, id) {
  const r = getDb().prepare('SELECT * FROM portals WHERE id = ? AND owner = ?').get(Number(id) || 0, owner);
  if (!r) throw notFound();
  return r;
}

const unitsOf = (id) => getDb().prepare('SELECT unit_key, label FROM portal_units WHERE portal_id = ? ORDER BY label, unit_key').all(id).map((u) => ({ ...u }));
const originsOf = (r) => JSON.parse(r.origins);
const usernameOf = (r) => vault.decrypt(r, 'username', r.secret_username);
/** Which account at which portal (needs the key) */
const account = (r) => [r.owner, r.origin, vault.fingerprint('user', usernameOf(r).toLowerCase())];

/** '' or why this password is not sent any more. Unknown without the key; the login itself then fails. */
function lockCode(r) {
  if (!vault.ready()) return '';
  try { return attempts.lockOf(account(r), vault.fingerprint('password', vault.decrypt(r, 'password', r.secret_password))); } catch { return ''; }
}

const addressesOf = (r) => [r.origin, ...originsOf(r)].map((o) => o.replace('://www.', '://'));
/**
 * Is "bank (view only)" forced for this entry, whatever its own switch says? Yes for a known bank address and when the
 * owner has a bank entry for the same address: a second entry must not open the looser portal session.
 */
function bankForced(r) {
  const own = addressesOf(r);
  if (own.some((o) => isBankHost(new URL(o).hostname))) return true;
  return getDb().prepare('SELECT origin, origins FROM portals WHERE owner = ? AND bank = 1 AND id != ?').all(r.owner, r.id)
    .some((other) => addressesOf(other).some((o) => own.includes(o)));
}
const isBank = (r) => !!r.bank || bankForced(r);

/** What the owner sees in lists: no user name, password or note. */
function view(r) {
  const forced = bankForced(r); const bank = !!r.bank || forced;
  return {
    id: r.id, name: r.name, url: r.url, host: new URL(r.url).hostname, provider: r.provider,
    valid_from: r.valid_from, valid_to: r.valid_to, auto: !bank && !!r.auto, bank, bank_forced: forced, login_allowed_until: bank ? releases.until(r.id) : '', has_note: !!r.secret_note,
    lock_code: lockCode(r), locked: !!lockCode(r), origins: originsOf(r), pending_host: r.pending_host, units: unitsOf(r.id), updated_at: r.updated_at,
  };
}

const list = (owner) => getDb().prepare('SELECT * FROM portals WHERE owner = ? ORDER BY name COLLATE NOCASE, id').all(owner).map(view);
/** One entry for its owner, with the user name for the form ('' when it cannot be read). */
function get(owner, id) {
  const r = row(owner, id);
  let username = '';
  try { username = usernameOf(r); } catch { /* no or another key: reveal says why */ }
  return { ...view(r), username };
}

function writeSecrets(conn, entry, data) {
  conn.prepare('UPDATE portals SET secret_username = ? WHERE id = ?').run(vault.encrypt(entry, 'username', data.username), entry.id);
  if (data.password) conn.prepare('UPDATE portals SET secret_password = ? WHERE id = ?').run(vault.encrypt(entry, 'password', data.password), entry.id);
  if (data.note !== undefined) conn.prepare('UPDATE portals SET secret_note = ? WHERE id = ?').run(data.note ? vault.encrypt(entry, 'note', data.note) : '', entry.id);
}

/** "Automatic use" cannot be chosen for a bank: each of its sign-ins is released by the owner. */
function dropAutoOfBank(conn, id) {
  if (isBank(conn.prepare('SELECT * FROM portals WHERE id = ?').get(id))) conn.prepare('UPDATE portals SET auto = 0 WHERE id = ?').run(id);
}

/** units = [{ unit_key, label }] | undefined (keep) */
function writeUnits(conn, id, units) {
  if (!units) return;
  conn.prepare('DELETE FROM portal_units WHERE portal_id = ?').run(id);
  const ins = conn.prepare('INSERT INTO portal_units (portal_id, unit_key, label) VALUES (?, ?, ?)');
  for (const u of units) ins.run(id, u.unit_key, u.label);
}

/** data.origins = additional https origins | undefined (keep). A host that is now allowed is no open question any more. */
function writeOrigins(conn, entry, data) {
  if (!data.origins) return;
  const pending = data.origins.includes(`https://${entry.pending_host}`) ? '' : entry.pending_host;
  conn.prepare('UPDATE portals SET origins = ?, pending_host = ? WHERE id = ?').run(JSON.stringify(data.origins), pending, entry.id);
}

/** A stored value of another key would stay unreadable beside the new ones: only replacing all of them is allowed. */
function refuseHalfRekey(old, data) {
  for (const [field, given] of [['password', !!data.password], ['note', data.note !== undefined]]) {
    if (given || !old[`secret_${field}`]) continue;
    try { vault.decrypt(old, field, old[`secret_${field}`]); } catch {
      throw vault.fail('key_mismatch', 'Dieser Eintrag wurde mit einem anderen Schlüssel gespeichert. Zum Ändern Passwort und Notiz neu eingeben.', 409);
    }
  }
}

/** The host a sign-in was redirected to: kept as a question for the owner, never allowed by itself. */
function setPending(r, value) {
  const host = hostOf(value);
  if (!host || `https://${host}` === r.origin || originsOf(r).includes(`https://${host}`) || originsOf(r).length >= 10) return;
  getDb().prepare('UPDATE portals SET pending_host = ? WHERE id = ?').run(host, r.id);
}

/** The owner's click: only the host that was asked about. */
function allowHost(owner, id, host) {
  const r = row(owner, id);
  if (!r.pending_host || host !== r.pending_host) throw vault.fail('no_such_host', 'Diese Adresse steht nicht zur Freigabe an.', 409);
  releases.revoke(r.id);
  getDb().prepare("UPDATE portals SET origins = ?, pending_host = '', updated_at = ? WHERE id = ?")
    .run(JSON.stringify([...originsOf(r), `https://${host}`]), nowIso(), r.id);
  return r;
}

function create(owner, data, units) {
  const now = nowIso();
  return get(owner, tx((conn) => {
    const info = conn.prepare(`INSERT INTO portals (owner, ${COLS.join(', ')}, created_at, updated_at) VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?)`)
      .run(owner, ...COLS.map((c) => data[c] ?? 0), now, now);
    const id = Number(info.lastInsertRowid);
    writeSecrets(conn, { id, owner }, data);
    writeOrigins(conn, { id, pending_host: '' }, data);
    writeUnits(conn, id, units);
    dropAutoOfBank(conn, id);
    return id;
  }));
}

function update(owner, id, data, units) {
  const old = row(owner, id);
  refuseHalfRekey(old, data);
  tx((conn) => {
    conn.prepare(`UPDATE portals SET ${COLS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...COLS.map((c) => data[c] ?? old[c]), nowIso(), old.id);
    writeSecrets(conn, old, data);
    writeOrigins(conn, old, data);
    writeUnits(conn, old.id, units);
    dropAutoOfBank(conn, old.id);
  });
  releases.revoke(old.id); // a release holds for the entry as it was
  return get(owner, old.id);
}

const remove = (owner, id) => { const r = row(owner, id); getDb().prepare('DELETE FROM portals WHERE id = ?').run(r.id); return r; };

module.exports = { isBank, row, list, get, create, update, remove, originsOf, usernameOf, account, lockCode, setPending, allowHost };
