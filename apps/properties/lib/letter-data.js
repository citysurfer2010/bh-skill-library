'use strict';
/**
 * What a letter says. facts(): everything from the stored statement, its lines and the people and accounts around it (nothing is
 * computed anew). compose(): facts and wording → the content that is laid out, stored with the letter and mailed.
 */
const { all, one } = require('./db');
const apps = require('./apps');
const { linesOf } = require('./utility-data');
const { landlordsOf, unitsOf, accountOf, dayOf } = require('./computed');
const { overlap, days, addMonths, addDays } = require('./dates');
const { euro, date, ibanGroups } = require('./format');
const { fill } = require('./letter-template');
const { ALLOCATION_KEYS } = require('./model/masters');
const epc = require('./epc');
const { movedTarget, basisChanged, rentAccountHint } = require('./letter-checks');
const { COST_TYPES } = require('./model/masters');

/** Due at the end of the month after the letter. */
const dueDefault = (day) => addDays(addMonths(`${day.slice(0, 7)}-01`, 2), -1);
const street = (c) => String(c?.street || '').trim();
const cityLine = (c) => [c?.zip, c?.city].filter(Boolean).join(' ');

/** "c/o X, Neue Gasse 1, 20095 Hamburg" (lines or commas) → the lines of an address, null without street and postcode */
function parseAddress(text) {
  const parts = String(text || '').split(/[\n,]+/).map((p) => p.trim()).filter(Boolean);
  const at = parts.findIndex((p) => /^\d{4,5}\s+\S/.test(p));
  if (at < 1) return null;
  const [, zip, city] = /^(\d{4,5})\s+(.+)$/.exec(parts[at]);
  return { extra: parts.slice(0, at - 1), street: parts[at - 1], zip, city, country: parts.slice(at + 1).join(', ') };
}

async function contact(ref, user, problems) {
  if (!/^C\d{6}$/.test(ref || '')) return null;
  try { return await apps.get('contacts', `/contacts/${ref}`, user); } catch (e) { problems.push(`Kontakt ${ref} aus BH Kontakte nicht lesbar: ${e.message}`); return null; }
}

function salutationOf(people) {
  const formal = people.every((p) => ['Frau', 'Herr'].includes(p.salutation) && p.last_name);
  const one_ = (p) => (formal ? (p.salutation === 'Frau' ? `Sehr geehrte Frau ${p.last_name}` : `Sehr geehrter Herr ${p.last_name}`) : `Guten Tag ${p.name}`);
  const text = people.map((p, i) => { const s = one_(p); return i ? s[0].toLowerCase() + s.slice(1) : s; }).join(', ');
  return `${text || 'Guten Tag'},`;
}

