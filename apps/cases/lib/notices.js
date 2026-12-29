'use strict';
/** Hints and date suggestions a case type brings as data (extra.notices). A suggestion is never filled in by itself. */
const { workingDayOfMonth, holidays } = require('./holidays');
const { addDays } = require('./dates');

const de = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** A Saturday counts as a working day, but the period never ends on one (BGH VIII ZR 206/04). */
function lastDayForNotice(month) {
  const closed = (d) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) || holidays(Number(d.slice(0, 4))).has(d);
  let day = workingDayOfMonth(month, 3);
  while (closed(day)) day = addDays(day, 1);
  return day;
}

/** Notice by a tenant: received by the third working day → end of the month after next, later one month more. */
function noticeEnd(received) {
  const [y, m] = received.split('-').map(Number);
  const shift = received <= lastDayForNotice(received) ? 2 : 3;
  return isoOf(Date.UTC(y, m + shift, 0));
}
/** Same day n months later, the last day of the month when that day does not exist (§ 188 BGB). */
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return isoOf(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

const applies = (rule, values) => !rule.when || values[rule.when.field] === rule.when.equals;

/** → [{ text, tone, apply?: { field, value } }] ; parent = field values of the main case. */
function notices(type, values, parent = {}) {
  const suggested = {};
  const get = (key) => (key.startsWith('parent.') ? parent[key.slice(7)] : values[key]);
  const offer = (field, value, text) => {
    suggested[field] = value;
    return values[field] === value ? [] : [{ text: `Vorschlag: ${text} ${de(value)}`, tone: 'info', apply: { field, value } }];
  };
  return (type.extra.notices || []).flatMap((r) => {
    if (!applies(r, values)) return [];
    if (r.kind === 'text') return [{ text: r.text, tone: r.tone || 'info' }];
    if (r.kind === 'late') { const limit = values[r.limit] || suggested[r.limit]; return values[r.field] && limit && values[r.field] > limit ? [{ text: r.text, tone: 'warn' }] : []; }
    const from = get(r.from);
    if (!from) return [];
    if (r.kind === 'notice_period') return offer(r.field, noticeEnd(from), `Mietende bei Zugang am ${de(from)} ist der`);
    return offer(r.field, addMonths(from, r.months), `${r.label}:`);
  });
}

module.exports = { notices, noticeEnd, addMonths };
