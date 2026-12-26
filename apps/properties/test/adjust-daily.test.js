'use strict';
/** The daily run, the advances after a statement, lists and rights of the rent adjustments. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { fx, me, db, SECRET, setup, teardown, tenancy, setDay, statement } = require('./adjust-fixtures');
const store = require('../lib/adjust-store');
const progress = require('../lib/adjust-progress');
const sender = require('../lib/adjust-send');
const view = require('../lib/adjust-view');
const { tick } = require('../lib/adjust-run');
const { today } = require('../lib/dates');

before(setup);
after(teardown);

const propose = (t) => store.propose(t.number, { type: 'comparable' }, me);
const v = (number) => ({ version: store.rowOf(number).version });
async function release(number) {
  const seen = await sender.preview(number, me);
  assert.deepEqual(seen.problems, []);
  return sender.send(number, { ...v(number), fingerprint: seen.fingerprint }, me);
}

test('Täglicher Lauf: schlägt vor, verschickt nichts, beim zweiten Mal nichts Neues; verworfen bleibt verworfen', async () => {
  const t = tenancy();
  const mine = () => db.all('SELECT * FROM adjust WHERE agreement = ?', t.row().id);
  const sent = fx.shipments.length;
  await tick(null);
  assert.equal(mine().length, 1);
  await tick(null);
  assert.equal(mine().length, 1);
  assert.equal(fx.shipments.length, sent);
  const [row] = mine();
  progress.discard(`MA-${row.id}`, { version: row.version, reason: 'nicht jetzt' }, me);
  await tick(null);
  assert.equal(mine().length, 1);
});

test('Vorauszahlung aus der freigegebenen Abrechnung, je Seite', async () => {
  const t = tenancy({ table: 0 });
  const id = t.row().id; const year = Number(today().slice(0, 4)) - 1;
  db.run(`INSERT INTO utility_statement (number, agreement, period_from, period_to, status, revision, repairs_only, result_cents, created_by, created_at, updated_by, updated_at)
    VALUES ('NK-9001', ?, ?, ?, 'draft', 1, 0, 12000, 'x', 'x', 'x', 'x')`, id, `${year}-01-01`, `${year}-12-31`);
  const statement = db.one("SELECT id FROM utility_statement WHERE number = 'NK-9001'").id;
  [['cost', 'Wasser', 180000], ['tax', 'Grundsteuer', 24000], ['prepayment', 'Tatsächlich gezahlte Vorauszahlungen', -240000], ['heating', 'Heizung', 60000], ['co2', 'CO2-Anteil', -12000]].forEach(([kind, label, amount], i) => {
    db.run("INSERT INTO utility_line (number, utility_statement, position, kind, label, amount_cents, created_by, created_at, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'x', 'x', 'x', 'x')", `NL-9${i}`, statement, i, kind, label, amount);
  });
  db.run("UPDATE utility_statement SET status = 'released' WHERE id = ?", statement);
  await tick(null);
  const rows = db.all('SELECT type, new_cents FROM adjust WHERE agreement = ? ORDER BY type', id);
  assert.deepEqual(rows.map((r) => [r.type, r.new_cents]), [['advance', 21000]]);
});

test('Listen, Mietentwicklung und Potenzial; Zahlung des neuen Betrags ist nur ein Hinweis', async () => {
  setDay('2026-01-05');
  const t = tenancy({ start: '2025-01-01', city: 'Beispielort Süd' });
  const stepped = tenancy({ rent_adjustment: 'stepped' });
  const dev = view.development(t.number);
  assert.equal(dev.potential_month_cents, 10500);
  assert.equal(dev.potential_year_cents, 126000);
  const all_ = view.list({});
  assert.ok(all_.items.length && all_.views.every((x) => x.count >= 0));
  assert.ok(view.list({ view: 'possible', q: t.number }).items.some((r) => r.type === 'comparable'));
  assert.ok(!view.list({ q: stepped.number }).items.some((r) => r.type === 'step'), 'ohne kommende Staffel keine Zeile');
  const { number } = propose(t);
  await release(number);
  setDay('2026-02-05');
  progress.receipt(number, { ...v(number), received_on: '2026-01-10' }, me);
  const payment = Number(db.run("INSERT INTO ledger_payment (booked_on, amount_cents, method, source, counterparty, text, created_by, created_at) VALUES ('2026-02-02', 100500, 'bank', 'manual', 'x', 'Miete', 'x', 'x')").lastInsertRowid);
  db.run("INSERT INTO ledger_share (payment, agreement, target, amount_cents, how, created_by, created_at) VALUES (?, ?, 'rent', 100500, 'x', 'x', 'x')", payment, t.row().id);
  const detail = view.detail(number);
  assert.match(detail.consent_hint, /Zustimmung sein/);
  assert.equal(detail.status, 'delivered');
  setDay();
});

test('RBAC: Werkzeuge lesen, rechnen, vorschlagen, verwerfen; freigeben und eintragen kann nur eine Person', async () => {
  const t = tenancy();
  const { number } = propose(t);
  const tool = { headers: { 'x-act-as-secret': SECRET, 'x-act-as-email': 'erika@beispiel.de', 'x-act-as-role': 'admin' } };
  const person = [['GET', `/rent-adjustments/${number}/preview`], ['POST', `/rent-adjustments/${number}/send`], ['POST', `/rent-adjustments/${number}/sent`], ['POST', `/rent-adjustments/${number}/receipt`],
    ['POST', `/rent-adjustments/${number}/consent`], ['POST', `/rent-adjustments/${number}/undo`], ['POST', `/agreements/${t.number}/rent-adjustments/settings`], ['POST', '/rent-values'],
    ['POST', `/rent-adjustments/${number}/termination`], ['POST', `/rent-adjustments/${number}/rest-settled`]];
  for (const [method, url] of person) {
    const body = method === 'GET' ? undefined : {};
    assert.equal((await fx.t.call(`/api/external${url}`, { ...tool, method, body })).status, 404, url);
    assert.equal((await fx.t.call(`/api${url}`, { as: 'u@beispiel.de', role: 'user', method, body })).status, 403, url);
  }
  assert.equal((await fx.t.call(`/api/rent-adjustments/${number}/letter.pdf`, { as: 'u@beispiel.de', role: 'user' })).status, 403);
  assert.equal((await fx.t.call(`/api/rent-adjustments/${number}/letter.pdf`, { as: 'a@beispiel.de', role: 'admin' })).status, 200);
  assert.equal((await fx.t.call(`/api/external/rent-adjustments/${number}`, tool)).status, 200);
  assert.equal((await fx.t.call('/api/external/rent-values', tool)).status, 200);
  const calc = await fx.t.call(`/api/external/agreements/${t.number}/rent-adjustments/calculate`, { ...tool, method: 'POST', body: { type: 'comparable' } });
  assert.equal((await calc.json()).new_cents, 84000);
  const seen = await (await fx.t.call(`/api/rent-adjustments/${number}/preview`, { as: 'a@beispiel.de', role: 'admin' })).json();
  assert.ok(seen.fingerprint);
  const gone = await fx.t.call(`/api/external/rent-adjustments/${number}/discard`, { ...tool, method: 'POST', body: { ...v(number), reason: 'Test' } });
  assert.equal(gone.status, 200);
  const other = propose(t);
  await release(other.number);
  const refused = await fx.t.call(`/api/external/rent-adjustments/${other.number}/discard`, { ...tool, method: 'POST', body: { ...v(other.number), reason: 'Test' } });
  assert.equal(refused.status, 403);
});

test('Vorauszahlung: fehlen die Heizkosten in der Abrechnung, bleibt nur die Betriebskostenseite, mit Hinweis', () => {
  const t = tenancy({ table: 0 });
  statement(t, '2025-01-01', '2025-12-31', [['cost', 192000]]);
  const { calc } = store.calculation(t.number, { type: 'advance' });
  assert.deepEqual(calc.positions.map((p) => [p.term_kind, p.new_cents]), [['service_advance', 16000]]);
  assert.match(calc.notes.join(' '), /fehlen die Heizkosten/);
});
