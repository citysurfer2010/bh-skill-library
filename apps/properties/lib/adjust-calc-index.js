'use strict';
/** Index rent (§ 557b BGB): old rent × new index / old index, only from stored index values with their source. Pure. */
const { euro, date } = require('./format');
const rules_ = require('./adjust-rules');
const cal = require('./adjust-calendar');
const history = require('./adjust-history');
const { result, done } = require('./adjust-result');

const monthName = (m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const points = (v) => (v.value_milli / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 3 });

/** input: { today, place, start_on, terms, base_month, values: [{ month, value_milli, base_year, source, as_of }], blockers, rules? } */
function index(input) {
  const { today, place, terms, values = [], rules = rules_.RULES } = input;
  const out = result('index', { blockers: [...(input.blockers || [])] });
  const current = history.rentOn(terms, today) || history.rentOn(terms, input.start_on);
  if (!current) { out.blockers.push('Keine Kaltmiete erfasst.'); return done(out); }
  out.old_cents = current.amount_cents;
  const since = history.lastChange(terms, today > input.start_on ? today : input.start_on);
  const free = cal.nextFirst(cal.after(since, 12));
  // the declaration may arrive within the year; it never takes effect before the year is over
  const within = rules_.ruleFor('index_declaration', '*', today, rules);
  const send = cal.latest(today, within ? cal.monthStart(free, -2) : cal.after(since, 12));
  Object.assign(out, { send_from: send, effective_on: cal.latest(cal.monthStart(send, 2), free) });
  out.lines.push(`Die Kaltmiete von ${euro(current.amount_cents)} gilt seit dem ${date(since)} und muss ein Jahr unverändert bleiben, also bis vor dem ${date(free)}.`,
    `Geht das Schreiben am ${date(send)} zu, gilt die neue Miete ab ${date(out.effective_on)}.`);
  if (!input.base_month) { out.blockers.push('Basismonat des Index aus dem Vertrag eintragen.'); out.codes.push('base_month_missing'); return done(out); }
  const base = values.find((v) => v.month === input.base_month);
  const next = values.filter((v) => v.month < today.slice(0, 7)).sort((a, b) => a.month.localeCompare(b.month)).at(-1);
  if (!base) out.blockers.push(`VPI-Wert für ${monthName(input.base_month)} mit Quelle eintragen.`);
  if (!next || next.month <= input.base_month) out.blockers.push('Kein neuerer VPI-Wert eingetragen.');
  if (!base || !next || next.month <= input.base_month) { out.codes.push('vpi_missing'); return done(out); }
  if (base.base_year !== next.base_year) { out.blockers.push('Die VPI-Werte haben verschiedene Basisjahre: bitte beide auf derselben Basis eintragen.'); return done(out); }
  const amount = cal.floorShare(current.amount_cents, next.value_milli, base.value_milli);
  const percent = (cal.floorShare(next.value_milli - base.value_milli, 10000, base.value_milli) / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 });
  out.index = { base: { month: base.month, value_milli: base.value_milli }, next: { month: next.month, value_milli: next.value_milli }, base_year: base.base_year, percent, free };
  out.lines.push(`Verbraucherpreisindex (Basis ${base.base_year} = 100): ${monthName(base.month)} ${points(base)} (${base.source}, abgerufen ${date(base.as_of)}), ${monthName(next.month)} ${points(next)} (${next.source}, abgerufen ${date(next.as_of)}).`,
    `${euro(current.amount_cents)} × ${points(next)} / ${points(base)} = ${euro(amount)} (Veränderung ${percent} %).`);
  if (next.month < cal.monthStart(today, -3).slice(0, 7)) out.notes.push(`Der neueste eingetragene VPI-Wert ist von ${monthName(next.month)}: bitte nach neueren Werten sehen.`);
  if (amount < current.amount_cents) { out.blockers.push(`Der Index ist gesunken: keine Erhöhung. Der Mieter kann eine Senkung auf ${euro(amount)} verlangen.`); return done(out); }
  if (amount === current.amount_cents) { out.blockers.push('Der Index ergibt keine Änderung.'); return done(out); }
  // the reform is not calculated by guesswork: once it is in force a person checks
  if (rules_.ruleFor('index_half', place, send, rules)) {
    const cap = rules_.ruleFor('cap', place, send, rules);
    if (!cap) { out.blockers.push(rules_.missing(place)); out.codes.push('rule_missing'); }
    else if (cap.value < 20) out.blockers.push('Neue Regel zur Indexmiete gilt: die Berechnung bitte prüfen.');
  }
  out.new_cents = amount; out.max_cents = amount;
  return done(out);
}

module.exports = { index, monthName, points };
