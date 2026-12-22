'use strict';
/** What a case type brings as data: computed amounts, automatic due date and preconditions of a status. */
const { addDays } = require('./dates');
const { fail } = require('./errors');

/** Computed fields ("sum"): cents, only when the terms marked "!" are filled and something else is too. */
function results(type, values) {
  return type.fields.filter((f) => f.kind === 'sum').flatMap((f) => {
    const terms = f.terms.map((t) => ({ minus: t.startsWith('-'), must: t.endsWith('!'), value: values[t.replace(/^-|!$/g, '')] }));
    if (terms.some((t) => t.must && !Number.isInteger(t.value)) || !terms.some((t) => !t.must && Number.isInteger(t.value))) return [];
    const cents = terms.reduce((sum, t) => sum + (t.minus ? -1 : 1) * (t.value || 0), 0);
    return [{ key: f.key, label: f.label, cents, text: cents > 0 ? f.positive : cents < 0 ? f.negative : 'Ausgeglichen' }];
  });
}

/** The automatic dates for a year in the topic → { due_on, remind_on } | null */
function autoDates(type, topic) {
  const r = type.due_rule;
  if (!r || !/^(19|20)\d\d$/.test(topic || '')) return null;
  const due = `${Number(topic) + r.years}-${r.day}`;
  return { due_on: due, remind_on: addDays(due, -r.remind_days) };
}

/** New case: fill what the person did not set. */
function applyDue(f, type, topic) {
  const auto = autoDates(type, topic);
  if (!auto) return;
  if (!f.due_on) f.due_on = auto.due_on;
  if (!f.remind_on) f.remind_on = addDays(f.due_on, -type.due_rule.remind_days);
}

/** Changed year or type: dates that were automatic (or empty) follow, dates set by hand stay. */
function moveDue(set, c, from, to, input) {
  const before = autoDates(from, c.topic); const after = autoDates(to, set.topic ?? c.topic);
  for (const k of ['due_on', 'remind_on']) {
    if (input[k] !== undefined || (c[k] && c[k] !== before?.[k])) continue;
    const value = after?.[k] ?? null;
    if (value !== c[k]) set[k] = value;
  }
}

/** The deadline counts as kept when the field named by the rule has a date in time. */
const dueMet = (type, values, due) => !!(due && type.due_rule?.met_by && values[type.due_rule.met_by] && values[type.due_rule.met_by] <= due);

/** `from` = status before the change, null when the status stays (only the required fields are looked at). */
function checkStatus(type, status, from, values) {
  const name = (key) => type.statuses.find((s) => s.key === key)?.label || key;
  if (from !== null && status.after && !status.after.includes(from)) throw fail(`„${status.label}“ geht nur nach „${name(status.after[0])}“`, 409, { code: 'status_rule' });
  const missing = (status.requires || []).filter((k) => !values[k]).map((k) => type.fields.find((f) => f.key === k)?.label || k);
  if (missing.length) throw fail(`Für „${status.label}“ fehlt: ${missing.join(', ')}`, 400, { code: 'status_fields' });
}

/** Some statuses (e.g. "done" of a statement) are taken early only with a reason. */
function checkClose(type, status, from, reason) {
  if (!status.confirm_unless || status.confirm_unless.includes(from) || reason) return;
  const usual = status.confirm_unless.map((k) => `„${type.statuses.find((s) => s.key === k)?.label || k}“`).join(' oder ');
  throw fail(`„${status.label}“ ohne vorher ${usual}: bitte mit einem Grund bestätigen`, 409, { code: 'confirm_reason' });
}

module.exports = { results, applyDue, moveDue, dueMet, checkStatus, checkClose };
