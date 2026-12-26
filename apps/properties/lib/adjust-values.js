'use strict';
/** Values a person entered with their source: consumer price index, rent table value of a unit, rules of a town, settings of a tenancy. Never estimated. */
const { all, one, run, nowIso } = require('./db');
const { only, resolve, validDay } = require('./values');
const { today } = require('./dates');
const { fail } = require('./errors');
const placeRules = require('./adjust-place-rules');

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
const whole = (v, label, min, max) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw fail(`${label}: ganze Zahl von ${min} bis ${max}`);
  return n;
};

const indexValues = () => all("SELECT * FROM adjust_value WHERE kind = 'vpi' AND id IN (SELECT max(id) FROM adjust_value WHERE kind = 'vpi' GROUP BY month) ORDER BY month");
const rentTableOf = (unitId) => one("SELECT * FROM adjust_value WHERE kind = 'rent_table' AND unit = ? ORDER BY as_of DESC, id DESC", unitId);
const settingOf = (agreementId) => one('SELECT * FROM adjust_setting WHERE agreement = ?', agreementId) || { index_base_month: null, increase_agreed: null };

function list() {
  const units = all("SELECT v.*, u.number AS unit_number FROM adjust_value v JOIN unit u ON u.id = v.unit WHERE v.kind = 'rent_table' ORDER BY v.id DESC");
  return { index: indexValues(), rent_table: units.filter((v, i) => units.findIndex((x) => x.unit === v.unit) === i), place_rules: placeRules.list() };
}

/** input: { kind: 'vpi', month, value_milli, base_year, source, as_of } or { kind: 'rent_table', unit, per_sqm_cents, field, edition, source, as_of } — a person only. kind 'place_rule': lib/adjust-place-rules */
function save(input, actor) {
  if (input?.kind === 'place_rule') { placeRules.save(input, actor); return list(); }
  const vpi = input?.kind === 'vpi';
  if (!vpi && input?.kind !== 'rent_table') throw fail('kind ist vpi, rent_table oder place_rule');
  only(input, ['kind', 'source', 'as_of', ...(vpi ? ['month', 'value_milli', 'base_year'] : ['unit', 'per_sqm_cents', 'field', 'edition'])]);
  const source = text(input.source);
  if (!source) throw fail('Quelle (Fundstelle) fehlt');
  if (!validDay(String(input.as_of)) || input.as_of > today()) throw fail('Stand: Datum als JJJJ-MM-TT, nicht in der Zukunft');
  const row = { kind: input.kind, source, as_of: input.as_of, created_by: actor.email, created_at: nowIso() };
  if (vpi) {
    if (!MONTH.test(input.month) || input.month >= today().slice(0, 7)) throw fail('Monat als JJJJ-MM, ein abgeschlossener Monat');
    Object.assign(row, { month: input.month, value_milli: whole(input.value_milli, 'Indexwert in Tausendsteln (121,7 = 121700)', 1000, 1000000), base_year: whole(input.base_year, 'Basisjahr', 1990, 2100) });
  } else {
    const field = text(input.field);
    if (!field) throw fail('Einordnung im Mietspiegel fehlt (Feld, Spanne)');
    const edition = text(input.edition);
    if (!edition) throw fail('Ausgabe des Mietspiegels fehlt (z. B. wie in den Regeln genannt)');
    Object.assign(row, { unit: resolve('unit', input.unit).id, per_sqm_cents: whole(input.per_sqm_cents, 'Wert je m² in Cent', 1, 100000), field, edition });
  }
  const keys = Object.keys(row);
  run(`INSERT INTO adjust_value (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => row[k]));
  return list();
}

/** input: { index_base_month, increase_agreed (text: what the contract or an agreement allows for a fixed term) } — a person only */
function saveSetting(ref, input, actor) {
  only(input, ['index_base_month', 'increase_agreed']);
  const a = resolve('agreement', ref);
  const next = { ...settingOf(a.id), ...input };
  if (next.index_base_month && !MONTH.test(next.index_base_month)) throw fail('Basismonat als JJJJ-MM');
  run(`INSERT INTO adjust_setting (agreement, index_base_month, increase_agreed, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (agreement) DO UPDATE SET index_base_month = excluded.index_base_month, increase_agreed = excluded.increase_agreed, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  a.id, next.index_base_month || null, text(next.increase_agreed) || null, actor.email, nowIso());
  return { agreement: a.number, ...settingOf(a.id) };
}

module.exports = { indexValues, rentTableOf, settingOf, list, save, saveSetting };
