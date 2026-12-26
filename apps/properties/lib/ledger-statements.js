'use strict';
/**
 * Released and delivered utility statements: a back payment becomes a claim (due 30 days after receipt), a credit a credit.
 * Every version at most once; a correction books the difference to what the earlier versions booked or what of them is in the
 * opening balance, and what a later start moves there is said until a person confirms it or books it by hand. Nothing against the tenant after the deadline (§ 556 Abs. 3 S. 3 BGB); a corrected receipt date moves the due day.
 */
const { all, one } = require('./db');
const { addDays, addMonths, today } = require('./dates');
const { date, euro } = require('./format');
const cal = require('./ledger-calendar');
const offsets = require('./ledger-offsets');
const { insert, stamp, countedItems, liveItems, reverseItem, cutoffOf, settingsOf } = require('./ledger-common');

/** Every period of a tenancy with its released versions, the latest first (repair costs are a section after the result). */
function chainsOf(a) {
  const rows = all(`SELECT s.*, (SELECT coalesce(sum(amount_cents), 0) FROM utility_line l WHERE l.utility_statement = s.id AND l.kind = 'repair') AS repairs
    FROM utility_statement s WHERE s.agreement = ? AND s.status = 'released' AND s.archived_at IS NULL ORDER BY s.revision DESC, s.id DESC`, a.id);
  const chains = new Map();
  for (const s of rows) {
    const key = `${s.period_from}:${s.period_to}:${s.repairs_only}`;
    chains.set(key, [...(chains.get(key) || []), s]);
  }
  return [...chains.values()];
}

const amountOf = (s) => (s.cancel_reason ? 0 : (s.result_cents || 0) + s.repairs);
const deliveredOf = (s) => s.received_on || s.sent_on;
const manualFor = (a, year) => all("SELECT id FROM ledger_booking WHERE agreement = ? AND type IN ('utility_back', 'utility_credit') AND cancelled_at IS NULL AND json_extract(data, '$.year') = ?", a.id, year).length > 0;

/** A booking by hand for this year; counted: only one that stands in the account, not one inside the opening balance. */
const manualCounted = (a, year) => countedItems(a).some((i) => i.source === 'manual' && ['utility_back', 'utility_credit'].includes(i.kind) && i.year === year);

/**
 * Booked once and now before the start: it is taken to be part of the opening balance. That is said per year, until a person has
 * confirmed exactly this amount or has booked by hand.
 */
function movedIntoOpening(a, dropped, out) {
  const years = new Map();
  for (const i of dropped) years.set(i.year, (years.get(i.year) || 0) + i.amount_cents);
  for (const [year, cents] of years) {
    if (!cents || manualCounted(a, year) || Number(one('SELECT value FROM ledger_state WHERE key = ?', seenKey(a, year))?.value) === cents) continue;
    out.notices.push({ severity: 'warning', code: 'statement_in_opening', year, confirm: { code: 'statement_in_opening', year, amount_cents: cents },
      text: `${euro(Math.abs(cents))} ${cents < 0 ? 'Guthaben ' : ''}aus der Abrechnung ${year} gelten als im Anfangssaldo enthalten. Bitte prüfen.` });
  }
  // the same amount of a year once from the statement and once by hand (a difference booked by hand is another amount)
  const byHand = countedItems(a).filter((i) => i.source === 'manual' && ['utility_back', 'utility_credit'].includes(i.kind));
  const twice = new Set(countedItems(a).filter((i) => i.source === 'statement' && byHand.some((h) => h.year === i.year && h.amount_cents === i.amount_cents)).map((i) => i.year));
  for (const year of twice) out.notices.push({ severity: 'warning', code: 'statement_twice', year, text: `Für ${year} gibt es eine Buchung aus der Abrechnung und eine von Hand. Bitte prüfen, ob etwas doppelt ist.` });
}
const seenKey = (a, year) => `opening_seen:${a.id}:${year}`;

/**
 * → { rows to book, reversals [{ item, reason }], notices (with the year), opening: Map year → advances still inside the opening
 * balance that a person may credit }
 */
