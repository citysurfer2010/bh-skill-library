'use strict';
/**
 * The other apps for the browser tests of the running payments, repairs, delivery and WEG: one local server that answers as
 * BH Finanzen, BH Vorgänge, BH Versand, BH Kontakte and the DMS (files), the routes BH Versand has for the browser (/dispatch/api,
 * fake: nothing is ever sent), and the example data on top of seed.js. Invented data only.
 * Require before ./browser-app is used; `data` may be changed by a test at any time.
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { before, after } = require('node:test');
const app = require('./browser-app');

const last = new Date().getFullYear() - 1;
const data = { bookings: [], costs: [], shipments: [], papers: {}, down: false };
/** What the page did in the fake BH Versand, and what it answers with: run = a failed run, outcome = state of the deliveries. */
const versand = { calls: [], balance: 1000, run: null, outcome: 'gesendet' };

/** Every contact lives at the same invented address; C000001 is greeted formally. */
const contact = (number) => ({ number, name: 'Erika Mustermann', email: 'erika@beispiel.de', street: 'Beispielweg 7', zip: '14057', city: 'Berlin', country: '',
  ...(number === 'C000001' ? { salutation: 'Frau', last_name: 'Mustermann' } : { salutation: '', last_name: '' }) });
// a stored document has the same bytes on every fetch; a PDF made anew carries the second it was made in
let stored;
const paper = () => stored ||= (async () => {
  const { PDFDocument } = require('pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < 2; i += 1) doc.addPage([595, 842]);
  return Buffer.from(await doc.save()).toString('base64');
})();

/** BH Versand: one shipment per external_key, changed only with the version seen. */
function dispatch(method, path, body) {
  const detail = (s) => ({ ...s, attachments: s.files.map((f) => ({ name: f.name, sha256: crypto.createHash('sha256').update(Buffer.from(f.base64, 'base64')).digest('hex') })) });
  if (method === 'POST') {
    const known = data.shipments.find((s) => s.external_key === body.external_key);
    if (known) return { ...detail(known), duplicate: true };
    data.shipments.push({ ...body, number: `VS-${String(data.shipments.length + 1).padStart(4, '0')}`, version: 1, status: 'Zu prüfen', files: body.attachments });
    return detail(data.shipments.at(-1));
  }
  const s = data.shipments.find((x) => path.endsWith(`/${x.number}`));
  if (method === 'PATCH') Object.assign(s, body, { files: body.attachments, version: s.version + 1 });
  return detail(s);
}

const actAs = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(actAs, 'geheim-'.padEnd(48, 'x'));
process.env.BH_ACT_AS_FILE = actAs;

const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    const url = new URL(req.url, 'http://x');
    let out = { items: [] };
    if (url.pathname === '/api/external/bookings') out = { items: data.bookings.filter((b) => b.account === url.searchParams.get('iban')) };
    if (url.pathname === '/api/external/costs') out = { items: data.costs.filter((c) => c.case.units.some((u) => u.ref === url.searchParams.get('unit')) && c.invoice_on >= url.searchParams.get('from') && c.invoice_on <= url.searchParams.get('to')) };
    if (url.pathname.startsWith('/api/external/shipments')) out = dispatch(req.method, url.pathname, body && JSON.parse(body));
    const person = /\/contacts\/(C\d{6})$/.exec(url.pathname);
    if (person) out = contact(person[1]);
    const file = /\/documents\/(D\d{6})\/file$/.exec(url.pathname);
    if (file) out = { number: file[1], name: `${file[1]}.pdf`, base64: data.papers[file[1]] || await paper() };
    if (url.pathname === '/api/external/contacts') out = { items: [{ number: 'C000021', name: 'Neue Beispielverwaltung' }] };
    res.writeHead(data.down ? 500 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data.down ? { error: 'Die andere App ist gerade nicht erreichbar' } : out));
  });
});
before(() => new Promise((r) => stub.listen(0, '127.0.0.1', () => {
  for (const name of ['FINANCE', 'CASES', 'DISPATCH', 'CONTACTS', 'DMS']) process.env[`BH_${name}_URL`] = `http://127.0.0.1:${stub.address().port}`;
  r();
})));
after(() => stub.close());

