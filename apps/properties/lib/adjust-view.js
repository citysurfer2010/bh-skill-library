'use strict';
/** Lists, one adjustment, and the rent development of a tenancy. Reads only. */
const { all, one } = require('./db');
const events = require('./events');
const { resolve } = require('./values');
const { today, addDays } = require('./dates');
const { date, euro } = require('./format');
const { tenantsOn, dayOf } = require('./computed');
const { sharesOf } = require('./ledger-state');
const placeRules = require('./adjust-place-rules');
const facts = require('./adjust-facts');
const store = require('./adjust-store');
const { holdOf, lateOf } = require('./adjust-hold');
const { recheck } = require('./adjust-recheck');

const VIEWS = { possible: 'Jetzt möglich', soon: 'Demnächst', waiting: 'Wartet auf Zustimmung', todo: 'Erledigen', effective: 'Wirksam', blocked: 'Gesperrt', all: 'Alle' };
const RENT = ['step', 'index', 'comparable'];
/** Potential is rent only: advances follow the costs. */
const potential = (type, old, next) => (RENT.includes(type) && type !== 'step' && next > old ? next - old : 0);
/** What an entry still brings: nothing once refused, run out, effective or discarded; after a partial consent only that part. */
const brings = (r) => (['rejected', 'expired', 'effective', 'discarded'].includes(r.status) ? 0 : potential(r.type, r.old_cents, r.consented_cents ?? r.new_cents));
const money = (cents) => ({ potential_month_cents: cents, potential_year_cents: cents * 12 });
const agreementNo = (id) => one('SELECT number FROM agreement WHERE id = ?', id).number;

function shown(r) {
  const calc = JSON.parse(r.calc);
  return { number: r.number, version: r.version, agreement: agreementNo(r.agreement), type: r.type, type_label: store.TYPES[r.type], term_kind: r.term_kind, status: r.status, status_label: store.STATUS[r.status], needs_consent: store.CONSENT.includes(r.type),
    old_cents: r.old_cents, new_cents: r.new_cents, consented_cents: r.consented_cents, send_from: r.send_from, effective_on: r.effective_on, sent_on: r.sent_on, received_on: r.received_on,
    consent_until: r.consent_until, sue_until: r.sue_until, consent_on: r.consent_on, discard_reason: r.discard_reason, shipment: r.shipment, term: r.term_number, justification: r.justification,
    document_ref: r.document_ref, positions: store.positionsOf(r), termination_answer: r.termination_answer, rest_closed_at: r.rest_closed_at,
    rest_open_cents: r.type === 'comparable' && !r.rest_closed_at && r.consented_cents !== null && r.consented_cents < r.new_cents ? r.new_cents - r.consented_cents : 0, lines: calc.lines, notes: calc.notes, ...money(brings(r)) };
}

/** A payment of the new total can be a consent: a hint only, never an entry. */
function paid(r) {
  if (!r.received_on || r.status === 'discarded') return { paid_new: null, consent_hint: null };
  const a = one('SELECT * FROM agreement WHERE id = ?', r.agreement);
  const total = all('SELECT kind, amount_cents, valid_from, valid_to FROM term WHERE agreement = ? AND archived_at IS NULL', r.agreement)
    .filter((t) => t.valid_from <= r.effective_on && (!t.valid_to || t.valid_to >= r.effective_on)).reduce((s, t) => s + (t.kind === 'reduction' ? -1 : 1) * t.amount_cents, 0);
  const expected = r.term_number ? total : total + r.new_cents - r.old_cents;
  const last = sharesOf(a).filter((s) => s.payment_cents > 0 && s.booked_on >= r.received_on).at(-1);
  const hit = !!last && last.payment_cents === expected;
  return { paid_new: last ? hit : null, consent_hint: hit && r.status === 'delivered' && store.CONSENT.includes(r.type)
    ? `Am ${date(last.booked_on)} ging der neue Gesamtbetrag ${euro(expected)} ein: das kann eine Zustimmung sein. Bitte prüfen und selbst eintragen.` : null };
}

