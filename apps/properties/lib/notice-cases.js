'use strict';
/**
 * The three cases of a notice in BH Vorgänge. An open case of the same kind at the flat is used again; a new one carries a key of
 * this notice, so a repeated attempt creates nothing twice. Template steps that another of the three covers are left out.
 */
const apps = require('./apps');
const { addDays } = require('./dates');
const { date } = require('./format');

const DEPOSIT = 'Kaution abrechnen';
const TERMINATOR = { tenant: 'Mieter', landlord: 'Vermieter' };
const HANDOVER_TASKS = ['Termin vereinbaren', 'Protokoll mit Zählerständen und Schlüsseln', 'Neue Anschrift und Bankverbindung erfragen'];
const tenantField = (f) => (f.tenants[0]?.ref ? { tenant: { ref: f.tenants[0].ref, label: f.tenants[0].name } } : {});

const KINDS = {
  termination: { label: 'Kündigung', skip: ['Eingang bestätigen', 'Übergabetermin', 'Neuvermietung starten', 'Übergabeprotokoll', 'Zählerstände'],
    title: (f) => `Kündigung ${f.unitLabel}: ${f.names}`,
    fields: (f, v, doc) => ({ terminated_by: TERMINATOR[v.terminated_by], ...tenantField(f), ...(v.letter_on ? { letter_on: v.letter_on } : {}), received_on: v.received_on,
      requested_end: v.end_on, ...(doc?.by_mail ? { form: 'E-Mail' } : {}) }) },
  handover: { label: 'Wohnungsabnahme', title: (f, v) => `Wohnungsabnahme ${f.unitLabel} zum ${date(v.end_on)}`, tasks: HANDOVER_TASKS,
    fields: (f) => ({ direction: 'Auszug', ...tenantField(f) }), dates: (v) => ({ due_on: v.end_on, remind_on: addDays(v.end_on, -42) }),
    fits: (c) => c.fields.direction !== 'Einzug' },
  rental: { label: 'Neuvermietung', skip: ['Kündigung bestätigen', 'Übergabe mit Protokoll', 'Kaution abrechnen'],
    title: (f, v) => `Neuvermietung ab ${date(addDays(v.end_on, 1))} ${f.unitLabel}`, fields: (f, v) => ({ tenant: f.names, move_out: v.end_on }) },
};

/** Without a tenant field a case is only taken when it names the tenant and is not older than the tenancy. */
function ofTenancy(c, f) {
  const t = c.fields.tenant;
  if (t) return typeof t === 'object' ? f.tenants.some((x) => x.ref === t.ref) : f.tenants.some((x) => t.includes(x.name));
  const named = (c.links || []).some((l) => l.kind === 'contact' && f.tenants.some((x) => x.ref === l.ref)) || f.tenants.some((x) => x.name && c.title.includes(x.name));
  return named && String(c.created_at || '').slice(0, 10) >= f.a.start_on;
}

/** The open case of this kind at the flat, else null. previous: numbers of cases from earlier notices of this tenancy. */
async function openAtFlat(type, f, previous, user) {
  if (!f.unitKey) return null;
  const { items } = await apps.get('cases', `/cases?unit=${encodeURIComponent(f.unitKey)}&type=${type}&phase=open,in_progress,waiting`, user);
  for (const item of items) {
    const c = await apps.get('cases', `/cases/${item.number}`, user);
    if ((previous.has(c.number) || ofTenancy(c, f)) && (KINDS[type].fits?.(c) ?? true)) return c;
  }
  return null;
}

/** What saving would use again: [{ type, case }] */
async function foundCases(f, previous, user) {
  const out = [];
  for (const type of Object.keys(KINDS)) {
    const c = await openAtFlat(type, f, previous, user);
    if (c) out.push({ type, case: c });
  }
  return out;
}

function linksOf(f, v, doc, earlier) {
  return [...(f.unitKey ? [{ kind: 'unit', ref: f.unitKey, label: f.unitLabel }] : []),
    ...f.tenants.filter((t) => t.ref).map((t) => ({ kind: 'contact', ref: t.ref, label: t.name })),
    ...(v.document_ref ? [{ kind: 'document', ref: v.document_ref, label: doc?.label || v.document_ref }] : []),
    ...earlier.map((number) => ({ kind: 'case', ref: number }))];
}

/**
 * ctx: { f, v, doc, noticeId, previous, user }; step: the stored state of this kind ({ number?, reused?, done? }), kept up by save().
 * earlier: numbers of the cases to link to.
 */
async function ensureCase(type, ctx, step, earlier, save) {
  const kind = KINDS[type]; const { f, v, doc, user } = ctx;
  const links = linksOf(f, v, doc, earlier);
  if (!step.number) {
    const found = await openAtFlat(type, f, ctx.previous, user);
    const c = found || await apps.post('cases', '/cases', { type, title: kind.title(f, v).slice(0, 200), external_key: `properties:notice:${ctx.noticeId}:${type}`, assignee_kind: 'me',
      fields: kind.fields(f, v, doc), links, ...(kind.dates?.(v) || {}), ...(kind.skip ? { skip_steps: kind.skip } : {}) }, user);
    Object.assign(step, { number: c.number, reused: !!found });
    save();
  }
  let c = await apps.get('cases', `/cases/${step.number}`, user);
  if (step.reused) {
    // what somebody keeps by hand stays: only empty values are filled; a case of an earlier notice gets the new title and dates
    const ours = ctx.previous.has(step.number);
    const fields = Object.fromEntries(Object.entries(kind.fields(f, v, doc)).filter(([k]) => ours || !c.fields[k]));
    const dates = Object.fromEntries(Object.entries(kind.dates?.(v) || {}).filter(([k]) => ours || !c[k]));
    const patch = { ...(Object.keys(fields).length ? { fields } : {}), ...dates, ...(ours ? { title: kind.title(f, v).slice(0, 200) } : {}) };
    if (Object.keys(patch).length) c = await apps.patch('cases', `/cases/${step.number}`, { version: c.version, ...patch }, user);
    for (const link of links) await apps.post('cases', `/cases/${step.number}/links`, link, user);
  }
  const known = new Set([...(c.tasks?.open || []), ...(c.tasks?.done || [])].map((t) => t.title));
  const wanted = [...(kind.tasks || [])];
  // a case that was there before may lack the template step for the deposit
  if (type === 'termination' && step.reused && !f.a.no_deposit && !(c.children || []).some((x) => x.title === DEPOSIT)) wanted.push(DEPOSIT);
  for (const title of wanted.filter((t) => !known.has(t))) await apps.post('cases', `/cases/${step.number}/tasks`, { title, kind: 'todo' }, user);
  step.done = true;
  save();
}

module.exports = { KINDS, ensureCase, foundCases };
