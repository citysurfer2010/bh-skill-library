'use strict';
/**
 * The legal rules of rent adjustments that hold in all of Germany, as data: valid from, valid to, source, checked on. What depends on
 * the town is not in the code but entered in the app (lib/adjust-place-rules). A rule that is missing or has run out for a day leads to
 * no proposal. `uncertain` rules carry the hint „bitte prüfen“. Reform rules without a start are inactive.
 */
const { date } = require('./format');

const CHECKED = '2026-12-26';
/** § 558 Abs. 3 BGB: 20 % in three years, 15 % where a state ordinance lowers it. */
const CAP_PCT = [20, 15];
/** What is entered per town. */
const PLACE_KEYS = ['cap', 'rent_brake', 'rent_table'];
const rule = (key, place, value, from, to, source, more = {}) => ({ key, place, value, from, to, source, checked_on: CHECKED, uncertain: false, ...more });
/** from '': the start is not recorded · to '': no end known */
const RULES = [
  // from receipt to effect, in months
  rule('effect_modernization', '*', 3, '', '', '§ 559b Abs. 2 S. 1 BGB: ab Beginn des dritten Monats nach Zugang'),
  rule('effect_modernization_delay', '*', 6, '', '', '§ 559b Abs. 2 S. 2 Nr. 1 und 2 BGB: sechs Monate später ohne ordnungsgemäße Ankündigung oder mehr als 10 % über der angekündigten Erhöhung'),
  rule('effect_advance', '*', 2, '', '', '§ 560 Abs. 4 BGB nennt keinen Zeitpunkt: vorsichtig festgelegt auf den übernächsten Monat nach Zugang, Gegenansicht nächste Fälligkeit', { uncertain: true, disputed: true }),
  rule('index_declaration', '*', true, '', '', '§ 557b BGB: die Erklärung darf innerhalb des Jahres zugehen und wirkt frühestens nach dessen Ablauf (Fleindl, Indexierung bei der Wohnraummiete)'),
  // reform (printed paper 21/9936, number not confirmed): passed, not in force; enter `from` once it is published
  rule('index_half', '*', 3, null, '', 'Reform: Indexmiete über 3 % im Jahr nur zur Hälfte (Gebiete mit abgesenkter Kappungsgrenze)', { reform: true, review_on: '2027-01-29' }),
  rule('furnishing_surcharge', '*', true, null, '', 'Reform: Möblierungszuschlag ausweisen', { reform: true, review_on: '2027-01-29' }),
  rule('simplified_modernization', '*', 2000000, null, '', 'Reform: § 559c BGB bis 20.000 €', { reform: true, review_on: '2027-01-29' }),
];

/** Towns are compared by their name: spaces, case and the way of writing an umlaut make no difference. */
const norm = (place) => String(place || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const inForce = (r, day) => (!r.reform || !!r.from) && (!r.from || r.from <= day) && (!r.to || r.to >= day);

/** → the rule of a key for a place on a day, or null */
const ruleFor = (key, place, day, rules = RULES) => rules.find((r) => r.key === key && (r.place === '*' || norm(r.place) === norm(place)) && inForce(r, day)) || null;
const missing = (place) => (String(place || '').trim() ? `Regeln für ${String(place).trim()} fehlen` : 'Ort am Gebäude fehlt: ohne Ort gelten keine Regeln.');
/** An uncertain rule in plain words first, its source behind. */
const PLAIN = {
  cap: (r) => `Obergrenze ${r.value} % in drei Jahren: Bitte prüfen, ob ${r.value > 15 ? 'in dieser Stadt nur 15 % erlaubt sind' : 'sie in dieser Stadt gilt'}`,
  rent_brake: () => 'Mietpreisbremse: Bitte prüfen, ob sie in dieser Stadt gilt',
  effect_advance: () => 'Ab wann die neue Vorauszahlung gilt, ist umstritten: Bitte prüfen, hier steht der spätere Termin',
};
const hintOf = (r) => {
  if (!r.uncertain) return null;
  return PLAIN[r.key] ? `${PLAIN[r.key](r)}. Fundstelle: ${r.source}.` : `${r.source}: ${r.disputed ? 'umstritten' : 'nicht sicher belegt'}, bitte prüfen.`;
};
const describe = (r) => `${r.source}${r.to ? `, gilt bis ${date(r.to)}` : ''}${r.checked_on ? `, geprüft am ${date(r.checked_on)}` : ''}`;

module.exports = { RULES, CAP_PCT, PLACE_KEYS, norm, ruleFor, inForce, missing, hintOf, describe };