const iban = { rent: 'DE89370400440532013000', weg: 'DE75512108001245126199', tax: 'DE02500105170137075030', gym: 'DE02100500000054540402' };

/** House money paid too little by its order, property tax without an order, a payment seen at the bank without one. */
function payments(me) {
  const r = require('../lib/records');
  const make = (object, body) => r.create(object, body, me).number;
  const weg = make('bank_account', { holder: 'WEG Musterstraße 3a', label: 'Hausgeld WEG Musterstraße 3a', iban: iban.weg, kind: 'weg', weg_property: 'P-0001', weg_purpose: 'house_money', valid_from: '2020-01-01' });
  const contract = r.list('contract', { q: 'Hausgeld' }).items.find((c) => c.subtype === 'house_money');
  r.update('contract', contract.number, { pay_account: 'BA-0001', payment_method: 'standing_order', version: contract.version }, me);
  make('standing_order', { contract: contract.number, method: 'standing_order', pay_account: 'BA-0001', payee_account: weg, amount_cents: 30000, interval: 'monthly', execution_day: 3, valid_from: '2024-01-01' });
  const tax = r.list('tax_notice', { unit: 'U-0001' }).items[0];
  const office = make('bank_account', { holder: 'Finanzkasse Beispiel', label: 'Finanzkasse Beispiel', iban: iban.tax, valid_from: '2020-01-01' });
  r.update('tax_notice', tax.number, { pay_account: 'BA-0001', payee_account: office, payment_method: 'transfer', version: tax.version }, me);
  for (const month of ['09', '10', '11']) data.bookings.push({ account: iban.rent, booked_on: `${last + 1}-${month}-05`, amount_cents: -4500, iban: iban.gym, counterparty: 'Beispiel Reinigung', text: 'Reinigung' });
  return { contract: contract.number, weg };
}

/** The flat is known to Vorgänge; the agreement has a clause; two costs of last year and one of this year. */
function repairs(me) {
  const r = require('../lib/records');
  const unit = r.get('unit', 'U-0001');
  r.update('unit', unit.number, { finance_unit_key: 'muster-we1', version: unit.version }, me);
  const a = r.get('agreement', 'RA-0001');
  r.update('agreement', a.number, { minor_repair_clause: 'yes', minor_repair_cents: 10000, minor_repair_year_pct: 8, version: a.version }, me);
  const statement = r.list('cost_statement', { unit: 'U-0001' }).items[0];
  r.update('cost_statement', statement.number, { status: 'complete', version: statement.version }, me);
  // the shape GET /api/external/costs of BH Vorgänge answers, with the details it does not say yet
  const cost = (id, amount, day, what, more = {}) => ({ id, case: { number: `V00000${id}`, trade: '', units: [{ ref: 'muster-we1', label: 'muster-we1' }] }, description: what, amount_cents: amount, invoice_on: day, document_ref: `D00000${id}`,
    paid_by: 'owner', paid_on: day, tx_id: id, work_kind: 'repair', location: 'unit', frequent_use: 'yes', issuer_label: 'Beispiel Handwerk', ...more });
  data.costs.push(cost(1, 8900, `${last}-03-10`, 'Armatur in der Küche'), cost(2, 14500, `${last}-08-02`, 'Rollladengurt'), cost(3, 4200, `${last + 1}-02-11`, 'Türdrücker'));
}