/** → { facts, problems } for a stored statement; problems forbid a release. */
async function facts(row, { day, dueOn, creditMode }, user) {
  const problems = [];
  const hints = [];
  const agreement = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
  const period = { from: row.period_from, to: row.period_to };
  const lines = linesOf(row.id);
  const repairsCents = lines.filter((l) => l.kind === 'repair').reduce((s, l) => s + l.amount_cents, 0);
  const total = (row.result_cents || 0) + repairsCents;
  const unit = unitsOf(agreement, dayOf(agreement))[0];
  const building = unit && one('SELECT * FROM building WHERE id = ?', unit.building);
  const usage = overlap(period, { from: agreement.start_on, to: agreement.end_on }) || period;

  // tenants: the names are the ones of the statement, the contacts give address, mail and form of address
  const parties = all("SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL ORDER BY CASE role WHEN 'tenant_main' THEN 0 ELSE 1 END, id", row.agreement)
    .filter((p) => overlap(usage, { from: p.valid_from, to: p.valid_to }));
  // names may contain a comma themselves: both sides are split the same way
  const listed = (text) => String(text || '').split(', ').sort().join('|');
  if (listed(parties.map((p) => p.contact_label || p.contact_ref).join(', ')) !== listed(row.tenant_names)) problems.push('Die Mieter am Mietverhältnis passen nicht mehr zur freigegebenen Abrechnung. Bitte die Abrechnung korrigieren.');
  const tenants = [];
  for (const p of parties) {
    const c = await contact(p.contact_ref, user, problems);
    const name = p.contact_label || c?.name || p.contact_ref;
    tenants.push({ contact: p.contact_ref, name, salutation: c?.salutation || '', last_name: c?.last_name || '', email: c?.email || '', street: street(c), zip: c?.zip || '', city: c?.city || '', country: c?.country || '' });
  }
  if (!tenants.length) problems.push('Am Mietverhältnis fehlt der Mieter.');
  if (basisChanged(row, agreement)) problems.push('Beginn, Ende oder Art der Vereinbarung am Mietverhältnis sind anders als bei der Freigabe der Abrechnung. Bitte die Abrechnung korrigieren.');

  // where the letter goes: the forwarding address, after moving out the new address of the contact, else the flat
  const flatStreet = building ? `${building.street} ${building.house_no || ''}`.trim() : '';
  let target = null; let unknownAddress = false;
  if (agreement.forwarding_address) {
    target = parseAddress(agreement.forwarding_address);
    if (!target) problems.push('Die Nachsendeanschrift ist nicht lesbar. Bitte als „Straße Nr., PLZ Ort“ eintragen.');
  } else if (agreement.end_on && agreement.end_on < day) {
    const moved = movedTarget(agreement, tenants, building, flatStreet);
    target = moved.target; unknownAddress = !!moved.unknown;
    if (moved.problem) problems.push(moved.problem);
    if (moved.hint) hints.push(moved.hint);
  } else if (building?.zip && building.city) target = { extra: [], street: flatStreet, zip: building.zip, city: building.city, country: '' };
  if (!target && !problems.some((p) => /Anschrift/.test(p))) problems.push('Für das Anschriftfeld fehlt die Anschrift (Straße, PLZ, Ort am Gebäude).');

  // sender: the owners of the flat
  const owners = unit ? landlordsOf(unit, day) : [];
  let from = null;
  for (const o of owners) {
    const c = await contact(o.contact_ref, user, problems);
    if (c && street(c) && c.zip && c.city) { from = c; break; }
  }
  if (!owners.length) problems.push('Kein Vermieter erfasst (Eigentümer an der Einheit, am Gebäude oder an der Liegenschaft).');
  else if (!from) problems.push('Beim Vermieter fehlt die Anschrift in BH Kontakte.');
  const landlord = owners.map((o) => o.name).join(' und ');

  const due = dueOn || dueDefault(day);
  const account = total > 0 && unit ? accountOf(agreement, unit, 'rent', due) : null;
  if (total > 0 && !account) problems.push(`Für die Wohnung ist am ${date(due)} kein Mietkonto zugeordnet.`);
  if (total > 0 && account && !account.holder) problems.push('Beim Mietkonto fehlt der Kontoinhaber.');
  const several = account && rentAccountHint(agreement, unit, account, due);
  if (several) hints.push(several);

  const settled = row.repairs_only ? [] : [agreement.utility_arrangement === 'prepayment' && 'operating', agreement.heating_arrangement === 'prepayment' && 'heating'].filter(Boolean);
  return { problems, hints, facts: {
    statement: row.number, agreement: agreement.number, unit_key: unit?.finance_unit_key || unit?.number || '', period, usage, settled, repairs_only: !!row.repairs_only, lines, result_cents: row.result_cents,
    day, due_on: due, credit_mode: creditMode, delivery: agreement.delivery || null, tenants, target, unknown_address: unknownAddress, landlord,
    sender: [landlord, from && street(from), from && cityLine(from)].filter(Boolean).join(', '), place: from?.city || '',
    address: flatStreet ? `${flatStreet}, ${cityLine(building)}` : row.address || '', zip: building?.zip || '', city: building?.city || '', street: flatStreet,
    account: account && { holder: account.holder, iban: account.iban, bic: account.bic || '' },
    case_ref: one("SELECT ref FROM link WHERE agreement = ? AND kind = 'case' AND archived_at IS NULL ORDER BY id", agreement.id)?.ref || null,
  } };
}

