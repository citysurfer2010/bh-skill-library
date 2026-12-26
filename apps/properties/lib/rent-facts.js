'use strict';
/** What the reminder of a stage needs: tenants of today with their addresses, unit, rent account. → { notice } or { code, problem } */
const { all, one } = require('./db');
const apps = require('./apps');
const { unitsOf, accountOf, accountNotices, landlordsOf } = require('./computed');
const confirm = require('./rent-confirm');
const { salutationOf } = require('./letter-data');
const { amounts } = require('./rent-steps');
const { compose } = require('./rent-mail');

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const stop = (code, problem) => ({ code, problem });

/**
 * code: no_email | no_account | two_accounts | no_unit | no_tenant | contact_archived (for a person) · contacts (try again at the next run)
 * · confirm (the mail is ready but nobody has confirmed exactly this content; notice and fingerprint come along)
 */
async function factsOf(group, today, user) {
  const a = group.agreement;
  const parties = all(`SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)
    ORDER BY CASE role WHEN 'tenant_main' THEN 0 ELSE 1 END, id`, a.id, today, group.date);
  if (!parties.length) return stop('no_tenant', 'Am Mietverhältnis ist heute kein Mieter erfasst.');
  const unit = unitsOf(a, group.date)[0];
  if (!unit) return stop('no_unit', 'Am Mietverhältnis fehlt die Einheit.');
  const account = accountOf(a, unit, 'rent', group.date);
  const two = accountNotices(a, unit, group.date)[0];
  if (two) return stop('two_accounts', `${two.text} Bitte nur eines gelten lassen.`);
  if (!account?.iban || !account.holder) return stop('no_account', 'Kein gültiges Mietkonto mit IBAN und Inhaber zum Beginn der Stufe: ein Konto mit Zweck Mieteingang zuordnen.');
  const tenants = [];
  for (const p of parties) {
    let c = null;
    if (/^C\d{6}$/.test(p.contact_ref || '')) {
      try { c = await apps.get('contacts', `/contacts/${p.contact_ref}`, user); } catch (e) { return stop('contacts', `BH Kontakte nicht lesbar: ${e.message}`); }
    }
    if (c?.archived) return stop('contact_archived', `Der Kontakt ${c.name} ist in BH Kontakte archiviert: bitte am Mietverhältnis ersetzen.`);
    tenants.push({ contact: c ? p.contact_ref : '', name: c?.name || p.contact_label || p.contact_ref, salutation: c?.salutation || '', last_name: c?.last_name || '', email: String(c?.email || '').trim() });
  }
  const recipients = tenants.filter((t) => EMAIL.test(t.email)).map((t) => ({ contact: t.contact, name: t.name, email: t.email }));
  if (!recipients.length) return { ...stop('no_email', 'Kein Mieter hat eine E-Mail-Adresse in BH Kontakte: bitte einen Brief schicken.'), contact: tenants[0].contact };
  const building = one('SELECT * FROM building WHERE id = ?', unit.building);
  const unitText = `${building.street} ${building.house_no || ''}`.trim() + `, ${unit.unit_no}`;
  const money = amounts(a.id, group.date);
  const mail = compose({ number: a.number, date: group.date, kinds: [...new Set(group.stages.map((s) => s.term.kind))], amounts: money, salutation: salutationOf(tenants), unit_text: unitText,
    surnames: tenants.map((t) => t.last_name || t.name).join(' und '), account, landlord: landlordsOf(unit, group.date).map((l) => l.name).join(' und ') || account.holder });
  const without = tenants.filter((t) => !EMAIL.test(t.email)).map((t) => t.name);
  const notice = { key: group.key, agreement: a.number, date: group.date, ...mail, recipients: recipients.slice(0, 10), total_cents: money.total_cents, old_total_cents: money.old_total_cents,
    context: unitText, unit_key: unit.finance_unit_key || '', hint: without.length ? `Ohne E-Mail-Adresse: ${without.join(', ')}.` : '' };
  const out = { notice, iban: account.iban, fingerprint: confirm.fingerprintOf(notice) };
  return confirm.isConfirmed(group, out.fingerprint) ? out : { ...out, ...stop('confirm', 'Noch nicht bestätigt: geht erst nach „Stimmt so“ raus.') };
}

module.exports = { factsOf };
