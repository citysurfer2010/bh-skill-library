'use strict';
/** What is computed from the readings, never stored: status, hints and consumption, also across replaced meters and per tenancy. */
const { all, one } = require('./db');
const { today, addDays, days } = require('./dates');
const { date } = require('./format');

/** Readings that count: with a value and not corrected, oldest first. */
const readingsOf = (meterId) => all(`SELECT * FROM meter_reading z WHERE meter = ? AND value IS NOT NULL AND NOT EXISTS (SELECT 1 FROM meter_reading c WHERE c.corrects = z.id)
  ORDER BY read_on, id`, meterId);
const round = (v) => Math.round(v * 1000) / 1000;

/** How a counting reading stands to the ones before and after it: asked about, never refused. */
function against(list, i) {
  const out = [];
  if (i > 0 && list[i].value < list[i - 1].value) out.push({ severity: 'warning', code: 'below_previous', text: `Der Stand vom ${date(list[i].read_on)} ist kleiner als der Vorstand.` });
  if (i < list.length - 1 && list[i].value > list[i + 1].value && list[i + 1].value >= (list[i - 1]?.value ?? 0)) {
    out.push({ severity: 'warning', code: 'above_next', text: `Der Stand vom ${date(list[i].read_on)} ist höher als der Folgestand.` });
  }
  return out;
}

function reading(r) {
  const by = one('SELECT number FROM meter_reading WHERE corrects = ?', r.id);
  const list = readingsOf(r.meter);
  const i = list.findIndex((x) => x.id === r.id);
  const before = i > 0 ? list[i - 1] : null;
  return { counts: i >= 0, corrected_by: by?.number || null, consumption: before ? round(r.value - before.value) : null,
    days: before ? days(before.read_on, r.read_on) - 1 : null, notices: i >= 0 ? against(list, i) : [] };
}

/** The meter with its predecessors and successors, oldest first. */
function chainOf(meter) {
  let first = meter;
  const seen = new Set([meter.id]);
  while (first.predecessor && !seen.has(first.predecessor)) { first = one('SELECT * FROM meter WHERE id = ?', first.predecessor); seen.add(first.id); }
  const chain = [first];
  for (let next; (next = one('SELECT * FROM meter WHERE predecessor = ? AND archived_at IS NULL', chain[chain.length - 1].id)) && !chain.some((m) => m.id === next.id);) chain.push(next);
  return chain;
}

/** A reading belongs to a move when it lies at most this many days from it. */
const NEAR = 7;
const distance = (a, b) => Math.abs(Date.parse(a) - Date.parse(b));
const near = (list, day) => list.filter((r) => r.read_on >= addDays(day, -NEAR) && r.read_on <= addDays(day, NEAR))
  .sort((a, b) => distance(a.read_on, day) - distance(b.read_on, day))[0] || null;

const tenanciesOf = (unitId) => all(`SELECT DISTINCT a.* FROM agreement a JOIN agreement_unit au ON au.agreement = a.id
  WHERE au.unit = ? AND au.archived_at IS NULL AND a.archived_at IS NULL AND coalesce(a.draft, 0) = 0 ORDER BY a.start_on DESC`, unitId);

/**
 * Consumption of one tenancy: old meters up to their last reading plus new ones from their first. Without a reading at a
 * move, or at a replacement inside the span, there is no number.
 */
function consumptionOf(chain, a) {
  const all_ = chain.flatMap((m) => readingsOf(m.id)).sort((x, y) => x.read_on.localeCompare(y.read_on));
  const start = near(all_, a.start_on);
  const end = a.end_on && a.end_on <= today() ? near(all_, a.end_on) : all_[all_.length - 1] || null;
  if (!start || !end || end.read_on <= start.read_on) return null;
  const inside = (day) => day > start.read_on && day < end.read_on;
  let total = 0;
  for (const m of chain) {
    const own = all_.filter((r) => r.meter === m.id && r.read_on >= start.read_on && r.read_on <= end.read_on);
    const lacks = (day) => day && inside(day) && !own.some((r) => r.read_on === day);
    if (lacks(m.removed_on) || (m !== chain[0] && lacks(m.installed_on))) return null;
    if (own.length > 1) total += own[own.length - 1].value - own[0].value;
  }
  return round(total);
}

const tenancies = (meter) => (meter.unit ? tenanciesOf(meter.unit).map((a) => ({ agreement: a.number, from: a.start_on, to: a.end_on, consumption: consumptionOf(chainOf(meter), a) })) : []);

/** Moves since the meter is read that have no reading of it or of the meter it replaced or was replaced by. */
function unreadMoves(meter, own) {
  if (!meter.unit || !own.length) return [];
  const since = [own[0].read_on, meter.installed_on].filter(Boolean).sort().pop();
  const until = [today(), meter.removed_on].filter(Boolean).sort()[0];
  const all_ = chainOf(meter).flatMap((m) => readingsOf(m.id));
  return tenanciesOf(meter.unit).flatMap((a) => [a.start_on, a.end_on]).filter((day) => day && day > since && day <= until && !near(all_, day)).sort();
}

function meter(m) {
  const own = readingsOf(m.id);
  const notices = [];
  const hint = (code, text) => { if (!notices.some((n) => n.code === code)) notices.push({ severity: 'warning', code, text }); };
  own.forEach((_, i) => against(own, i).forEach((n) => hint(n.code, n.text)));
  const missing = unreadMoves(m, own);
  if (missing.length) hint('move_without_reading', `Mieterwechsel ohne Zählerstand: ${missing.map(date).join(', ')}.`);
  const removed = !!m.removed_on && m.removed_on <= today();
  if (!removed && m.calibrated_until) {
    if (m.calibrated_until < today()) hint('calibration_over', `Die Eichung ist seit dem ${date(m.calibrated_until)} abgelaufen.`);
    else if (m.calibrated_until <= addDays(today(), 183)) hint('calibration_due', `Die Eichung läuft am ${date(m.calibrated_until)} ab.`);
  }
  const last = own[own.length - 1];
  return { status: removed ? 'removed' : 'active', status_label: removed ? 'Ausgebaut' : 'Aktiv', notices,
    last_reading: last ? { number: last.number, read_on: last.read_on, value: last.value } : null };
}

module.exports = { meter, reading, tenancies, chainOf, consumptionOf };
