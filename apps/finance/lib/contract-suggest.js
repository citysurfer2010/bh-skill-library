'use strict';
/**
 * Contract suggestions (26.12.11): outgoing bank bookings of the last 36 months, grouped by counterparty, show which
 * contracts run (rhythm, amount, start, last payment). Tax return findings are a second source. Nothing is created
 * here: the person approves in the UI (apply), or dismisses. Real names live in the database only.
 */
const { getDb, nowIso } = require('./db');
const { normalize, extract } = require('./counterparty');
const { flats } = require('./estate-links');
const pay = require('./pay-account');
const d = require('./contract-detect');

const MONTHS = 36;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const top = (xs) => { const m = new Map(); for (const x of xs) m.set(x, (m.get(x) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''; };
const known = () => {
  const out = new Set();
  for (const c of getDb().prepare('SELECT title, partner_name, partner_terms FROM contracts').all()) {
    for (const t of [c.partner_name, c.title, ...String(c.partner_terms || '').split(/[;,\n]/)]) { const k = normalize(t); if (k.length >= 3) out.add(k); }
  }
  return out;
};
const dismissed = () => new Set(getDb().prepare('SELECT key FROM contract_suggestions_dismissed').all().map((r) => r.key));
const sameKey = (a, b) => a === b || (a.length >= 6 && b.length >= 6 && (a.startsWith(`${b} `) || b.startsWith(`${a} `)));

/** Flat of a booking: the account of a property account, or the street (and flat number) named in the text. */
function unitFinder() {
  const db = getDb(); const units = db.prepare('SELECT unit_key, address, unit FROM estate_units').all();
  const byAccount = new Map(); for (const u of units) { const a = pay.forUnit(u.unit_key); if (a) byAccount.set(a, u.unit_key); }
  const scope = new Map(db.prepare('SELECT name, scope FROM accounts').all().map((a) => [a.name, a.scope]));
  return (account, text) => {
    if (scope.get(account) === 'immobilien') return byAccount.get(account) || null;
    const t = pay.norm(text); const hits = units.filter((u) => { const s = pay.streetOf(u.address); return s.length >= 6 && t.includes(s); });
    const nums = flats(text); const exact = hits.filter((u) => [...flats(u.unit)].some((n) => nums.has(n)));
    return exact.length === 1 ? exact[0].unit_key : hits.length === 1 && hits[0] && !nums.size ? hits[0].unit_key : null;
  };
}

function fromBank(today) {
  const db = getDb(); const cutoff = iso(Date.parse(today) - MONTHS * 30.44 * 864e5);
  const rows = db.prepare(`SELECT t.id, t.account, t.booked_on, t.amount_cents, t.counterparty, t.text FROM transactions t LEFT JOIN accounts a ON a.name = t.account
    WHERE t.amount_cents < 0 AND t.booked_on >= ? AND t.contract_id IS NULL AND coalesce(a.scope, 'haushalt') != 'treuhand' ORDER BY t.booked_on, t.id`).all(cutoff);
  const start = new Map(db.prepare('SELECT account, min(booked_on) AS m FROM transactions GROUP BY account').all().map((r) => [r.account, r.m]));
  const groups = new Map();
  for (const r of rows) {
    const name = String(r.counterparty || '').trim() || extract(r.text); const key = normalize(name);
    if (key.length < 3 || d.NOISE.test(`${name} ${r.text}`)) continue;
    (groups.get(key) || groups.set(key, []).get(key)).push({ ...r, name });
  }
  const unitOf = unitFinder(); const out = [];
  for (const [key, g] of groups) {
    const dates = g.map((r) => r.booked_on); const interval = d.rhythm(dates); if (!interval) continue;
    const last = dates[dates.length - 1]; if (last < d.activeSince(interval, today)) continue;
    const amount = d.amountOf(g.map((r) => -r.amount_cents)); if (!amount) continue;
    const partner = d.pretty(top(g.map((r) => r.name))); const kind = d.kindOf(partner, top(g.map((r) => r.text)));
    const account = top(g.map((r) => r.account)); const first = dates[0]; const notes = [];
    if (first <= iso(Math.max(Date.parse(cutoff), Date.parse(start.get(account) || cutoff)) + 35 * 864e5)) notes.push('Beginn frühestens');
    if (amount.changed_from) notes.push(`Betrag geändert: bisher ${(amount.changed_from / 100).toFixed(2).replace('.', ',')} €`);
    const person = d.looksLikePerson(partner, kind); if (person) notes.push('Person, prüfen');
    const conf = 0.4 + Math.min(0.3, 0.05 * g.length) + (amount.share >= 0.9 ? 0.15 : 0.05) + (kind === 'other' ? 0 : 0.1) - (person ? 0.2 : 0);
    out.push({ key, partner_name: partner, kind, interval, amount_cents: amount.cents, start_on: first, last_on: last, count: g.length, account, unit_key: unitOf(account, g.map((r) => `${r.name} ${r.text}`).join(' ')),
      confidence: Math.round(Math.max(0, Math.min(1, conf)) * 100) / 100, sources: [{ type: 'bank', count: g.length, last_on: last }], contract_no: '', person, notes });
  }
  return out;
}

const eur = (c) => `${(c / 100).toFixed(2).replace('.', ',')} €`;
/** Findings of the tax returns: merged into a bank suggestion with the same partner, else an own yearly suggestion. */
function withTax(list) {
  const finds = getDb().prepare('SELECT * FROM contract_tax_findings ORDER BY year').all(); const byKey = new Map();
  for (const f of finds) byKey.set(normalize(f.partner), f); // the latest year wins
  for (const [key, f] of byKey) {
    const hit = list.find((s) => sameKey(s.key, key)); const src = { type: 'tax', year: f.year, yearly_cents: f.yearly_cents };
    if (hit) {
      hit.sources.push(src); hit.confidence = Math.min(1, Math.round((hit.confidence + 0.15) * 100) / 100); hit.contract_no = hit.contract_no || f.contract_no;
      if (hit.kind === 'other' && f.kind) hit.kind = f.kind;
      const perYear = hit.amount_cents * ({ monthly: 12, quarterly: 4, half_year: 2, yearly: 1 }[hit.interval] || 1);
      if (f.yearly_cents && Math.abs(perYear - f.yearly_cents) > f.yearly_cents * 0.15) hit.notes.push(`Steuer ${f.year}: ${eur(f.yearly_cents)} im Jahr, Bank: ${eur(perYear)}`);
    } else {
      list.push({ key, partner_name: d.pretty(f.partner), kind: f.kind || d.kindOf(f.partner), interval: 'yearly', amount_cents: f.yearly_cents, start_on: null, last_on: null, count: 0, account: '', unit_key: null,
        confidence: 0.5, sources: [src], contract_no: f.contract_no || '', person: false, notes: [`Nur in der Steuererklärung ${f.year}`] });
    }
  }
  return list;
}

/** → { items, hidden_persons, dismissed }; persons only with { persons: true }. */
function list({ persons = false, today = iso(Date.now()) } = {}) {
  const have = known(); const gone = dismissed();
  const all = withTax(fromBank(today)).filter((s) => !gone.has(s.key) && ![...have].some((k) => sameKey(s.key, k)));
  const items = all.filter((s) => persons || !s.person).sort((a, b) => b.confidence - a.confidence || a.partner_name.localeCompare(b.partner_name));
  return { items, hidden_persons: all.length - items.length };
}

function dismiss(keys, by) {
  const ins = getDb().prepare('INSERT OR IGNORE INTO contract_suggestions_dismissed (key, dismissed_by, dismissed_at) VALUES (?, ?, ?)');
  return (keys || []).map((k) => String(k)).filter(Boolean).reduce((n, k) => n + ins.run(k, String(by || ''), nowIso()).changes, 0);
}

module.exports = { list, dismiss };
