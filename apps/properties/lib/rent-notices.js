'use strict';
/** What was mailed for which position, and the claim that makes it happen once. */
const { all, one, run, tx } = require('./db');
const clock = require('./clock');
const { addMonths } = require('./dates');
const { date } = require('./format');
const { accountOf, unitsOf } = require('./computed');
const { amounts } = require('./rent-steps');

const STALE_MS = 10 * 60_000; // a claim without an outcome is taken up again no sooner than this
const CHANGED = 'Betrag oder Datum wurde nach dem Versand geändert: keine zweite E-Mail, bitte den Mieter selbst informieren.';

const rowsOf = (agreement) => all('SELECT * FROM rent_notice WHERE agreement = ? ORDER BY valid_from, term', agreement);
const rowOf = (t) => one('SELECT * FROM rent_notice WHERE term = ? AND valid_from = ? AND amount_cents = ?', t.id, t.valid_from, t.amount_cents) || null;
const isClaimFresh = (r) => r.state === 'sending' && clock.now() - Date.parse(r.claimed_at) < STALE_MS;

/**
 * Something (perhaps) went out for this tenancy that no longer fits the group: another amount or start within a year of it,
 * or another position of the same day. Never mailed a second time.
 */
function changedSince(group) {
  const part = (r) => group.stages.some(({ term: t }) => r.term === t.id && r.valid_from === t.valid_from && r.amount_cents === t.amount_cents);
  const near = (r, t) => r.valid_from === t.valid_from
    || (r.kind === t.kind && (r.unit ?? null) === (t.unit ?? null) && r.valid_from > addMonths(t.valid_from, -12) && r.valid_from < addMonths(t.valid_from, 12));
  const rows = rowsOf(group.agreement.id).filter((r) => ['sent', 'unclear', 'sending'].includes(r.state));
  const mine = rows.filter(part).length;
  // a position added to a day that was mailed counts as a change too
  const added = mine > 0 && mine < group.stages.length;
  return added || rows.some((r) => !part(r) && group.stages.some(({ term: t }) => near(r, t))) ? CHANGED : '';
}

/** Rows of sent mails whose position is gone or different now. */
const outdated = (today) => all(`SELECT r.*, a.number FROM rent_notice r JOIN agreement a ON a.id = r.agreement LEFT JOIN term t ON t.id = r.term
  WHERE r.state IN ('sent', 'unclear', 'sending') AND r.valid_from > ? AND (t.id IS NULL OR t.archived_at IS NOT NULL OR t.valid_from <> r.valid_from OR t.amount_cents <> r.amount_cents)`, today)
  .map((r) => ({ agreement: r.agreement, number: r.number, date: r.valid_from, text: `Die am ${date(String(r.sent_at || r.claimed_at).slice(0, 10))} angekündigte Stufe ab ${date(r.valid_from)} wurde geändert oder entfernt: bitte den Mieter informieren.` }));

/** All positions of the group at once, or none: false when one is mailed, unclear, discarded or being sent right now. */
function claim(group, facts) {
  return tx(() => {
    const rows = group.stages.map((s) => rowOf(s.term));
    if (rows.every((r) => r?.state === 'sent') || rows.some((r) => r && (['unclear', 'discarded'].includes(r.state) || isClaimFresh(r)))) return false;
    for (const { term: t } of group.stages) {
      run(`INSERT INTO rent_notice (term, valid_from, amount_cents, agreement, kind, unit, state, claimed_at, total_cents, iban) VALUES (?, ?, ?, ?, ?, ?, 'sending', ?, ?, ?)
        ON CONFLICT (term, valid_from, amount_cents) DO UPDATE SET state = 'sending', note = '', claimed_at = excluded.claimed_at, total_cents = excluded.total_cents, iban = excluded.iban`,
      t.id, t.valid_from, t.amount_cents, group.agreement.id, t.kind, t.unit ?? null, clock.now().toISOString(), facts?.notice.total_cents ?? null, facts?.iban || '');
    }
    return true;
  });
}

/** True only while a run holds the claim on every position: without it BH Versand gets no text. */
const claimed = (group) => group.stages.every((s) => { const r = rowOf(s.term); return !!r && isClaimFresh(r); });

/** sent_at comes from BH Versand: the day the mail really went. */
function record(group, { state, shipment = '', note = '', sent_at: sentAt }) {
  for (const { term: t } of group.stages) {
    run("UPDATE rent_notice SET state = ?, shipment = CASE WHEN ? = '' THEN shipment ELSE ? END, note = ?, sent_at = ? WHERE term = ? AND valid_from = ? AND amount_cents = ?",
      state, shipment, shipment, String(note).slice(0, 300), state === 'sent' ? sentAt || clock.now().toISOString() : null, t.id, t.valid_from, t.amount_cents);
  }
}

/** The stored state of a group: the weakest of its positions, null when nothing was tried. */
function stateOf(group) {
  const rows = group.stages.map((s) => rowOf(s.term)).filter(Boolean);
  return ['discarded', 'unclear', 'failed', 'sending', 'sent'].map((s) => rows.find((r) => r.state === s)).find(Boolean) || null;
}

const MISMATCH = 'In der verschickten E-Mail stehen ein anderer Gesamtbetrag oder ein anderes Mietkonto als heute erfasst: bitte den Mieter informieren.';

/** Sent (or perhaps sent) with another total or account than what counts today → text or ''. */
function mismatch(group) {
  const row = group.stages.map((s) => rowOf(s.term)).find((r) => r && ['sent', 'unclear'].includes(r.state) && r.total_cents !== null);
  if (!row) return '';
  const a = group.agreement;
  const iban = accountOf(a, unitsOf(a, group.date)[0], 'rent', group.date)?.iban || '';
  return amounts(a.id, group.date).total_cents !== row.total_cents || iban !== row.iban ? MISMATCH : '';
}

/** An e-mail for this tenancy and start day went out. */
const mailed = (group) => rowsOf(group.agreement.id).some((r) => r.state === 'sent' && r.valid_from === group.date);

module.exports = { mailed, mismatch, claim, claimed, record, stateOf, changedSince, outdated };