/** Sending in the fake: each wanted way once; the state comes from versand.outcome. */
function deliver(s) {
  const wanted = [...(s.email_on === false ? [] : s.recipients.filter((r) => r.email).map(() => 'email')), ...(s.post_on ? ['post'] : [])];
  s.deliveries ||= [];
  for (const channel of wanted) {
    if (s.deliveries.some((d) => d.channel === channel && d.state !== 'fehlgeschlagen')) continue;
    s.deliveries.push({ channel, state: versand.outcome, sent_at: versand.outcome === 'gesendet' ? new Date().toISOString() : null, error: versand.outcome === 'unklar' ? 'Die Antwort des Anbieters kam nicht an. Ob es rausging, ist offen.' : '' });
  }
}
/** As BH Versand does it (its rule is tested there): day, way and, for an e-mail, receipt into the statement, only while empty. */
function enterDispatch(s) {
  const sent = (s.deliveries || []).filter((d) => d.state === 'gesendet');
  const statement = require('../lib/records').list('utility_statement', {}).items.find((x) => x.dispatch_ref === s.number);
  if (!sent.length || !statement || statement.received_on) return;
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(sent[0].sent_at));
  const set = { ...(statement.sent_on ? {} : { sent_on: day, sent_via: s.post_on ? 'post' : 'email' }), ...(sent.some((d) => d.channel === 'email') ? { received_on: day } : {}) };
  if (Object.keys(set).length) require('../lib/delivery').delivery(statement.number, { version: statement.version, ...set }, { email: 'admin@beispiel.de', name: '', role: 'admin', via: 'web' });
}
const shown = (s) => ({ number: s.number, version: s.version, case_ref: s.case_ref || '', email_on: s.email_on !== false, post_on: !!s.post_on, registered: s.registered || 'none', recipients: s.recipients, deliveries: s.deliveries || [],
  status: (s.deliveries || []).length && s.deliveries.every((d) => d.state === 'gesendet') ? 'Versendet' : s.status });
const quoteOf = (s) => ({ number: s.number, version: s.version, subject: s.subject, body: s.body, body_html: null, registered: s.registered || 'none', color: !!s.color, duplex: !!s.duplex, registered_cents: s.post_on ? 235 : null, problems: [],
  emails: s.email_on === false ? [] : s.recipients.filter((r) => r.email), letter: s.post_on ? { name: s.recipients[0].name, address: `${s.recipients[0].street}, ${s.recipients[0].zip} ${s.recipients[0].city}` } : null,
  postage_cents: s.post_on ? (s.registered === 'none' || !s.registered ? 96 : 331) : 0, files: s.files.map((f, i) => ({ id: i + 1, name: f.name, pages: 3 })) });

app.routes.push(['**/dispatch/**', async (route) => {
  const req = route.request(); const url = new URL(req.url()); const path = url.pathname.replace('/dispatch/api', '');
  const body = req.postData() ? JSON.parse(req.postData()) : {};
  const json = (out, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(out) });
  if (!url.pathname.startsWith('/dispatch/api/')) return route.fulfill({ contentType: 'text/html', body: 'BH Versand' });
  if (req.method() !== 'GET') versand.calls.push([path, body]);
  if (path === '/preview') return json({ items: body.numbers.map((n) => quoteOf(data.shipments.find((s) => s.number === n))), balance_cents: versand.balance });
  if (path === '/settings') return json({ registered: 'none', threshold_cents: 25000 });
  if (path === '/run') return json(versand.run || { phase: 'done', skipped: [] });
  if (path === '/send') {
    const s = data.shipments.find((x) => x.number === body.items[0].number);
    if (body.items[0].version !== s.version || !s.reviewed) return json({ error: 'Nicht geprüft oder geändert' }, 409);
    if (!versand.run) deliver(s);
    return json({ started: true, run: 'lauf-1' });
  }
  const [, number, rest] = /^\/shipments\/(VS-\d+)(\/.*)?$/.exec(path) || [];
  const s = data.shipments.find((x) => x.number === number);
  if (!s) return json({ error: 'Sendung nicht gefunden' }, 404);
  if (rest === '/case') return json(s.case_ref ? { ref: s.case_ref, can_mark: !s.case_sent && !!s.deliveries?.length } : {});
  if (rest === '/case/sent' || rest === '/receipt') { // both enter into the statement, as in BH Versand
    s.case_sent ||= rest === '/case/sent';
    enterDispatch(s);
    return json({ ok: true });
  }
  if (req.method() === 'PATCH' || rest === '/review') {
    if (body.version !== s.version) return json({ error: 'Die Sendung wurde inzwischen geändert, bitte neu laden' }, 409);
    Object.assign(s, rest === '/review' ? { reviewed: true } : body, { version: s.version + 1 });
  }
  return json(shown(s));
}]);

module.exports = { ...app, data, versand, iban, last, payments, repairs };
