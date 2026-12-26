'use strict';
/**
 * The stages of a stepped rent: positions with the reason „Staffel“ whose amount differs from the one before, one group per
 * tenancy and start day. Read from the stored positions only. `blocks` say why a group is never mailed.
 */
const { all, one } = require('./db');
const { date } = require('./format');
const { addDays } = require('./dates');

const ROWS = [['cold_rent', 'Kaltmiete'], ['service_advance', 'Betriebskosten-Vorauszahlung'], ['heating_advance', 'Heizkosten-Vorauszahlung'],
  ['parking', 'Stellplatz'], ['other', 'Zuschläge'], ['flat_fee', 'Pauschale'], ['reduction', 'Mietminderung']];

const lineOf = (t) => `${t.kind}:${t.unit ?? ''}`;
/** The same day one year later: a rent stays unchanged at least that long (§ 557a Abs. 2 BGB). */
const yearAfter = (day) => `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`;

const termsOf = (agreement) => all('SELECT * FROM term WHERE agreement = ? AND archived_at IS NULL ORDER BY valid_from, id', agreement);

const noRentBefore = (day) => `Am Tag vor dem ${date(day)} gilt kein bisheriger Betrag: bitte die Vertragspositionen prüfen.`;

/** One line in order of time → per stage { term, previous, block } */
function stagesOfLine(line) {
  const out = []; let since = null; let violated = '';
  line.forEach((t, i) => {
    const previous = line[i - 1];
    const changed = !previous || previous.amount_cents !== t.amount_cents;
    if (t.reason === 'step' && changed) {
      if (previous && !violated && t.valid_from < yearAfter(since)) {
        violated = `Die Stufe ab ${date(t.valid_from)} folgt weniger als ein Jahr auf den Stand ab ${date(since)} (§ 557a Abs. 2 BGB). Bitte die Staffel prüfen.`;
      }
      const gap = !previous || (previous.valid_to && previous.valid_to < addDays(t.valid_from, -1));
      out.push({ term: t, previous: previous || null, block: violated || (gap ? noRentBefore(t.valid_from) : '') });
    }
    if (changed) since = t.valid_from;
  });
  return out;
}

/** Why a tenancy gets no mail for a stage starting on that day. */
function stopped(a, day) {
  if (a.terminated_on && a.terminated_on < day) return `Gekündigt am ${date(a.terminated_on)}: keine automatische E-Mail.`;
  return '';
}

/** → groups of one tenancy, by day; a tenancy that ends before the day has none. */
function groupsOf(a) {
  const lines = new Map();
  for (const t of termsOf(a.id)) if (t.kind !== 'reduction') lines.set(lineOf(t), [...(lines.get(lineOf(t)) || []), t]);
  const days = new Map();
  for (const stage of [...lines.values()].flatMap(stagesOfLine)) days.set(stage.term.valid_from, [...(days.get(stage.term.valid_from) || []), stage]);
  return [...days.entries()].filter(([day]) => !a.end_on || a.end_on >= day).map(([day, stages]) => ({
    key: `${a.number}:${day}`, agreement: a, date: day, stages,
    block: stopped(a, day) || stages.find((s) => s.block)?.block || (amounts(a.id, day).rows[0].old_cents > 0 ? '' : noRentBefore(day)),
  })).sort((x, y) => x.date.localeCompare(y.date));
}

/** All stages of all tenancies from the day after `today`, earliest first; drafts are left out. */
const upcoming = (today) => all('SELECT * FROM agreement WHERE archived_at IS NULL AND coalesce(draft, 0) = 0 ORDER BY id').flatMap(groupsOf).filter((g) => g.date > today)
  .sort((x, y) => x.date.localeCompare(y.date) || x.key.localeCompare(y.key));

function find(key) {
  const [, number, day] = /^(RA-\d{4,}):(\d{4}-\d{2}-\d{2})$/.exec(String(key || '')) || [];
  const a = number && one('SELECT * FROM agreement WHERE number = ? AND archived_at IS NULL AND coalesce(draft, 0) = 0', number);
  return (a && groupsOf(a).find((g) => g.date === day)) || null;
}

/** Old (the day before) and new monthly amounts, per kind and in total. */
function amounts(agreement, day) {
  const terms = termsOf(agreement);
  const sum = (kind, on) => terms.filter((t) => t.kind === kind && t.valid_from <= on && (!t.valid_to || t.valid_to >= on)).reduce((s, t) => s + t.amount_cents, 0);
  const rows = ROWS.map(([kind, label]) => {
    const sign = kind === 'reduction' ? -1 : 1;
    return { kind, label, old_cents: sign * sum(kind, addDays(day, -1)), new_cents: sign * sum(kind, day) };
  }).filter((r) => r.kind === 'cold_rent' || r.old_cents || r.new_cents);
  return { rows, old_total_cents: rows.reduce((s, r) => s + r.old_cents, 0), total_cents: rows.reduce((s, r) => s + r.new_cents, 0) };
}

module.exports = { upcoming, find, amounts, yearAfter };