const WEG_SUM = COST_TYPES.find((c) => c[0] === 'weg_operating')[1];
const isWegSum = (l) => String(l.label).replace(/^[^:]+: /, '') === WEG_SUM;

const hasWegSum = (f) => f.lines.some(isWegSum);
const KEYED = (l) => [l.allocation_key && ALLOCATION_KEYS[l.allocation_key], l.key_share !== null && l.key_total !== null && `${l.key_share.toLocaleString('de-DE', { maximumFractionDigits: 4 })} von ${l.key_total.toLocaleString('de-DE', { maximumFractionDigits: 4 })}`].filter(Boolean).join(': ');

/** The cost table and what stands under it. */
function figures(f) {
  const own = f.lines.filter((l) => !['prepayment', 'repair'].includes(l.kind));
  const prefixes = new Set(own.map((l) => /^([^:]+): /.exec(l.label)?.[1]).filter(Boolean));
  const short = (label) => (prefixes.size < 2 ? label.replace(/^[^:]+: /, '') : label);
  const time = (l) => (l.numerator !== null ? `${l.numerator}/${l.denominator}` : /Gradtagsanteile/.test(l.way || '') ? 'Gradtage' : '');
  const rows = own.map((l) => [short(l.label), l.total_cents !== null ? euro(l.total_cents) : '', KEYED(l) || (isWegSum(l) && f.attached ? 'siehe Anlage' : ''), l.base_cents !== null && l.kind !== 'co2' ? euro(l.base_cents) : '', time(l), euro(l.amount_cents)]);
  const notes = own.filter((l) => /Gradtagsanteile|Schätzung|laut Ablesung|Ablesewert/.test(l.way || '')).map((l) => `${short(l.label)}: ${l.way}`);
  if (f.attached && own.some(isWegSum)) notes.push(`${WEG_SUM}: Die Einzelaufstellung liegt als Anlage bei.`);
  const sum = (kinds) => f.lines.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount_cents, 0);
  const costs = sum(['cost', 'heating']); const tax = sum(['tax']); const co2 = sum(['co2']); const paid = sum(['prepayment']);
  const summary = [['Umlagefähige Betriebs- und Heizkosten', euro(costs)], tax && ['Grundsteuer', euro(tax)], co2 && ['abzüglich CO2-Anteil Vermieter', euro(co2)], ['Ihr Kostenanteil', euro(costs + tax + co2)], ['abzüglich Vorauszahlungen', euro(paid)]].filter(Boolean);
  const advances = f.lines.filter((l) => l.kind === 'prepayment').map((l) => {
    const m = /^(.*) \(([\d,]+) Monate\)$/.exec(l.label);
    return m ? `${m[1]}: ${m[2]} Monate × ${euro(l.base_cents)} = ${euro(-l.amount_cents)}` : `${l.label}: ${euro(-l.amount_cents)}`;
  });
  return { rows, notes, summary, advances, co2: -co2 || 0, sum: euro(costs + tax + co2) };
}

