'use strict';
/**
 * A letter written right here: recipient, sender, subject and text become a Google Doc from our blank letter and its PDF the main
 * document of a shipment. It is a draft like any other: a person looks at it and sends it by post, by e-mail or both.
 * shipments.letter keeps what was typed ({ sender, subject, salutation, text, email_text, doc, link, edited }), so it can be changed.
 */
const { getDb, addEvent } = require('./db');
const apps = require('./apps');
const files = require('./files');
const rules = require('./rules');
const shipments = require('./shipments');
const { fillContacts } = require('./sources');
const { make, drop } = require('./letter-doc');
const { detail } = require('./views');
const { day } = require('./format');
const { fail } = require('./errors');

const line = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const place = (p) => `${p.zip} ${p.city}`.trim();
const person = (p) => ({ name: line(p?.name, 160), street: line(p?.street, 160), zip: line(p?.zip, 12), city: line(p?.city, 80), ...(p?.contact ? { contact: line(p.contact, 7).toUpperCase() } : {}) });
const short = (c) => ({ contact: c.number, name: c.name, email: c.email || '', street: c.street || '', zip: c.zip || '', city: c.city || '', country: c.country || 'Deutschland', salutation: salutationOf(c) });

/** "Sehr geehrte Frau Mustermann," for a person we know, else the general form. */
function salutationOf(c) {
  if (['Frau', 'Herr'].includes(c?.salutation) && c.last_name) return `${c.salutation === 'Frau' ? 'Sehr geehrte Frau' : 'Sehr geehrter Herr'} ${c.last_name},`;
  return 'Sehr geehrte Damen und Herren,';
}

/** Who can send and receive letters: the address book, and the senders used before (the person's own entry first). */
async function options(user) {
  const { items } = await apps.get('contacts', '/contacts', user);
  const used = getDb().prepare("SELECT letter FROM shipments WHERE letter <> '' ORDER BY id DESC LIMIT 50").all().map((r) => JSON.parse(r.letter).sender?.contact).filter(Boolean);
  const own = items.find((c) => line(c.name, 160).toLowerCase() === line(user.name, 160).toLowerCase())?.number;
  return { contacts: items.map(short), senders: [...new Set([own, ...used].filter(Boolean))].slice(0, 5) };
}

/** A blank line starts a paragraph, a single break stays inside it (vertical tab in Google Docs). */
const paragraphs = (text) => text.split(/\n[ \t]*\n+/).map((p) => p.replace(/\n/g, '\u000b')).join('\n');
const coverMail = (l) => `${l.salutation}\n\nanbei erhalten Sie unser Schreiben „${l.subject}“ als PDF.\n\nMit freundlichen Grüßen\n${l.sender.name}`;

/** Typed input → { letter, recipient }, everything there that the paper needs. */
async function read(input, user, before = {}) {
  const [recipient] = await fillContacts([input.recipient || before.recipient || {}], user);
  const [from] = await fillContacts([input.sender || before.sender || {}], user);
  const to = { ...person(recipient), email: line(recipient.email, 200), country: line(recipient.country, 60) || 'Deutschland' };
  const sender = person({ ...from, contact: (input.sender || before.sender)?.contact });
  const pick = (key, max) => (input[key] === undefined ? before[key] || '' : String(input[key]).replace(/\r\n?/g, '\n').trim().slice(0, max));
  const letter = { sender, subject: line(pick('subject', 200), 200), salutation: line(pick('salutation', 200), 200), text: pick('text', 12_000) };
  if (!letter.salutation) letter.salutation = recipient.contact ? salutationOf(await apps.get('contacts', `/contacts/${encodeURIComponent(recipient.contact)}`, user)) : salutationOf(null);
  if (!to.name) throw fail('Empfänger fehlt');
  if (!sender.name || !sender.street || !sender.zip || !sender.city) throw fail('Absender mit Name, Straße, PLZ und Ort angeben');
  if (!letter.subject) throw fail('Betreff fehlt');
  if (!letter.text) throw fail('Der Text des Briefs fehlt');
  return { letter, recipient: to };
}

const valuesOf = ({ letter: l, recipient: r }) => ({
  Empfaenger_Name: r.name, Empfaenger_Strasse: r.street, Empfaenger_Ort: [place(r), !/^deutschland$/i.test(r.country) && r.country].filter(Boolean).join(', '),
  Absender_Name: l.sender.name, Absender_Strasse: l.sender.street, Absender_Ort: place(l.sender), Absender_Stadt: l.sender.city,
  Datum: day(new Date().toISOString()), Betreff: l.subject, Anrede: l.salutation, Text: paragraphs(l.text),
});
const makeDoc = (made, user) => make(valuesOf(made), `${rules.fileDay()}_Brief_${made.recipient.name}_${made.letter.subject}`.slice(0, 180), user);
const attachment = (l) => ({ name: `${l.subject}.pdf`, drive_file_id: l.doc });
const keep = (ref, letter) => { shipments.update('shipments', shipments.load(ref).s.id, { letter: JSON.stringify(letter) }); return detail(ref); };
const WAYS = ['email_on', 'post_on', 'registered', 'color', 'duplex', 'case_ref', 'unit_key', 'context', 'external_key'];
const ways = (input) => Object.fromEntries(WAYS.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]));

