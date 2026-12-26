'use strict';
/** Hints of one account. They only say something: nothing is dunned, sent or terminated. */
const { today, addMonths, days } = require('./dates');
const { euro, date } = require('./format');
const cal = require('./ledger-calendar');
const soll = require('./ledger-soll');
const statements = require('./ledger-statements');
const reconcile = require('./ledger-reconcile');
const { MONTHLY } = require('./ledger-allocate');
const { one } = require('./db');
const { isSetUp, countedItems, orphans, numberOf } = require('./ledger-common');

const warn = (code, text) => ({ severity: 'warning', code, text });
const info = (code, text) => ({ severity: 'info', code, text });
const label = (month) => `${month.slice(5)}.${month.slice(0, 4)}`;
const monthlyOf = (a, month) => soll.monthRows(a, month).rows.reduce((s, r) => s + r.amount_cents, 0);

/** The last three payments are off by the same amount. A payment near the end of a month is meant for the next one. */
function deviation(a, state) {
  const paid = state.shares.filter((s) => s.payment_cents > 0).slice(-3);
  if (paid.length < 3) return [];
  const months = paid.map((s) => (Number(s.booked_on.slice(8)) >= 20 ? cal.nextMonth(cal.monthOf(s.booked_on)) : cal.monthOf(s.booked_on)));
  if (new Set(months).size < 3) return [];
  const diffs = paid.map((s, i) => s.amount_cents - monthlyOf(a, months[i]));
  if (!diffs[0] || diffs.some((d) => d !== diffs[0])) return [];
  return [warn('same_deviation', `Zahlt seit ${label(months[0])} ${euro(Math.abs(diffs[0]))} zu ${diffs[0] < 0 ? 'wenig' : 'viel'}.`)];
}

/** Arrears of one month's rent, and what § 543 Abs. 2 Nr. 3 BGB names: a hint to look, never a step taken. */
function arrears(a, state, now) {
  // the agreed monthly rent: neither the reduced one nor the part of a month of moving in or out
  const day = now < a.start_on ? a.start_on : a.end_on && a.end_on < now ? a.end_on : now;
  const rent = soll.agreedOn(soll.termsOf(a), day);
  if (!(rent > 0)) return [];
  const out = [];
  const overdue = state.open.filter((c) => c.overdue && MONTHLY.includes(c.kind));
  const sum = overdue.reduce((s, c) => s + c.open, 0);
  if (state.overdue_cents >= rent) out.push(warn('arrears', `Rückstand ${euro(state.overdue_cents)}: mindestens eine Monatsmiete.`));
  const of = (month) => overdue.filter((c) => c.month === month).reduce((s, c) => s + c.open, 0);
  const twoInRow = [...new Set(overdue.map((c) => c.month))].some((m) => of(cal.nextMonth(m)) > 0 && of(m) + of(cal.nextMonth(m)) > rent);
  if (twoInRow || sum >= 2 * rent) out.push(warn('termination_level', `Der Mietrückstand von ${euro(sum)} erreicht die Grenze des § 543 Abs. 2 Nr. 3 BGB. Nur ein Hinweis: bitte selbst prüfen.`));
  return out;
}

function unpaidByTenth(a, state, now) {
  const month = cal.monthOf(now);
  if (Number(now.slice(8)) <= 10) return [];
  const open = state.open.filter((c) => c.month === month && MONTHLY.includes(c.kind) && c.due <= now);
  if (!open.length || state.shares.some((s) => s.payment_cents > 0 && s.booked_on >= `${cal.nextMonth(month, -1)}-20`)) return [];
  return [warn('nothing_by_tenth', `Für ${label(month)} ist bis zum 10. keine Zahlung eingegangen.`)];
}