/** One row per position that can change, and one per adjustment that exists. */
function rowsOf(a, now, records) {
  const f = facts.factsOf(a, now);
  const own = records.filter((r) => r.agreement === a.id);
  const head = { agreement: a.number, tenants: tenantsOn(a.id, dayOf(a, now)), place: f.place, unit: f.unit?.number || null };
  const rows = own.map((r) => {
    const held = ['effective', 'discarded'].includes(r.status) ? null : holdOf(r, a, r.effective_on);
    // before anything is sent, and after a refusal, only the end of the tenancy holds it: a notice is no question there
    const why = held && (held.code === 'ended' || ['sent', 'delivered', 'consented', 'partly_consented'].includes(r.status)) ? held : null;
    const late = lateOf(r, a);
    const over = ['rejected', 'expired'].includes(r.status) && r.sue_until < now ? ['Die Klagefrist ist vorbei: bitte verwerfen, dann kann neu vorgeschlagen werden.'] : [];
    return { ...head, ...shown(r), blockers: [...(why ? [why.message] : []), ...(late ? [late] : []), ...over], hold: why?.code || (late ? 'late' : null) };
  });
  const running = !a.end_on || a.end_on >= now;
  for (const type of running ? facts.typesOf(f) : []) {
    const calc = facts.calculate(f, type);
    if (!calc || (type === 'step' && !calc.effective_on) || own.some((r) => !['effective', 'discarded'].includes(r.status) && store.overlaps(r, calc))) continue;
    // the reasons that close a type for good are only shown where an adjustment could be expected
    rows.push({ ...head, number: null, type, type_label: store.TYPES[type], term_kind: calc.term_kind, status: null, status_label: null, old_cents: calc.old_cents, new_cents: calc.new_cents, max_cents: calc.max_cents,
      send_from: calc.send_from, effective_on: calc.effective_on, lines: calc.lines, notes: calc.notes, blockers: calc.blockers, codes: calc.codes || [], possible: calc.possible, ...money(calc.possible ? potential(type, calc.old_cents, calc.new_cents) : 0) });
  }
  return rows;
}

function viewsOf(row, now) {
  const soon = addDays(now, 90);
  const out = ['all'];
  if (row.number) {
    if (row.status === 'proposed') out.push('possible');
    if (['sent', 'delivered'].includes(row.status)) out.push('waiting');
    // somebody has to do something: send, answer, or take a question up
    if (row.status === 'checked' || (['rejected', 'expired'].includes(row.status) && !row.rest_closed_at) || row.hold) out.push('todo');
    if (row.blockers.length) out.push('blocked');
    if (row.status === 'effective') out.push('effective');
  } else if (row.type === 'step') {
    if (row.effective_on && row.effective_on <= soon) out.push('soon');
  } else if (row.possible) {
    if (row.send_from <= now) out.push('possible'); else if (row.send_from <= soon) out.push('soon');
  } else if (row.blockers.length) out.push('blocked');
  return out;
}

/** query: { view, q } */
function list(query = {}) {
  const now = today();
  recheck();
  const records = store.all();
  const rows = all('SELECT * FROM agreement WHERE archived_at IS NULL AND coalesce(draft, 0) = 0 ORDER BY id').flatMap((a) => rowsOf(a, now, records)).map((r) => ({ ...r, views: viewsOf(r, now) }));
  const q = String(query.q || '').trim().toLowerCase();
  const found = rows.filter((r) => !q || `${r.number || ''} ${r.agreement} ${r.tenants} ${r.type_label}`.toLowerCase().includes(q));
  const view = VIEWS[query.view] ? query.view : 'all';
  const items = found.filter((r) => r.views.includes(view));
  return { view, views: Object.entries(VIEWS).map(([key, label]) => ({ key, label, count: found.filter((r) => r.views.includes(key)).length })), items: query.limit ? items.slice(0, Number(query.limit) || 25) : items,
    total: items.length, ...money(items.reduce((s, r) => s + r.potential_month_cents, 0)), rules: placeRules.all() };
}

function detail(ref) {
  recheck();
  const r = store.rowOf(ref);
  // the row as the list shows it: with tenants, place and what holds it
  const row = rowsOf(one('SELECT * FROM agreement WHERE id = ?', r.agreement), today(), [r]).find((x) => x.number === r.number);
  return { ...row, ...paid(r), events: events.list([['rent_adjustment', r.id]]) };
}

/** „Mietentwicklung“ at the tenancy: the positions over time, what is next, the adjustments. */
function development(ref) {
  const a = resolve('agreement', ref);
  const now = today();
  recheck();
  const records = store.all();
  const history = all('SELECT number, kind, amount_cents, valid_from, valid_to, reason, note FROM term WHERE agreement = ? AND archived_at IS NULL ORDER BY valid_from, id', a.id);
  const rows = rowsOf(a, now, records);
  const open = rows.filter((r) => !r.number);
  return { agreement: a.number, history, setting: require('./adjust-values').settingOf(a.id), next: open, adjustments: rows.filter((r) => r.number), ...money(rows.reduce((s, r) => s + r.potential_month_cents, 0)) };
}

module.exports = { list, detail, development, VIEWS };
