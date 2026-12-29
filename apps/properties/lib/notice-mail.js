'use strict';
/**
 * The confirmation to the tenant: a fixed text as a draft in the person's Gmail, filed as the action „mail“ at the case. It goes out
 * only by the click of that person in BH Vorgänge. Without an address an action says to send a letter.
 */
const apps = require('./apps');
const gateway = require('./gateway');
const { toHtml } = require('./mail-markup');
const { salutationOf } = require('./letter-data');
const { landlordsOf, dayOf } = require('./computed');
const { date } = require('./format');
const { statutoryEnd } = require('./notice-dates');
const { fail } = require('./errors');

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
const TASKS = { draft: 'Kündigungsbestätigung prüfen und senden', letter: 'Bestätigung per Brief schicken', landlord: 'Kündigung anwaltlich prüfen und schriftlich zustellen' };
const CONFIRMED = ['confirmed', 'handover', 'deposit_open'];
const plain = (t) => String(t || '').replaceAll('**', '').replace(/\s+/g, ' ').trim();

const signed = (x, greeting) => [greeting, x.landlord].filter(Boolean).join('\n');
/** x.byMail: the notice came by e-mail and is not effective yet; x.early: the end lies before the statutory period. */
const TEXTS = {
  de: (x) => ({ subject: x.byMail ? `Eingang Ihrer Kündigung: ${x.unit}` : `Bestätigung Ihrer Kündigung: ${x.unit}`, body: [x.salutation,
    ...(x.byMail ? [`wir bestätigen den Eingang Ihrer E-Mail zur Kündigung${x.letter ? ` vom ${x.letter}` : ''} am ${x.received}.`,
      'Eine Kündigung per E-Mail ist noch nicht wirksam (§ 568 BGB). Bitte reichen Sie den unterschriebenen Brief nach.',
      x.early ? `Für ${x.unit} haben wir ein **einvernehmliches** Ende zum **${x.end}** vorgemerkt, vor Ablauf der gesetzlichen Kündigungsfrist.` : `Als Ende des Mietverhältnisses über ${x.unit} haben wir den **${x.end}** vorgemerkt.`]
      : [`wir bestätigen den Eingang Ihrer Kündigung${x.letter ? ` vom ${x.letter}` : ''} am ${x.received}.`,
        x.early ? `Das Mietverhältnis über ${x.unit} endet **einvernehmlich** am **${x.end}**, vor Ablauf der gesetzlichen Kündigungsfrist.` : `Das Mietverhältnis über ${x.unit} endet am **${x.end}**.`]),
    'Für die Wohnungsabnahme melden wir uns zur Terminabsprache. Bitte teilen Sie uns Ihre neue Anschrift und die Bankverbindung für die Abrechnung der Kaution mit.',
    signed(x, 'Mit freundlichen Grüßen')].join('\n\n') }),
  en: (x) => ({ subject: x.byMail ? `Receipt of your notice: ${x.unit}` : `Confirmation of your notice: ${x.unit}`, body: [`Dear ${x.names},`,
    ...(x.byMail ? [`we confirm that we received your e-mail about your notice of termination${x.letter ? ` dated ${x.letter}` : ''} on ${x.received}.`,
      'A notice sent by e-mail is not yet effective (section 568 German Civil Code). Please send us the signed letter.',
      x.early ? `For ${x.unit} we have noted an end **by mutual agreement** on **${x.end}**, before the statutory notice period expires.` : `We have noted **${x.end}** as the end of the tenancy for ${x.unit}.`]
      : [`we confirm that we received your notice of termination${x.letter ? ` dated ${x.letter}` : ''} on ${x.received}.`,
        x.early ? `The tenancy for ${x.unit} ends **by mutual agreement** on **${x.end}**, before the statutory notice period expires.` : `The tenancy for ${x.unit} ends on **${x.end}**.`]),
    'We will contact you to arrange the handover of the flat. Please send us your new address and the bank account for the settlement of the deposit.',
    signed(x, 'Kind regards')].join('\n\n') }),
};

async function contactsOf(f, user) {
  const out = [];
  for (const t of f.tenants) {
    const c = t.ref ? await apps.get('contacts', `/contacts/${t.ref}`, user) : null;
    out.push({ name: c?.name || t.name, salutation: c?.salutation || '', last_name: c?.last_name || '', email: String(c?.email || '').trim() });
  }
  return out;
}
const addressesOf = (tenants) => [...new Set(tenants.map((t) => t.email).filter((e) => EMAIL.test(e)))];

