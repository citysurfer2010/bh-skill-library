'use strict';
/**
 * The statement writes heating as ordinary cost lines („Heizung und Warmwasser“) with a CO2 line of the landlord. Advances:
 * heating and CO2 belong to the heating side, a single advance carries everything, and together they never exceed the costs.
 * The statements are made the way the app makes them. Invented figures.
 */
const x = require('./adjust-fixtures');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/adjust-store');
const view = require('../lib/adjust-view');
const sender = require('../lib/adjust-send');
const { heatingLines } = require('../lib/heating-lines');
const { tick } = require('../lib/adjust-run');
const { tenancy, statement, make, me, db, records } = x;

before(x.setup);
after(x.teardown);

// per year: caretaker 960,00 €, heating and hot water 1.320,00 €, of which 120,00 € CO2 of the landlord
const COSTS = [['cost', 96000], ['heating', 132000, 12000]];
const year = (t, costs = COSTS) => statement(t, '2025-01-01', '2025-12-31', costs, { heating_method: 'days' });
/** A tenancy from April 2025: nine months of the statement. */
const nine = (more) => tenancy({ table: 0, start: '2025-04-01', ...more });
const full = (more) => tenancy({ table: 0, ...more });
const advances = (service, heating, from = '2020-01-01') => [['cold_rent', 70000], ['service_advance', service], ['heating_advance', heating]].filter(([, cents]) => cents)
  .map(([kind, amount_cents]) => ({ kind, amount_cents, valid_from: from, reason: 'initial' }));
/** One advance agreed for everything: both are settled, but there is one position only. */
const calc = (t) => store.calculation(t.number, { type: 'advance' }).calc;
const positions = (c) => c.positions.map((p) => [p.term_kind, p.new_cents]);
const linesOf = (number) => db.all('SELECT l.* FROM utility_line l JOIN utility_statement s ON s.id = l.utility_statement WHERE s.number = ?', number);

test('die Zeilen der Abrechnung: Heizung als Kostenzeile, CO2 darauf bezogen', () => {
  const number = year(full());
  const lines = linesOf(number);
  assert.deepEqual(lines.filter((l) => l.kind !== 'prepayment').map((l) => `${l.kind} ${l.label.replace(/^[^:]*: /, '')} ${l.amount_cents}`).sort(),
    ['co2 CO2-Anteil Vermieter (Heizung und Warmwasser) -12000', 'cost Hauswart 96000', 'cost Heizung und Warmwasser 132000']);
  assert.deepEqual([...heatingLines(lines)].map((l) => l.kind).sort(), ['co2', 'cost'], 'ohne die Erfassung allein an Text und CO2-Zeile');
});

test('zwei Vorauszahlungen, zwölf Monate: Heizung abzüglich CO2 auf die Heizseite, der Rest auf die Betriebskosten', () => {
  const t = full();
  year(t);
  assert.deepEqual(positions(calc(t)), [['service_advance', 8000], ['heating_advance', 10000]]);
  assert.equal(calc(t).new_cents, 18000, '2.160,00 € netto im Jahr');
});

test('zwei Vorauszahlungen, neun Monate: die Heizung bleibt, die Betriebskosten ohne Heizung', () => {
  const t = nine();
  year(t);
  const c = calc(t);
  // 960,00 € × 275 / 365 Tage = 723,29 €, in neun Monaten 80,36 €
  assert.deepEqual(positions(c), [['service_advance', 8000]]);
  assert.match(c.notes.join(' '), /Heizkosten:.*nur 9 Monate.*kein Betrag/);
});

test('eine Vorauszahlung: alle Kosten samt Heizung, abzüglich CO2; bei neun Monaten mit Heizung kein Betrag', () => {
  const t = full({ terms: advances(20000) });
  year(t);
  const c = calc(t);
  assert.deepEqual(positions(c), [['service_advance', 18000]]);
  assert.match(c.lines.join(' '), /Betriebs- und Heizkosten.*2\.160,00/);
  const short = nine({ terms: advances(20000, 0, '2025-04-01') });
  year(short);
  assert.deepEqual([calc(short).positions, calc(short).possible], [[], false]);
  assert.match(calc(short).blockers.join(' '), /nur 9 Monate/);
});

test('zwei Vorauszahlungen ohne erkennbaren Heizposten: kein Teilbetrag', () => {
  const t = full();
  year(t, [['cost', 96000]]);
  assert.deepEqual([calc(t).positions, calc(t).blockers], [[], ['Heizkosten in der Abrechnung nicht erkennbar']]);
});

test('Schranke: zusammen nie mehr als die Kosten je Monat; bei fehlender Aussage nur gegen die eigenen Kosten', () => {
  // the heating advance was already raised by hand after the release: 80 € + 150 € would exceed 180 €
  const t = full({ terms: advances(15000, 5000) });
  year(t);
  const run = make('term', { agreement: t.number, kind: 'heating_advance', amount_cents: 15000, valid_from: '2026-01-01', reason: 'after_statement' });
  assert.ok(run);
  const c = calc(t);
  assert.equal(c.possible, false);
  assert.match(c.blockers.join(' '), /zusammen 230,00.*180,00/);
  // nine months say nothing about the heating: the high heating advance does not stop the other side
  const short = nine({ terms: advances(15000, 90000, '2025-04-01') });
  year(short);
  assert.equal(calc(short).possible, true);
});

test('ein offener Vorschlag wird beim Lauf und beim Öffnen neu gerechnet oder entfällt', async () => {
  const stale = (t) => {
    const { number } = store.propose(t.number, { type: 'advance' }, me);
    // as the earlier calculation stored it: heating among the operating costs, the heating advance left running
    db.run('UPDATE adjust SET new_cents = 19000, positions = ? WHERE number = ?', JSON.stringify([{ term_kind: 'service_advance', unit: null, old_cents: 15000, new_cents: 19000 }]), number);
    return number;
  };
  const opened = () => { const t = full(); year(t); return stale(t); };
  const amounts = (n) => JSON.parse(store.rowOf(n).positions).map((p) => p.new_cents);
  for (const look of [(n) => view.detail(n), () => view.list({}), (n) => sender.preview(n, me), () => tick(null)]) {
    const number = opened();
    await look(number);
    assert.deepEqual([store.rowOf(number).new_cents, amounts(number)], [18000, [8000, 10000]]);
    records.update('agreement', db.one('SELECT a.number FROM agreement a JOIN adjust x ON x.agreement = a.id WHERE x.number = ?', number).number,
      { version: db.one('SELECT a.version FROM agreement a JOIN adjust x ON x.agreement = a.id WHERE x.number = ?', number).version, terminated_on: '2026-12-01', terminated_by: 'tenant' }, me);
    view.detail(number);
    assert.equal(store.rowOf(number).status, 'discarded');
  }
});
