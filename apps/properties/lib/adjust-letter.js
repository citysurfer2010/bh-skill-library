'use strict';
/** The letter of an adjustment as data: tenants, sender, address, wording; its preview and the fingerprint over all of it. */
const crypto = require('crypto');
const { all, one } = require('./db');
const apps = require('./apps');
const { landlordsOf, accountOf } = require('./computed');
const { today } = require('./dates');
const { date } = require('./format');
const { salutationOf, parseAddress, street, cityLine } = require('./letter-data');
const rules = require('./adjust-rules');
const placeRules = require('./adjust-place-rules');
const facts = require('./adjust-facts');
const store = require('./adjust-store');
const { compose } = require('./adjust-text');
const cal = require('./adjust-calendar');

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

async function contact(ref, user, problems) {
  if (!/^C\d{6}$/.test(ref || '')) return null;
  try { return await apps.get('contacts', `/contacts/${ref}`, user); } catch (e) { problems.push(`Kontakt ${ref} aus BH Kontakte nicht lesbar: ${e.message}`); return null; }
}

/** The calculation as of today must still carry what was proposed. */
function recheck(row, a) {
  const stored = JSON.parse(row.calc);
  const input = { type: row.type, ...(row.type === 'agreement' ? { term_kind: row.term_kind, effective_on: row.effective_on, new_cents: row.new_cents } : stored.inputs || {}) };
  const { calc } = store.calculation(a.number, input);
  const problems = [...calc.blockers];
  if (!problems.length) {
    if (row.type === 'advance' && JSON.stringify(calc.positions) !== row.positions) problems.push('Die Abrechnung ergibt inzwischen andere Vorauszahlungen: bitte verwerfen und neu vorschlagen.');
    if (calc.old_cents !== row.old_cents) problems.push('Der bisherige Betrag hat sich geändert: bitte verwerfen und neu vorschlagen.');
    const above = row.type !== 'agreement' && calc.max_cents !== null && (row.new_cents > row.old_cents ? row.new_cents > calc.max_cents : row.new_cents < calc.max_cents);
    if (above) problems.push('Der vorgeschlagene Betrag ist nach heutigem Stand nicht mehr zulässig: bitte verwerfen und neu vorschlagen.');
    if (calc.send_from > today()) problems.push(`Frühestens ab ${date(calc.send_from)} verschicken.`);
  }
  return { calc, problems };
}

/** Another letter of this tenancy that is out but not received: its amount is in no total yet. → reason | null */
function unreceived(row) {
  const other = one("SELECT number, status FROM adjust WHERE agreement = ? AND id <> ? AND status IN ('checked', 'sent') ORDER BY id", row.agreement, row.id);
  return other && `Zu diesem Mietverhältnis ist ${other.number} ${other.status === 'sent' ? 'verschickt' : 'freigegeben'}, aber noch nicht zugegangen: die neue Gesamtmiete beider Schreiben passt erst danach. Bitte zuerst den Zugang von ${other.number} eintragen oder ${other.number} verwerfen.`;
}