/** input: { recipient, sender, subject, salutation, text, email_text } and the ways of a shipment */
async function create(input, user) {
  const made = await read(input, user);
  if (input.post_on && !(made.recipient.street && made.recipient.zip && made.recipient.city)) throw fail('Für die Post fehlt die Anschrift: Straße, PLZ und Ort');
  if (input.email_on && !made.recipient.email) throw fail('Für die E-Mail fehlt die E-Mail-Adresse');
  const doc = await makeDoc(made, user);
  const letter = { ...made.letter, doc: doc.id, link: doc.link };
  try {
    const out = await shipments.create({ ...ways(input), title: letter.subject, subject: letter.subject, kind: 'Brief', body: input.email_text || coverMail(letter), recipients: [made.recipient], attachments: [attachment(letter)] }, user);
    if (out.duplicate) { await drop(doc.id, user); return out; }
    return keep(out.number, letter);
  } catch (e) { await drop(doc.id, user); throw e; }
}

const letterOf = (s) => { if (!s.letter) throw fail('Diese Sendung ist kein hier geschriebener Brief', 409); return JSON.parse(s.letter); };
/** The other files of the shipment stay as they are. */
const others = (attachments) => attachments.filter((a) => !a.main).map((a) => (a.document_ref ? { document: a.document_ref, name: a.name } : { name: a.name, base64: files.read(a).toString('base64') }));
function openFor(ref, version) {
  const all = shipments.load(ref);
  if (all.s.discarded_at) throw fail('Die Sendung ist verworfen', 409);
  if (rules.isLocked(all.deliveries)) throw fail('Nach dem ersten Versand bleibt der Brief unverändert', 409);
  if (version !== all.s.version) throw fail('Die Sendung wurde inzwischen geändert, bitte neu laden', 409, { code: 'version' });
  return { ...all, letter: letterOf(all.s) };
}

/** Changed text, sender or recipient: a new Doc and PDF take the place of the old ones. */
async function change(ref, input, user) {
  const { s, recipients, attachments, letter: before } = openFor(ref, input.version);
  if (!before.text) throw fail('Dieser Brief kommt aus einer Vorlage: bitte das Google-Dokument ändern und danach übernehmen', 409);
  const made = await read(input, user, { ...before, recipient: recipients[0] });
  const doc = await makeDoc(made, user);
  const letter = { ...made.letter, doc: doc.id, link: doc.link };
  // a cover text nobody touched follows the letter
  const body = input.email_text ?? (s.body === coverMail(before) ? coverMail(letter) : s.body);
  try {
    await shipments.change(ref, { version: input.version, title: letter.subject, subject: letter.subject, body, recipients: [made.recipient, ...recipients.slice(1)], attachments: [attachment(letter), ...others(attachments)] }, user);
  } catch (e) { await drop(doc.id, user); throw e; }
  await drop(before.doc, user);
  return keep(ref, letter);
}

/** Somebody changed the Doc in Google: its PDF is taken anew. */
async function refresh(ref, input, user) {
  const { attachments, letter } = openFor(ref, input.version);
  await shipments.change(ref, { version: input.version, attachments: [attachment(letter), ...others(attachments)] }, user);
  addEvent(shipments.load(ref).s.id, user.email, 'Brief aus dem Google-Dokument übernommen');
  return keep(ref, { ...letter, edited: true });
}

/** A Doc another app made from a template (BH Immobilien) becomes a shipment. input: { document_id, link, title } and the fields of a shipment */
async function fromDocument(input, user) {
  const { document_id: id, link, title, ...rest } = input;
  if (!/^[\w-]{20,}$/.test(id || '')) throw fail('document_id fehlt');
  const letter = { subject: line(title, 200), doc: id, link: /^https:\/\/docs\.google\.com\//.test(link || '') ? link : `https://docs.google.com/document/d/${id}/edit` };
  if (!letter.subject) throw fail('Titel fehlt');
  const out = await shipments.create({ kind: 'Brief', ...rest, title: letter.subject, subject: rest.subject || letter.subject, attachments: [attachment(letter)] }, user);
  return out.duplicate ? out : keep(out.number, letter);
}

module.exports = { options, create, change, refresh, fromDocument, salutationOf };
