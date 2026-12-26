'use strict';
/** What the calculators need about a tenancy, from the stored rows; and what forbids an adjustment at all. Reads only. */
const { all, one } = require('./db');
const { unitsOf, dayOf } = require('./computed');
const { date } = require('./format');
const values = require('./adjust-values');
const placeRules = require('./adjust-place-rules');
const { comparable } = require('./adjust-calc-comparable');
const { index } = require('./adjust-calc-index');
const { staffel, modernization } = require('./adjust-calc-other');
const { ADVANCES, advanceOf } = require('./adjust-advance');

function factsOf(a, today) {
  const unit = unitsOf(a, dayOf(a, today))[0] || null;
  const building = unit && one('SELECT * FROM building WHERE id = ?', unit.building);
  const terms = all('SELECT * FROM term WHERE agreement = ? AND archived_at IS NULL ORDER BY valid_from, id', a.id);
  const cold = terms.filter((t) => t.kind === 'cold_rent' && (!t.unit || t.unit === unit?.id));
  return { a, today, unit, place: building?.city?.trim() || '', terms, cold, coldUnit: cold.at(-1)?.unit || null, setting: values.settingOf(a.id),
    // a stepped rent bars other increases only while it runs (§ 557a Abs. 2 BGB); without any entered step its end is unknown
    stepped: cold.some((t) => t.reason === 'step' && t.valid_from > today) || (a.rent_adjustment === 'stepped' && !cold.some((t) => t.reason === 'step')), indexed: a.rent_adjustment === 'index' };
}

/** A fixed term allows an increase only if the contract or an agreement says so (§ 557 Abs. 3 BGB). */
const needsAgreement = (f, type) => type === 'comparable' && !!f.a.end_on && !f.a.terminated_on && !f.setting.increase_agreed;

/** → sentences: why this tenancy gets no adjustment of this type */
function blockersOf(f, type, inputs = {}) {
  const { a, today, unit } = f;
  const out = [];
  if (a.draft) out.push('Das Mietverhältnis ist ein Entwurf.');
  if (a.archived_at) out.push('Das Mietverhältnis ist archiviert.');
  if (a.terminated_on) out.push(`Gekündigt am ${date(a.terminated_on)}.`);
  if (a.end_on && a.end_on < today) out.push(`Mietende am ${date(a.end_on)}.`);
  if (!unit) out.push('Am Mietverhältnis fehlt die Einheit.');
  if (['comparable', 'modernization', 'index'].includes(type)) {
    if (unit && unit.kind !== 'flat') out.push('Nur für Wohnraum.');
    const kind = type === 'index' ? null : f.stepped ? 'Staffelmiete' : f.indexed && type === 'comparable' ? 'Indexmiete' : null;
    if (kind) out.push(`Während einer ${kind} ausgeschlossen (§§ 557a, 557b BGB).`);
  }
  if (type === 'modernization' && f.indexed && !inputs.index_exception) {
    out.push('Bei Indexmiete nur, wenn der Vermieter die Maßnahme nicht zu vertreten hat oder sie nach § 555b Nr. 1a BGB geschieht (§ 557b Abs. 2 S. 2 BGB): bitte den Ausnahmegrund eintragen.');
  }
  if (type === 'comparable' && [a.utility_arrangement, a.heating_arrangement].includes('inclusive')) {
    out.push('Inklusivmiete: der Mietspiegel nennt Nettokaltmieten. Ohne ausgewiesenen Betriebskostenanteil kein Vergleich.');
  }
  if (needsAgreement(f, type)) {
    out.push(`Das Mietverhältnis ist befristet bis ${date(a.end_on)}. Erhöhen lässt sich die Miete nur, wenn der Vertrag oder eine Vereinbarung das zulässt (§ 557 Abs. 3 BGB): bitte diese Vereinbarung am Mietverhältnis eintragen.`);
  }
  return out;
}

/** A position of this kind already starts after today: nothing on top of it. */
function coming(f, kind, unit) {
  const next = f.terms.find((t) => t.kind === kind && (t.unit ?? null) === (unit ?? null) && t.valid_from > f.today && t.valid_from > f.a.start_on);
  return next ? [`Ab ${date(next.valid_from)} ist schon eine neue Position erfasst.`] : [];
}

/**
 * The index month the current rent stands on: that of the last index adjustment made here, else the entered one. An index step
 * entered by hand after the month was entered would be counted twice, so it asks for the month again.
 */
function indexBase(f) {
  const made = one("SELECT calc FROM adjust WHERE agreement = ? AND type = 'index' AND term_number IS NOT NULL ORDER BY effective_on DESC, id DESC", f.a.id);
  const month = [made && JSON.parse(made.calc).index?.next.month, f.setting.index_base_month].filter(Boolean).sort().at(-1) || null;
  const last = f.cold.filter((t) => t.reason === 'index').at(-1);
  const own = last && one('SELECT 1 FROM adjust WHERE term_number = ?', last.number);
  if (last && !own && String(f.setting.updated_at || '').slice(0, 10) < last.valid_from) return { month, problem: `Seit ${date(last.valid_from)} gilt eine Indexanpassung: bitte den Basismonat dazu neu eintragen.` };
  return { month };
}

/** → calculation of one type for a tenancy; inputs: the hand entries of a modernisation */
function calculate(f, type, inputs = {}) {
  let out;
  if (type === 'advance') out = advanceOf(f, blockersOf(f, type), coming);
  else {
    const unit = f.coldUnit;
    const base = { today: f.today, place: f.place, start_on: f.a.start_on, terms: f.cold, area_sqm: f.unit?.area_sqm, rules: placeRules.all(), blockers: [...blockersOf(f, type, inputs), ...(type === 'step' ? [] : coming(f, 'cold_rent', unit))] };
    if (type === 'comparable') {
      const entry = f.unit ? values.rentTableOf(f.unit.id) : null;
      out = comparable({ ...base, reference: entry });
      out.reference = entry && { ...entry, qualified: out.qualified };
      out.basis_key = `comparable:${entry?.id || 0}:${f.cold.at(-1)?.number || ''}`;
    } else if (type === 'index') {
      const basis = indexBase(f);
      if (basis.problem) base.blockers.push(basis.problem);
      out = index({ ...base, base_month: basis.month, values: values.indexValues() });
      out.basis_key = `index:${out.index?.next.month || ''}`;
    } else if (type === 'modernization') out = modernization({ ...base, ...inputs });
    else out = staffel(base);
    out = { ...out, term_kind: 'cold_rent', unit };
  }
  if (out && needsAgreement(f, type)) out = { ...out, codes: [...(out.codes || []), 'agreement_needed'] };
  if (out && f.a.end_on && out.effective_on > f.a.end_on) {
    out = { ...out, possible: false, blockers: [...new Set([...out.blockers, `Die Änderung würde erst nach dem Mietende am ${date(f.a.end_on)} wirken.`])] };
  }
  return out;
}

/** The ways this tenancy can change at all. */
function typesOf(f) {
  const rent = f.stepped ? 'step' : f.indexed ? 'index' : 'comparable';
  return [rent, ...(Object.values(ADVANCES).some((field) => f.a[field] === 'prepayment') ? ['advance'] : [])];
}

module.exports = { factsOf, blockersOf, coming, calculate, typesOf };