/** → { content, fingerprint, problems, hints } */
async function build(row, user) {
  const a = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
  const f = facts.factsOf(a, today());
  const { calc, problems } = recheck(row, a);
  const stored = JSON.parse(row.calc);
  const waits = unreceived(row);
  if (waits) problems.push(waits);
  const effective = row.type === 'agreement' ? row.effective_on : calc.effective_on || row.effective_on;
  const consentUntil = cal.consentEnd(today());
  const building = f.unit && one('SELECT * FROM building WHERE id = ?', f.unit.building);
  const flat = building ? `${building.street} ${building.house_no || ''}`.trim() : '';

  const tenants = [];
  const parties = all(`SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL AND (valid_to IS NULL OR valid_to >= ?) AND (valid_from IS NULL OR valid_from <= ?) ORDER BY CASE role WHEN 'tenant_main' THEN 0 ELSE 1 END, id`, a.id, today(), today());
  for (const p of parties) {
    const c = await contact(p.contact_ref, user, problems);
    tenants.push({ contact: p.contact_ref, name: c?.name || p.contact_label || p.contact_ref, salutation: c?.salutation || '', last_name: c?.last_name || '', email: String(c?.email || '').trim() });
  }
  if (!tenants.length) problems.push('Am Mietverhältnis fehlt der Mieter.');
  const forwarding = a.forwarding_address ? parseAddress(a.forwarding_address) : null;
  const target = forwarding || (building?.zip && building.city ? { extra: [], street: flat, zip: building.zip, city: building.city } : null);
  if (!target) problems.push('Für das Anschriftfeld fehlt die Anschrift (Straße, PLZ, Ort am Gebäude).');

  const owners = f.unit ? landlordsOf(f.unit, today()) : [];
  let from = null;
  for (const o of owners) {
    const c = await contact(o.contact_ref, user, problems);
    if (c && street(c) && c.zip && c.city) { from = c; break; }
  }
  if (!owners.length) problems.push('Kein Vermieter erfasst.');
  else if (!from) problems.push('Beim Vermieter fehlt die Anschrift in BH Kontakte.');
  const landlord = owners.map((o) => o.name).join(' und ');
  const account = f.unit ? accountOf(a, f.unit, 'rent', effective) : null;
  if (!account?.iban || !account.holder) problems.push('Kein gültiges Mietkonto mit IBAN und Inhaber zum Wirksamwerden.');

  // what the letter says is what is kept at the record: the values of today
  const fresh = { ...stored, lines: calc.lines, notes: calc.notes, base: calc.base || stored.base, index: calc.index || stored.index, statement: calc.statement || stored.statement, effect_months: calc.effect_months || stored.effect_months, reference: calc.reference || stored.reference };
  const totalOn = (day) => f.terms.filter((t) => t.valid_from <= day && (!t.valid_to || t.valid_to >= day)).reduce((s, t) => s + (t.kind === 'reduction' ? -1 : 1) * t.amount_cents, 0);
  const totalOld = totalOn(effective);
  // a position that already starts later changes the total again: the letter says so
  const later = [...new Set(f.terms.map((t) => t.valid_from).filter((d) => d > effective))].sort()
    .map((from) => ({ from, cents: totalOn(from) + row.new_cents - row.old_cents })).filter((x, i, all) => x.cents !== (i ? all[i - 1].cents : totalOld + row.new_cents - row.old_cents));
  const unitText = `${flat}, ${f.unit?.unit_no || ''}`;
  let text = { subject: '', paragraphs: [] };
  if (!problems.length) {
    text = compose({ row: { ...row, effective_on: effective }, calc: fresh, positions: store.positionsOf(row), today: today(), unit_text: unitText, area_sqm: f.unit.area_sqm,
      total_old_cents: totalOld, total_cents: totalOld + row.new_cents - row.old_cents, later, account, consent_until: consentUntil, rent_table_name: rules.ruleFor('rent_table', f.place, today(), placeRules.all())?.value });
  }
  const salutation = salutationOf(tenants);
  const closing = ['Mit freundlichen Grüßen', landlord];
  const content = {
    number: row.number, agreement: a.number, effective_on: effective, consent_until: row.type === 'comparable' ? consentUntil : null, new_cents: row.new_cents, subject: text.subject, salutation, paragraphs: text.paragraphs, closing,
    sender: [landlord, from && street(from), from && cityLine(from)].filter(Boolean).join(', '),
    recipient: [...tenants.map((t) => t.name), ...(target ? [...target.extra, target.street, `${target.zip} ${target.city}`] : [])],
    place_date: [from?.city, date(today())].filter(Boolean).join(', '),
    body: [salutation, ...text.paragraphs, closing.join('\n')].join('\n\n'),
    recipients: tenants.map((t) => ({ contact: t.contact, name: t.name, email: EMAIL.test(t.email) ? t.email : '', street: target?.street || '', zip: target?.zip || '', city: target?.city || '', country: 'Deutschland' })),
    delivery: a.delivery || null, context: unitText, unit_key: f.unit?.finance_unit_key || f.unit?.number || '',
  };
  const hints = [...calc.notes];
  if (row.type !== 'agreement') hints.push(`Die Daten im Brief gelten bei Zugang im ${date(today()).slice(3)}. Die Freigabe gilt nur in diesem Monat.`);
  const without = content.recipients.filter((r) => !r.email).map((r) => r.name);
  if (without.length) hints.push(`Ohne E-Mail-Adresse: ${without.join(', ')}.`);
  if (row.type === 'comparable' || row.type === 'modernization') hints.push('Für den Nachweis des Zugangs Post mit Einschreiben prüfen.');
  return { content, calc: fresh, fingerprint: crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex'), problems, hints: [...new Set(hints)] };
}

module.exports = { build, unreceived };