/** Three years from the end of the year the claim fell due (§§ 195, 199 BGB). */
function limitation(state, now) {
  const soon = state.open.filter((c) => c.kind !== 'opening').map((c) => ({ c, end: `${Number(c.due.slice(0, 4)) + 3}-12-31` })).filter((x) => days(now, x.end) <= 91);
  if (!soon.length) return [];
  const first = soon.map((x) => x.end).sort()[0];
  const sum = soon.reduce((s, x) => s + x.c.open, 0);
  return [warn('limitation', first < now ? `${euro(sum)} sind möglicherweise verjährt (seit ${date(first)}).` : `${euro(sum)} verjähren am ${date(first)}.`)];
}

/** The opening balance is one sum: how old its parts are is not known here. */
function openingAge(state) {
  const sum = state.open.filter((c) => c.kind === 'opening').reduce((s, c) => s + c.open, 0);
  return sum ? [info('opening_age', `Anfangssaldo ${euro(sum)}: Alter unbekannt. Verjährung selbst prüfen.`)] : [];
}

/** Unpaid advances inside the opening balance, proposed as a credit a person confirms; dependent credits without their claim. */
function references(a, due) {
  const out = [];
  if (one('SELECT 1 FROM ledger_state WHERE key = ?', `failed:${a.id}`)) out.push(warn('run_failed', 'Der Lauf für dieses Konto ist gescheitert: es wird nichts Neues gebucht. Bitte melden.'));
  for (const [year, cents] of due.opening) {
    const confirmed = -countedItems(a).filter((i) => i.kind === 'opening_offset' && i.year === year).reduce((s, i) => s + i.amount_cents, 0);
    if (cents > confirmed) out.push({ ...warn('statement_opening_offset', `Die Abrechnung ${year} enthält ${euro(cents - confirmed)} nicht gezahlte Vorauszahlungen, die vermutlich im Anfangssaldo stecken. Bitte prüfen und als Gutschrift bestätigen.`),
      proposal: { type: 'opening_offset', year, amount_cents: cents - confirmed } });
  }
  for (const i of orphans(a).filter((x) => x.kind === 'waiver')) out.push(warn('credit_without_claim', `${numberOf('item', i.id)} (Erlass ${euro(-i.amount_cents)}) zählt nicht: die Forderung ist nicht mehr im Konto.`));
  return out;
}

function noticesOf(a, state, now = today()) {
  if (!isSetUp(a)) return [];
  const due = statements.due(a);
  const out = [...deviation(a, state), ...arrears(a, state, now), ...unpaidByTenth(a, state, now), ...limitation(state, now), ...openingAge(state), ...due.notices, ...references(a, due), ...reconcile.noticesOf(a, state)];
  if (a.terminated_on && !a.end_on) out.push(warn('no_end', 'Gekündigt, aber ohne Vertragsende: Die Sollstellung läuft weiter. Bitte das Ende eintragen.'));
  const reductions = soll.reductionsOf(a);
  const covered = reductions.length ? cal.monthsBetween(state.items[0]?.month || cal.monthOf(now), cal.monthOf(now)).filter((m) => soll.monthRows(a, m, undefined, reductions).blocked.length) : [];
  if (covered.length) out.push(warn('reduction_twice', `Für ${covered.map(label).join(', ')} gibt es eine Mietposition „Mietminderung“: die erfasste Minderung wird dort nicht zusätzlich gebucht.`));
  const disputed = reductions.filter((r) => r.disputed).map((r) => r.id);
  const amount = -state.items.filter((i) => disputed.includes(i.booking)).reduce((s, i) => s + i.amount_cents, 0);
  if (amount) out.push(info('disputed_reduction', `${euro(amount)} Mietminderung sind strittig und dem Mieter vorläufig gutgeschrieben.`));
  if (state.broken.length) out.push(warn('plan_broken', 'Ein Ratenplan passt nicht mehr zum geänderten Betrag und gilt nicht. Bitte stornieren und neu anlegen.'));
  if (a.end_on && a.end_on < addMonths(now, -6) && state.balance < 0) out.push(info('credit_after_end', `Beendet mit ${euro(-state.balance)} Guthaben des Mieters: Auszahlung prüfen.`));
  return out;
}

module.exports = { noticesOf };
