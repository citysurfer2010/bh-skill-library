'use strict';
/**
 * „Prüfen und verschicken“: a person in the browser confirms exactly this content (fingerprint). Then the PDF is made once, kept
 * with its hash and handed to BH Versand as a shipment, where it is sent on the same way as a statement letter.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { one, run, nowIso } = require('./db');
const guarded = require('./refusals');
const apps = require('./apps');
const { only } = require('./values');
const { fileOf } = require('./letter-info');
const { fail } = require('./errors');
const store = require('./adjust-store');
const { withdraw, stale, outOf } = require('./adjust-answer');
const { build, unreceived } = require('./adjust-letter');
const cal = require('./adjust-calendar');
const { recheck } = require('./adjust-recheck');
const { render } = require('./adjust-pdf');

const letterOf = (row) => one('SELECT * FROM adjust_letter WHERE adjust = ? ORDER BY id DESC', row.id);
const dayOf = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(iso));
/** One shipment per letter; a letter released again gets a new one. */
function keyOf(row) {
  const n = one('SELECT count(*) AS n FROM adjust_letter WHERE adjust = ?', row.id).n;
  return `properties:${row.number}${n > 1 ? `:${n}` : ''}`;
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** The stored file, checked against its hash. */
function stored(row) {
  const l = letterOf(row);
  if (!l) return null;
  let bytes;
  try { bytes = fs.readFileSync(fileOf(l.sha256)); } catch { throw fail('Die Datei des Briefs fehlt', 409); }
  if (sha256(bytes) !== l.sha256) throw fail('Die Datei des Briefs wurde verändert und wird nicht verwendet', 409);
  return { bytes, content: JSON.parse(l.content) };
}

/** What would go out; stores nothing. */
async function preview(ref, user) {
  recheck();
  const row = store.rowOf(ref);
  const made = stored(row);
  const again = stale(row);
  if (made && !again) return { number: row.number, version: row.version, released: true, fingerprint: null, problems: [], hints: [], content: made.content };
  if (row.status !== 'proposed' && !again) throw fail(`In „${store.STATUS[row.status]}“ gibt es keine Vorschau`, 409);
  // out already: no new release. All of it: the page enters „sent“ as in the same month. Part of it: only the two ways out.
  const gone = again ? await outOf(row, user) : null;
  if (gone) return { number: row.number, version: row.version, released: true, ...(gone === 'part' ? { stuck: true } : {}), fingerprint: null, problems: [], hints: [], content: made.content };
  const out = await build(row, user);
  return { number: row.number, version: row.version, released: false, fingerprint: out.problems.length ? null : out.fingerprint, problems: out.problems, content: out.content,
    hints: again ? ['Die Freigabe stammt aus einem früheren Monat: bitte neu ansehen und freigeben. Die alte Sendung wird dabei zurückgezogen.', ...out.hints] : out.hints };
}

async function pdf(ref, user) {
  const row = store.rowOf(ref);
  const made = stored(row);
  if (made && !stale(row)) return made.bytes;
  const out = await build(row, user);
  if (out.problems.length) throw fail(out.problems.join(' '), 409);
  return render(out.content, { draft: true });
}

/** Only a shipment is made; BH Versand sends it on the person's own click. Twice makes no second one. */
async function handOver(row, user) {
  const { bytes, content } = stored(row);
  const ways = content.delivery === 'email' ? { email_on: true, post_on: false, registered: 'none' } : content.delivery === 'post' ? { post_on: true, registered: 'einwurf' } : {};
  const shipment = { title: `${content.subject} (${row.number})`.slice(0, 200), subject: content.subject.slice(0, 200), kind: 'Brief', body: content.body, body_format: 'text',
    tenant: content.recipients.map((r) => r.name).join(', ').slice(0, 80), recipients: content.recipients, attachments: [{ name: `Mietanpassung ${row.number}.pdf`, base64: bytes.toString('base64') }],
    context: content.agreement, unit_key: content.unit_key, valid_until: cal.monthEnd(dayOf(letterOf(row).released_at)), external_key: keyOf(row), ...ways };
  const out = await apps.post('dispatch', '/shipments', shipment, user);
  if (!out.number) throw fail('BH Versand antwortet nicht wie erwartet', 502);
  if (out.status === 'Verworfen') throw fail('Die Sendung wurde in BH Versand verworfen: bitte die Anpassung verwerfen und neu vorschlagen', 409);
  return guarded(() => {
    const now = store.rowOf(row.id);
    return now.shipment === out.number ? now : store.update(now, { shipment: out.number }, user);
  });
}

/** input: { version, fingerprint } — a person only. A checked one without a shipment is handed over again. */
async function send(ref, input, user) {
  only(input, ['version', 'fingerprint']);
  recheck();
  let row = store.versioned(ref, input);
  const again = stale(row);
  if (row.status === 'checked' && letterOf(row) && !again) return handOver(row, user);
  if (row.status !== 'proposed' && !again) throw fail(`Die Anpassung ist schon „${store.STATUS[row.status]}“`, 409);
  const gone = again ? await outOf(row, user) : null;
  if (gone === 'sent') throw fail('Die Sendung ist ganz raus: bitte das Versandfenster neu öffnen, dann wird „Verschickt“ eingetragen.', 409, { code: 'sent' });
  if (gone) throw fail('Ein Teil der Sendung ist schon raus: Zugang eintragen, wenn alle Mieter die E-Mail haben, sonst verwerfen und neu beginnen.', 409, { code: 'stuck' });
  const made = await build(row, user);
  if (made.problems.length) throw fail(made.problems.join(' '), 409, { code: 'blocked' });
  if (!input.fingerprint || input.fingerprint !== made.fingerprint) throw fail('Die Angaben haben sich inzwischen geändert: bitte neu laden und noch einmal ansehen.', 409, { code: 'check' });
  const bytes = await render(made.content);
  if (again) await withdraw(row, user);
  const sha = sha256(bytes);
  fs.mkdirSync(path.dirname(fileOf(sha)), { recursive: true });
  fs.writeFileSync(fileOf(sha), bytes);
  // checked again inside the transaction: of two releases at the same time only one gets through
  row = guarded(() => {
    let from = store.versioned(ref, input);
    const waits = unreceived(from);
    if (waits) throw fail(waits, 409, { code: 'blocked' });
    if (again) from = store.move(from, 'proposed', user, { shipment: null }, 'Freigabe aus früherem Monat');
    const next = store.move(from, 'checked', user, { effective_on: made.content.effective_on, calc: JSON.stringify(made.calc) }, 'geprüft und freigegeben');
    run('INSERT INTO adjust_letter (adjust, sha256, content, fingerprint, released_by, released_at) VALUES (?, ?, ?, ?, ?, ?)', next.id, sha, JSON.stringify(made.content), made.fingerprint, user.email, nowIso());
    return next;
  });
  return handOver(row, user);
}

module.exports = { preview, pdf, send, stored };