async function draftOf(ctx, tenants, number, byMail) {
  const { f, v, user } = ctx;
  const landlord = f.unit ? landlordsOf(f.unit, dayOf(f.a)).map((l) => l.name).join(' und ') : '';
  const statutory = statutoryEnd({ by: v.terminated_by, received: v.received_on, since: f.a.handed_over_on || f.a.start_on });
  const mail = TEXTS[v.language]({ salutation: plain(salutationOf(tenants)), names: plain(tenants.map((t) => t.name).join(' and ')), unit: plain(f.unitLabel), landlord: plain(landlord),
    letter: v.letter_on ? date(v.letter_on) : '', received: date(v.received_on), end: date(v.end_on), byMail, early: v.end_on < statutory && v.end_on !== v.fixed_end });
  const subject = `${mail.subject.slice(0, 180)} [${number}]`;
  const answer = await gateway.callTool(user.email, 'google_gmail_createDraft', { to: addressesOf(tenants).join(', '), subject, body: toHtml(mail.body), html: true, signature: false });
  const id = /ID:\s*([\w-]+)/.exec(answer)?.[1];
  if (!id) throw fail('Gmail hat keinen Entwurf gemeldet', 502);
  return { draft_id: id, subject, end: v.end_on };
}

/** → { on } when the case already says this end was confirmed, else null; another confirmed end needs a new confirmation. */
function confirmationOf(c, end) {
  if (!c || !(c.fields.confirmed_on || CONFIRMED.includes(c.status))) return null;
  return !c.fields.lease_end || c.fields.lease_end === end ? { on: c.fields.confirmed_on || '' } : null;
}

/** step: { draft_id?, way?, done? }; number: the case of the notice. ctx.stale: draft ids of earlier notices. */
async function ensureConfirmation(ctx, step, number, save) {
  const c = await apps.get('cases', `/cases/${number}`, ctx.user);
  const tenantSide = ctx.v.terminated_by !== 'landlord';
  const confirmed = tenantSide && !step.draft_id && confirmationOf(c, ctx.v.end_on);
  if (confirmed) {
    Object.assign(step, { way: 'confirmed', confirmed_on: confirmed.on, done: true });
    save();
    return;
  }
  const open = c.tasks?.open || [];
  const stale = (t) => !!t.draft_id && ctx.stale.includes(t.draft_id);
  for (const t of open.filter((x) => x.id && x.title === TASKS.draft && stale(x))) {
    await apps.post('cases', `/cases/${number}/tasks/skip`, { action: t.id, reason: 'Durch die neue Kündigung ersetzt' }, ctx.user);
  }
  // a finished action counts only when it carries the draft of this very notice
  const has = (title) => open.some((t) => t.title === title && !stale(t)) || (c.tasks?.done || []).some((t) => t.title === title && !!step.draft_id && t.draft_id === step.draft_id);
  let way = !tenantSide ? 'landlord' : step.draft_id ? 'draft' : '';
  if (!way) {
    const tenants = await contactsOf(ctx.f, ctx.user);
    way = addressesOf(tenants).length ? 'draft' : 'letter';
    if (way === 'draft' && !has(TASKS.draft)) {
      // without the letter nobody knows whether it came by e-mail: no unconditional confirmation then
      if (ctx.docError) throw fail('Das Dokument im DMS ist nicht lesbar: die Bestätigung bitte wiederholen', 502);
      try { Object.assign(step, await draftOf(ctx, tenants, number, ctx.doc ? ctx.doc.by_mail : c.fields.form === 'E-Mail')); } catch (e) { throw e.status ? e : fail(`Gmail: ${e.message}`.slice(0, 300), 502); }
      save();
    }
  }
  if (!has(TASKS[way])) {
    await apps.post('cases', `/cases/${number}/tasks`, { title: TASKS[way], kind: way === 'draft' ? 'mail' : 'todo', ...(way === 'draft' ? { draft_id: step.draft_id } : {}) }, ctx.user);
  }
  Object.assign(step, { way, done: true });
  save();
}

module.exports = { ensureConfirmation, confirmationOf, contactsOf, addressesOf, TASKS };
