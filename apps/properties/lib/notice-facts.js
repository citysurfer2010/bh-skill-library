'use strict';
/** What a notice is about: the tenancy with its flat and tenants, the fitting letter in the DMS, and the hints (they block nothing). */
const apps = require('./apps');
const { all, one } = require('./db');
const { resolve } = require('./values');
const { unitsOf, dayOf } = require('./computed');
const { addDays, today } = require('./dates');
const { date } = require('./format');
const { statutoryEnd } = require('./notice-dates');

const berlinDay = (at) => (at ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(at)) : '');

function factsOf(ref) {
  const a = resolve('agreement', ref);
  const on = dayOf(a);
  const unit = unitsOf(a, on)[0] || null;
  const building = unit && one('SELECT * FROM building WHERE id = ?', unit.building);
  const unitLabel = unit ? `${`${building.street} ${building.house_no || ''}`.trim()}, ${unit.unit_no}` : a.number;
  const tenants = all(`SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)
    ORDER BY CASE role WHEN 'tenant_main' THEN 0 ELSE 1 END, id`, a.id, on, on).map((p) => ({ ref: /^C\d{6}$/.test(p.contact_ref || '') ? p.contact_ref : '', name: p.contact_label || p.contact_ref }));
  return { a, unit, unitLabel, unitKey: unit?.finance_unit_key || '', tenants, names: tenants.map((t) => t.name).join(' und ') };
}

const shaped = (d) => ({ ref: d.number, label: d.title || d.number, sender: d.sender_name || '', day: d.doc_date || berlinDay(d.received_at), letter_on: d.doc_date || '',
  received_on: berlinDay(d.received_at), by_mail: d.channel === 'mail' && !d.own_scan });

const words = (text) => String(text || '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
const GENERIC = new Set(['gmbh', 'mbh', 'ug', 'ag', 'kg', 'ohg', 'gbr', 'ev', 'eg', 'co', 'und', 'herr', 'frau']);
/** Sender or title names one of the tenants (by the last significant word of the name). */
function fitsTenant(d, f) {
  const hay = new Set([...words(d.sender_name), ...words(d.title)]);
  return f.tenants.some((t) => { const name = words(t.name).filter((w) => w.length > 1 && !GENERIC.has(w)).at(-1); return !!name && hay.has(name); });
}

/**
 * The newest letter of kind „Kündigung“ at the flat in the time of the tenancy and in no notice yet.
 * → { hit } when its sender or title names a tenant, else { other } (only offered), each null when there is none.
 */
async function suggestDocument(f, user) {
  if (!f.unitKey) return { hit: null, other: null };
  const { items } = await apps.get('dms', `/documents?main=immobilien&type=termination&link=${encodeURIComponent(`unit:${f.unitKey}`)}`, user);
  const used = new Set(all('SELECT document_ref AS r FROM notice WHERE withdrawn_at IS NULL AND document_ref IS NOT NULL').map((x) => x.r));
  const until = f.a.end_on && !f.a.terminated_on ? f.a.end_on : addDays(today(), 1);
  const dayOfDoc = (d) => d.doc_date || berlinDay(d.received_at);
  const found = items.filter((d) => d.doc_type === 'termination' && !used.has(d.number) && dayOfDoc(d) >= f.a.start_on && dayOfDoc(d) <= until)
    .sort((x, y) => dayOfDoc(y).localeCompare(dayOfDoc(x)));
  const hit = found.find((d) => fitsTenant(d, f));
  return { hit: hit ? shaped(hit) : null, other: !hit && found[0] ? shaped(found[0]) : null };
}

async function documentOf(number, user) {
  if (!number) return null;
  const hit = (await apps.get('dms', `/documents?q=${encodeURIComponent(number)}`, user)).items.find((d) => d.number === number);
  return hit ? shaped(hit) : null;
}

/** v: { terminated_by, received_on, end_on }; doc may be null; fixed: agreed end of a fixed-term contract, or null. */
function hintsOf(f, v, doc, fixed) {
  const out = []; const add = (text, severity = 'warning') => out.push({ severity, text });
  const statutory = v.received_on ? statutoryEnd({ by: v.terminated_by, received: v.received_on, since: f.a.handed_over_on || f.a.start_on }) : '';
  if (v.end_on && statutory && v.end_on < statutory && v.end_on !== fixed) add(`Das Ende liegt vor der gesetzlichen Frist (frühestens ${date(statutory)}): einvernehmlich, braucht deine Bestätigung.`);
  if (f.a.notice_excluded_until && (v.end_on || statutory) <= f.a.notice_excluded_until) add(`Kündigungsausschluss bis ${date(f.a.notice_excluded_until)}.`);
  if (f.a.end_on && !f.a.terminated_on) add(`Befristeter Vertrag bis ${date(f.a.end_on)}: eine ordentliche Kündigung ist in der Regel ausgeschlossen.`);
  if (fixed && v.end_on > fixed) add(`Das Ende liegt nach dem vereinbarten Ende des befristeten Vertrags (${date(fixed)}).`);
  if (doc?.by_mail) add('Die Kündigung kam per E-Mail: nötig ist ein unterschriebener Brief (§ 568 BGB).');
  if (v.terminated_by === 'landlord') add('Vermieterkündigung: Grund und Form anwaltlich prüfen lassen.');
  if (f.unit && f.unit.kind !== 'flat') add('Die Frist nach § 573c BGB gilt für Wohnraum: bitte den Vertrag prüfen.', 'info');
  if (!f.unitKey) add('Die Wohnung ist nicht mit Finanzen verbunden: Vorgänge ohne Wohnungsbezug, keine Vorauswahl aus dem DMS.', 'info');
  return { statutory_end: statutory, hints: out };
}

module.exports = { factsOf, suggestDocument, documentOf, hintsOf };