function due(a) {
  const out = { rows: [], reversals: [], notices: [], opening: new Map() };
  if (!settingsOf(a).ledger_from) return out;
  const cut = cutoffOf(a).items;
  const items = countedItems(a).filter((i) => i.source === 'statement');
  // booked once with a date before the start: part of the opening balance, whatever the statement says later
  const dropped = cut ? liveItems(a.id).filter((i) => i.source === 'statement' && i.kind !== 'advance_offset' && i.date < cut) : [];
  const old = new Set(dropped.map((i) => i.statement));
  const inOpening = (v) => !!cut && (old.has(v.id) || (!!deliveredOf(v) && deliveredOf(v) < cut));
  for (const versions of chainsOf(a)) {
    const [s] = versions;
    const ids = versions.map((v) => v.id);
    const chain = items.filter((i) => ids.includes(i.statement));
    const live = chain.filter((i) => i.kind !== 'advance_offset');
    const year = Number(s.period_to.slice(0, 4));
    const period = `${date(s.period_from)} bis ${date(s.period_to)}`;
    const notice = (code, text) => out.notices.push({ severity: 'warning', code, year, text: `Abrechnung ${s.number} (${period}): ${text}` });
    const own = live.find((i) => i.statement === s.id);
    const covered = !own && inOpening(s) && (!s.cancel_reason || !live.length);
    const standing = covered ? null : resultOf(a, s, versions, live, own, out, notice, inOpening);
    // the one rule for the countered advances: they live exactly as long as a result of the period stands in the account
    const earlier = versions.find((v) => v !== s && live.some((i) => i.statement === v.id));
    // a booking by hand stands as well, also for a statement the later start moved into the opening balance
    const byHand = manualCounted(a, year) && (!covered || ids.some((id) => old.has(id))) ? s : null;
    offsets.of(a, s, covered ? byHand : standing || byHand || earlier || null, chain.filter((i) => i.kind === 'advance_offset'), out, notice);
  }
  movedIntoOpening(a, dropped, out);
  return out;
}

/** Books what the latest version asks for. → that version when its result stands in the account, else null */
function resultOf(a, s, versions, live, own, out, notice, inOpening) {
  const year = Number(s.period_to.slice(0, 4));
  const delivered = deliveredOf(s);
  const late = (day) => day > addMonths(s.period_to, 12);
  if (own) {
    if (s.cancel_reason || !delivered || delivered === own.date) return s;
    out.reversals.push({ item: own, reason: `Zugangsdatum geändert auf ${date(delivered)}` });
    if (own.amount_cents > 0 && late(delivered)) {
      notice('statement_late', 'Zugang nach Ablauf der Abrechnungsfrist, die Nachzahlung ist nicht mehr gebucht (§ 556 Abs. 3 BGB).');
      return null;
    }
    out.rows.push(row(s, own.amount_cents, delivered, live, false));
    return s;
  }
  // what an earlier version already put into the opening balance counts as booked
  const before = versions.slice(1).find(inOpening);
  const booked = (before ? amountOf(before) : 0) + live.reduce((sum, i) => sum + i.amount_cents, 0);
  const diff = amountOf(s) - booked;
  if (!s.cancel_reason && diff > 0 && amountOf(s) > 0 && !s.received_on) { notice('statement_no_receipt', `Nachzahlung ${euro(diff)} noch nicht gebucht, das Zugangsdatum fehlt.`); return null; }
  if (diff && !s.cancel_reason && !delivered) { notice('statement_not_sent', `${euro(diff)} noch nicht gebucht, die Abrechnung ist nicht verschickt.`); return null; }
  if (diff > 0 && late(s.cancel_reason ? today() : delivered)) {
    notice('statement_late', `${euro(diff)} zu Lasten des Mieters nach Ablauf der Abrechnungsfrist, wird nicht von selbst gebucht (§ 556 Abs. 3 BGB).`);
    return null;
  }
  if (diff && manualFor(a, year)) { notice('statement_manual', `Für ${year} gibt es eine Buchung von Hand; die Abrechnung wird nicht zusätzlich gebucht.`); return null; }
  if (diff) out.rows.push(row(s, diff, delivered || today(), live, !!booked));
  return delivered || s.cancel_reason ? s : null;
}

function row(s, diff, day, live, correction) {
  const claim = diff > 0;
  const dueOn = claim ? addDays(day, 30) : day;
  const word = s.cancel_reason ? 'Storno Nebenkostenabrechnung' : correction ? 'Korrektur Nebenkostenabrechnung' : claim ? 'Nebenkosten-Nachzahlung' : 'Nebenkosten-Guthaben';
  return { class: claim ? 'claim' : 'credit', kind: claim ? 'utility_back' : 'utility_credit', month: cal.monthOf(dueOn), date: day, due_on: dueOn, amount_cents: diff, source: 'statement',
    text: `${word} ${date(s.period_from)} bis ${date(s.period_to)} (${s.number})`, statement: s.id, slot: `s:${s.id}`, year: Number(s.period_to.slice(0, 4)),
    parent_slot: correction && !claim ? live.filter((i) => i.amount_cents > 0).at(-1)?.slot || null : null };
}

/** → { created, reversed, opening } */
function post(a, actor) {
  const { rows, reversals, opening } = due(a);
  for (const r of reversals) reverseItem(r.item, actor, r.reason);
  let reversed = reversals.length;
  for (const r of rows) {
    // a row of this slot that no longer counts (start moved) is countered first: one live row per slot
    for (const stale of liveItems(a.id).filter((i) => i.slot === r.slot)) { reverseItem(stale, actor, 'Neu gebucht'); reversed += 1; }
    insert('ledger_item', { agreement: a.id, ...r, ...stamp(actor) });
  }
  return { created: rows.length, reversed, opening };
}

module.exports = { due, post, seenKey };