/** facts and wording → the content of the letter; plain strings only, so it can be stored as it is */
function compose(f, texts) {
  const repairs = f.lines.filter((l) => l.kind === 'repair');
  const repairsCents = repairs.reduce((s, l) => s + l.amount_cents, 0);
  const result = f.result_cents;
  const total = (result || 0) + repairsCents;
  const period = `${date(f.period.from)} - ${date(f.period.to)}`;
  const year = f.period.to.slice(0, 4);
  const names = f.tenants.map((t) => t.name);
  const salutation = salutationOf(f.tenants);
  const figure = figures(f);
  const values = { period, year, letter_date: date(f.day), due_date: date(f.due_on), result: euro(Math.abs(result || 0)), repairs: euro(repairsCents), total: euro(Math.abs(total)), co2: euro(figure.co2),
    address: f.address, salutation, landlord: f.landlord };
  const t = (key) => fill(texts[key], values);

  const outcome = [];
  if (!f.repairs_only) outcome.push(t(result > 0 ? 'result_payment' : result < 0 ? 'result_credit' : 'result_even'));
  if (repairs.length) outcome.push(f.repairs_only ? `Die Reparaturkosten betragen ${euro(repairsCents)}.` : t(total >= 0 ? 'repairs_sum' : 'repairs_credit'));
  values.summary = outcome.join('\n');

  const body = t(f.repairs_only ? 'intro_repairs' : 'intro').split(/\n\n+/).map((text) => ({ text }));
  body.push(...outcome.map((text) => ({ text, bold: true })));
  let payment = null; let qr = null;
  if (total > 0) {
    const account = f.account || { holder: '(Mietkonto fehlt)', iban: '', bic: '' };
    const purpose = t('payment_purpose');
    body.push({ text: t(repairs.length ? 'payment_request_repairs' : 'payment_request') });
    payment = [['Kontoinhaber:', account.holder], ['IBAN:', ibanGroups(account.iban)], account.bic && ['BIC:', account.bic], ['Betrag:', euro(total)], ['Verwendungszweck:', purpose]].filter(Boolean);
    qr = f.account && epc.payload({ payee: account.holder, iban: account.iban, bic: account.bic, amount_cents: total, reference: purpose });
  } else if (total < 0) body.push({ text: t(f.credit_mode === 'offset' ? 'credit_offset' : 'credit_payout') });

  const subjects = f.repairs_only ? [t('subject_repairs')] : f.settled.map((side) => t(`subject_${side}`));
  const recipient = [...names, ...(f.target ? [...f.target.extra, f.target.street, `${f.target.zip} ${f.target.city}`, f.target.country].filter(Boolean) : ['(Anschrift fehlt)'])];
  return {
    header: [[f.zip, f.city, f.street].filter(Boolean).join(', '), names.join(', '), year].join(' / '),
    sender: f.sender || '(Vermieter fehlt)', recipient, place_date: [f.place, date(f.day)].filter(Boolean).join(', '), subjects, salutation, body, payment, qr, closing: [t('closing'), f.landlord],
    page: {
      title: f.repairs_only ? 'Reparaturkosten' : 'Abrechnung der einzelnen Kostenpositionen',
      periods: f.repairs_only ? [['Zeitraum:', date(f.period.from), date(f.period.to), String(days(f.period.from, f.period.to))]]
        : [['Abrechnungszeitraum:', date(f.period.from), date(f.period.to), String(days(f.period.from, f.period.to))], ['Nutzungsdauer:', date(f.usage.from), date(f.usage.to), String(days(f.usage.from, f.usage.to))]],
      costs: f.repairs_only ? null : { rows: figure.rows, sum: figure.sum, summary: figure.summary, notes: figure.notes, advances: figure.advances, co2: figure.co2 ? t('co2_note') : null,
        result: [result > 0 ? 'Ihre Nachzahlung:' : result < 0 ? 'Ihr Guthaben:' : 'Ausgeglichen:', euro(Math.abs(result || 0))] },
      repairs: repairs.length ? { rows: repairs.map((l) => [l.label, euro(l.amount_cents)]), before: f.repairs_only ? null : [result < 0 ? 'Guthaben aus der Nebenkostenabrechnung' : 'Nachzahlung aus der Nebenkostenabrechnung', euro(result < 0 ? result : result || 0)],
        total: [total < 0 ? 'Gesamtbetrag (Guthaben)' : 'Gesamtbetrag', euro(Math.abs(total))] } : null,
    },
    mail: { subject: t('email_subject').replace(/\s+/g, ' '), body: t('email_body'), recipients: f.tenants.map((x) => ({ contact: x.contact, name: x.name, email: x.email,
      ...(f.unknown_address ? { street: '', zip: '', city: '' } : { street: f.target?.street || '', zip: f.target?.zip || '', city: f.target?.city || '' }), country: f.target?.country || 'Deutschland' })) },
    amount_cents: total, due_on: total > 0 ? f.due_on : null, delivery: f.delivery, period: f.period, agreement: f.agreement, unit_key: f.unit_key, case_ref: f.case_ref, credit_mode: f.credit_mode,
  };
}

module.exports = { hasWegSum, facts, compose, parseAddress, dueDefault, salutationOf };
