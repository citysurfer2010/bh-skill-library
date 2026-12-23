'use strict';
/** References of a case, only exact ids (found through lib/targets.js, never guessed). A link between cases shows on both. */
const { getDb } = require('./db');
const { fail } = require('./errors');
const { load, canSee } = require('./access');
const events = require('./events');

const KINDS = { unit: 'Wohnung', building: 'Gebäude', contact: 'Kontakt', document: 'Dokument', contract: 'Vertrag', payment: 'Zahlung', mail: 'E-Mail', drive_file: 'Drive-Datei', url: 'Link', case: 'Vorgang' };
const SHAPE = { unit: /^[^\u0000-\u001f]{1,120}$/, building: /^[\w-]{10,120}$/, contact: /^C\d{6}$/, document: /^D\d{6}$/, contract: /^V\d{6}$/, payment: /^\d{1,12}$/ };
const WEB = new Set(['mail', 'drive_file', 'url']);
const enc = encodeURIComponent;
const HREF = {
  contact: (r) => `/contacts/c/${r}`, document: (r) => `/dms/d/${r}`, contract: (r) => `/finance/contracts/${r}`, payment: (r) => `/finance/payments/${r}`,
  unit: (r) => `/dms/p/${enc(`unit:${r}`)}`, building: (r) => `/dms/p/${enc(`building:${r}`)}`, case: (r) => `/cases/c/${r}`, mail: (r) => r, drive_file: (r) => r, url: (r) => r,
};

/** Only http and https: a link must never run a script. */
function webAddress(v) {
  try { const u = new URL(v); if (['http:', 'https:'].includes(u.protocol)) return u.href; } catch { /* falls through */ }
  throw fail('Bitte eine Adresse mit http:// oder https://');
}

function check(input, own, actor) {
  const kind = String(input?.kind || '');
  if (!KINDS[kind]) throw fail('Unbekannte Art der Verknüpfung');
  const raw = String((WEB.has(kind) ? input.url || input.ref : input.ref) || '').trim();
  if (!raw) throw fail('Verknüpfung ohne Kennung');
  const label = String(input.label || '').trim().slice(0, 200);
  if (WEB.has(kind)) return { kind, ref: webAddress(raw).slice(0, 1000), label };
  if (kind === 'case') {
    const other = load(raw, actor);
    if (other.id === own.id) throw fail('Ein Vorgang verweist nicht auf sich selbst');
    return { kind, ref: other.number, label: '', other };
  }
  if (!SHAPE[kind].test(raw)) throw fail(`${KINDS[kind]}: Format der Kennung stimmt nicht`);
  return { kind, ref: raw, label };
}

const findCase = (number) => getDb().prepare('SELECT * FROM cases WHERE number = ?').get(number);

/** "Straße 3a, WE 27, WE 27" → each part once in a row. */
const tidy = (label) => String(label).split(', ').filter((p, i, all) => p !== all[i - 1]).join(', ');

/** Own links plus the cases that point here; a case the viewer may not see is left out. */
function list(c, viewer) {
  const db = getDb();
  const own = db.prepare('SELECT kind, ref, label FROM case_links WHERE case_id = ? ORDER BY id').all(c.id);
  const back = db.prepare("SELECT o.number AS ref FROM case_links l JOIN cases o ON o.id = l.case_id WHERE l.kind = 'case' AND l.ref = ?").all(c.number).map((r) => ({ kind: 'case', ref: r.ref, label: '' }));
  const out = new Map();
  for (const l of [...own, ...back]) {
    const other = l.kind === 'case' ? findCase(l.ref) : null;
    if (l.kind === 'case' && !canSee(other, viewer)) continue;
    out.set(`${l.kind}:${l.ref}`, { kind: l.kind, kind_label: KINDS[l.kind], ref: l.ref, label: other ? `${other.number} ${other.title}` : tidy(l.label), url: HREF[l.kind](l.ref) });
  }
  return [...out.values()];
}

const tellable = (where, named) => where.private || !named.private;

function add(c, input, actor) {
  const { kind, ref, label, other } = check(input, c, actor);
  if (list(c, actor).some((l) => l.kind === kind && l.ref === ref)) return;
  getDb().prepare('INSERT INTO case_links (case_id, kind, ref, label, created_by) VALUES (?, ?, ?, ?, ?)').run(c.id, kind, ref, label, actor.email);
  // the history of a case others see never names a private one
  if (!other || tellable(c, other)) events.add(c.id, actor, { kind: 'link', field: kind, new: label || ref });
  if (other && tellable(other, c)) events.add(other.id, actor, { kind: 'link', field: 'case', new: c.number });
}

/** Removes the link from either side. */
function remove(c, { kind, ref }, actor) {
  const db = getDb(); const k = String(kind || ''); const r = String(ref || '');
  let changes = Number(db.prepare('DELETE FROM case_links WHERE case_id = ? AND kind = ? AND ref = ?').run(c.id, k, r).changes);
  if (k === 'case') {
    const other = findCase(r);
    if (canSee(other, actor)) changes += Number(db.prepare("DELETE FROM case_links WHERE case_id = ? AND kind = 'case' AND ref = ?").run(other.id, c.number).changes);
  }
  if (!changes) throw fail('Verknüpfung nicht gefunden', 404);
  const other = k === 'case' ? findCase(r) : null;
  if (!other || tellable(c, other)) events.add(c.id, actor, { kind: 'unlink', field: k, old: r });
}

module.exports = { KINDS, list, add, remove, check, href: (kind, ref) => HREF[kind](ref) };
