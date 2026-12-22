'use strict';
/** Calendar days as YYYY-MM-DD, computed in UTC so that no time zone shifts a day. */
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date());
const addDays = (day, n) => { const d = utc(day); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
/** Month arithmetic that stays at the month end: 31.01. + 1 month = 28.02. */
function addMonths(day, n) {
  const d = utc(day); const wanted = d.getUTCDate(); const wasEnd = addDays(day, 1).slice(8) === '01';
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(wasEnd ? last : Math.min(wanted, last));
  return iso(d);
}
/** Days of a period including both ends; 0 when empty. */
const days = (from, to) => (from > to ? 0 : Math.round((utc(to) - utc(from)) / 864e5) + 1);
/** Common part of two periods → { from, to } | null; missing ends are open. */
function overlap(a, b) {
  const from = [a.from || '0000-01-01', b.from || '0000-01-01'].sort()[1];
  const to = [a.to || '9999-12-31', b.to || '9999-12-31'].sort()[0];
  return from <= to ? { from, to } : null;
}

/** Days of span that none of the validity periods covers → [{ from, to }] */
function uncovered(periods, span) {
  const out = []; let next = span.from;
  for (const p of periods.map((x) => overlap(span, x)).filter(Boolean).sort((a, b) => a.from.localeCompare(b.from))) {
    if (p.from > next) out.push({ from: next, to: addDays(p.from, -1) });
    if (p.to >= next) next = p.to >= span.to ? '' : addDays(p.to, 1);
    if (!next) return out;
  }
  return [...out, { from: next, to: span.to }];
}

/** Computed, never stored: Entwurf, Beendet, Gekündigt, Noch nicht begonnen or Aktiv. */
function agreementStatus(a, on = today()) {
  if (a.draft) return 'Entwurf';
  if (a.end_on && a.end_on < on) return 'Beendet';
  if (a.terminated_on) return 'Gekündigt';
  return a.start_on > on ? 'Noch nicht begonnen' : 'Aktiv';
}

/** The last day to give notice for the next possible end → { cancel_by, ends_on } | null (no fixed date). */
function nextCancel(c, on = today()) {
  if (c.notice_months === null || c.notice_months === undefined) return null;
  let end = c.end_on || (c.start_on && c.renewal_months ? addDays(addMonths(c.start_on, c.renewal_months), -1) : null);
  if (!end) return null;
  if (c.renewal_months) for (let i = 0; i < 1200 && addMonths(end, -c.notice_months) < on; i += 1) end = addDays(addMonths(addDays(end, 1), c.renewal_months), -1);
  const cancelBy = addMonths(end, -c.notice_months);
  return cancelBy < on ? null : { cancel_by: cancelBy, ends_on: end };
}

module.exports = { today, addDays, addMonths, days, overlap, uncovered, agreementStatus, nextCancel };
