'use strict';
/**
 * „Kündigung erfassen“ in one step: first the tenancy (with its rules and version), then the cases and the confirmation. What fails
 * afterwards never undoes the tenancy; calling again goes on at the missing step. Taking it back deletes nothing.
 */
const { run, nowIso } = require('./db');
const guarded = require('./refusals');
const records = require('./records');
const apps = require('./apps');
const events = require('./events');
const { only, validDay } = require('./values');
const { today } = require('./dates');
const { date } = require('./format');
const { fail } = require('./errors');
const { factsOf, suggestDocument, documentOf, hintsOf } = require('./notice-facts');
const { KINDS, ensureCase, foundCases } = require('./notice-cases');
const { openRowOf, activeOf, earlierOf, fixedBefore } = require('./notice-history');
const { ensureConfirmation, confirmationOf, contactsOf, addressesOf, TASKS } = require('./notice-mail');
const { obsoleteOf, mailOutcome } = require('./notice-text');
const { statutoryEnd } = require('./notice-dates');

const FIELDS = ['terminated_by', 'letter_on', 'received_on', 'end_on', 'document_ref', 'language'];
const busy = new Set();
/** The agreed end of a fixed-term contract, apart from what a notice entered. */
function fixedEndOf(a) {
  if (!a.terminated_on) return a.end_on;
  const row = activeOf(a);
  return row ? row.previous_end_on : fixedBefore(a);
}

/** What the tenancy shows: the end, the three cases and whether everything is there. */
function stateOf(a) {
  const row = activeOf(a);
  const done = row ? JSON.parse(row.progress) : null;
  const cases = Object.entries(KINDS).map(([key, k]) => ({ key, label: k.label, number: done?.[key]?.number || '', url: done?.[key]?.number ? `/cases/c/${done[key].number}` : '' }));
  return { number: a.number, version: a.version, terminated_on: a.terminated_on, end_on: a.end_on, draft: !!a.draft, recorded: !!done, restore_end: a.terminated_on ? fixedEndOf(a) || null : null,
    complete: !!done && [...Object.keys(KINDS), 'mail'].every((key) => done[key]?.done), cases: done ? cases.filter((c) => c.number) : [] };
}

async function planOf(f, v, user) {
  let found = []; let unread = '';
  try { found = await foundCases(f, earlierOf(f.a).cases, user); } catch (e) { unread = `BH Vorgänge ist nicht lesbar (${e.message}).`; }
  const missing = Object.entries(KINDS).filter(([key]) => !found.some((x) => x.type === key)).map(([, k]) => k.label);
  const confirmed = confirmationOf(found.find((x) => x.type === 'termination')?.case, v.end_on);
  let mail = 'Zur anwaltlichen Prüfung vorgemerkt, keine E-Mail.';
  if (v.terminated_by !== 'landlord') {
    try {
      const to = confirmed ? [] : addressesOf(await contactsOf(f, user));
      if (confirmed) mail = `Schon bestätigt${confirmed.on ? ` am ${date(confirmed.on)}` : ''}: kein neuer Entwurf.`;
      else mail = to.length ? `E-Mail-Entwurf an ${to.join(', ')} (gesendet wird erst durch dich).` : `Keine E-Mail-Adresse: Aktion „${TASKS.letter}“.`;
    } catch (e) { mail = `Bestätigung: BH Kontakte ist nicht lesbar (${e.message}).`; }
  }
  return [`Gekündigt, Ende ${v.end_on ? date(v.end_on) : 'wie angegeben'}.`, ...(unread ? [unread] : []),
    ...(found.length ? [`Weiterverwendet: ${found.map((x) => `${x.case.number} „${x.case.title}“`).join(', ')}.`] : []),
    ...(missing.length && !unread ? [`Neu in BH Vorgänge: ${missing.join(', ')}.`] : []), mail];
}

/** The values for the dialog. query: state=1 for the page of the tenancy only, else what was typed so far. */
async function prepare(ref, query, user) {
  only(query, [...FIELDS, 'state']);
  const f = factsOf(ref);
  if (query.state) return stateOf(f.a);
  const notes = [];
  let doc = null;
  try {
    if (query.document_ref !== undefined) doc = await documentOf(query.document_ref, user);
    else {
      const { hit, other } = await suggestDocument(f, user);
      doc = hit;
      if (other) notes.push({ severity: 'info', text: `Im DMS liegt ${other.ref} „${other.label}“ (Absender ${other.sender || 'unbekannt'}, vom ${date(other.day)}) ohne erkennbaren Bezug zu den Mietern: bitte prüfen und selbst auswählen.` });
    }
  } catch (e) { notes.push({ severity: 'info', text: `DMS: ${e.message}` }); }
  const day = (v) => (v && validDay(v) ? v : '');
  const v = { terminated_by: query.terminated_by || f.a.terminated_by || 'tenant', received_on: day(query.received_on) || f.a.terminated_on || doc?.received_on || today(), language: query.language || 'de' };
  v.letter_on = query.letter_on === undefined ? doc?.letter_on || '' : day(query.letter_on);
  const fixed = fixedEndOf(f.a) || null;
  const next = statutoryEnd({ by: v.terminated_by, received: v.received_on, since: f.a.handed_over_on || f.a.start_on });
  v.end_on = day(query.end_on) || (f.a.terminated_on && f.a.end_on) || (fixed && fixed < next ? fixed : next);
  v.document_ref = query.document_ref === undefined ? doc?.ref || '' : query.document_ref;
  const { statutory_end, hints } = hintsOf(f, v, doc, fixed);
  return { ...stateOf(f.a), tenants: f.names, unit: f.unitLabel, values: v, document_label: doc?.label || v.document_ref,
    document_note: doc ? `Absender: ${doc.sender || 'unbekannt'}, vom ${date(doc.day)}` : '', statutory_end, hints: [...(doc && !doc.by_mail && !query.received_on && !f.a.terminated_on ? [{ severity: 'info', text: '„Eingegangen am“ ist der Tag, an dem der Brief ins DMS kam: bitte den tatsächlichen Zugang prüfen.' }] : []), ...hints, ...notes], plan: await planOf(f, v, user) };
}

function check(input) {
  if (!['tenant', 'landlord'].includes(input.terminated_by)) throw fail('Gekündigt von: Mieter oder Vermieter', 400, { field: 'terminated_by' });
  for (const [k, label] of [['received_on', 'Eingegangen am'], ['end_on', 'Ende am']]) if (!validDay(input[k] || '')) throw fail(`${label}: Datum fehlt`, 400, { field: k });
  if (input.letter_on && !validDay(input.letter_on)) throw fail('Schreiben vom: Datum als JJJJ-MM-TT', 400, { field: 'letter_on' });
  if (input.document_ref && !/^D\d{6}$/.test(input.document_ref)) throw fail('Dokumentnummer wie D000001', 400, { field: 'document_ref' });
}

/** Step a: the tenancy and the notice row, both or neither. */
function store(f, input, user) {
  check(input);
  if (f.a.draft) throw fail('Ein Entwurf lässt sich nicht kündigen', 409);
  if (input.end_on < f.a.start_on) throw fail('Ende am: liegt vor dem Beginn', 400, { field: 'end_on' });
  if (input.version === undefined) throw fail('version fehlt');
  const previous = fixedEndOf(f.a);
  guarded(() => {
    records.update('agreement', f.a.number, { version: input.version, terminated_on: input.received_on, terminated_by: input.terminated_by, end_on: input.end_on }, user);
    run('UPDATE notice SET withdrawn_at = ?, withdrawn_by = ?, withdraw_reason = ? WHERE agreement = ? AND withdrawn_at IS NULL', nowIso(), user.email, 'Kündigung am Mietverhältnis von Hand entfernt', f.a.id);
    run('INSERT INTO notice (agreement, letter_on, document_ref, language, previous_end_on, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      f.a.id, input.letter_on || null, input.document_ref || null, input.language === 'en' ? 'en' : 'de', previous, user.email, nowIso());
  });
}

/** Steps b and c, each on its own; what is done is not done again. */
async function follow(f, user) {
  const row = activeOf(f.a);
  const progress = JSON.parse(row.progress);
  const save = () => run('UPDATE notice SET progress = ? WHERE id = ?', JSON.stringify(progress), row.id);
  const v = { terminated_by: f.a.terminated_by, received_on: f.a.terminated_on, end_on: f.a.end_on, fixed_end: row.previous_end_on, letter_on: row.letter_on || '', document_ref: row.document_ref || '', language: row.language };
  let doc = null; let docError = false;
  try { doc = await documentOf(v.document_ref, user); } catch { docError = true; }
  const earlier = earlierOf(f.a, row.id);
  const ctx = { f, v, doc, docError, noticeId: row.id, previous: earlier.cases, stale: earlier.drafts.map((m) => m.draft_id), user };
  const steps = [{ key: 'agreement', label: 'Mietverhältnis', ok: true, state: 'Gespeichert', text: `Gekündigt zum ${date(v.end_on)}` }];
  const attempt = async (key, label, fn) => {
    progress[key] ||= {};
    const fresh = !progress[key].done;
    try {
      if (fresh) await fn(progress[key]);
      const s = progress[key];
      steps.push({ key, label, ok: true, ...(key === 'mail' ? { ...mailOutcome(s, fresh), number: progress.termination.number }
        : { state: s.reused ? 'Verknüpft' : 'Angelegt', number: s.number, text: `${s.number}${s.reused ? ' (vorhandener Vorgang)' : ''}` }) });
    } catch (e) {
      if (!e.status) console.error(e);
      steps.push({ key, label, ok: false, text: e.status ? e.message : 'Das hat nicht geklappt' });
    }
  };
  const needed = (label) => () => { throw fail(`${label}: erst nach dem Kündigungsvorgang`, 409); };
  await attempt('termination', KINDS.termination.label, (s) => ensureCase('termination', ctx, s, [], save));
  const first = progress.termination.number;
  await attempt('handover', KINDS.handover.label, first ? (s) => ensureCase('handover', ctx, s, [first], save) : needed('Wohnungsabnahme'));
  await attempt('rental', KINDS.rental.label, first ? (s) => ensureCase('rental', ctx, s, [first, progress.handover.number].filter(Boolean), save) : needed('Neuvermietung'));
  await attempt('mail', v.terminated_by === 'landlord' ? 'Zustellung' : 'Bestätigung', first ? (s) => ensureConfirmation(ctx, s, first, save) : needed('Bestätigung'));
  return { steps, obsolete: obsoleteOf(earlier.drafts) };
}

async function locked(ref, work) {
  const number = factsOf(ref).a.number;
  if (busy.has(number)) throw fail('Die Kündigung wird gerade gespeichert', 409);
  busy.add(number);
  try { return await work(factsOf(ref)); } finally { busy.delete(number); }
}

/** input: { version, …FIELDS }. A second call for a recorded notice finishes what is missing. */
async function record(ref, input, user) {
  only(input, ['version', ...FIELDS]);
  return locked(ref, async (f) => {
    const row = activeOf(f.a);
    if (row) {
      if (!f.a.end_on) throw fail('Am Mietverhältnis fehlt das Ende: bitte dort eintragen', 409);
      const stored = { terminated_by: f.a.terminated_by, received_on: f.a.terminated_on, end_on: f.a.end_on, letter_on: row.letter_on || '', document_ref: row.document_ref || '' };
      if (Object.entries(stored).some(([k, v]) => input[k] !== undefined && input[k] !== v)) throw fail('Die Kündigung ist schon mit anderen Angaben erfasst: zuerst zurücknehmen', 409);
    } else store(f, input, user);
    const out = await follow(factsOf(ref), user);
    return { ...stateOf(factsOf(ref).a), ...out };
  });
}

/** input: { version, reason } — a person only. */
async function withdraw(ref, input, user) {
  only(input, ['version', 'reason']);
  const reason = String(input.reason || '').trim().slice(0, 500);
  if (!reason) throw fail('Grund fehlt', 400, { field: 'reason' });
  return locked(ref, async (f) => {
    if (!f.a.terminated_on) throw fail('Es ist keine Kündigung erfasst', 409);
    const row = openRowOf(f.a);
    const restored = fixedEndOf(f.a) || '';
    guarded(() => {
      records.update('agreement', f.a.number, { version: input.version, terminated_on: '', terminated_by: '', end_on: restored }, user);
      if (row) run('UPDATE notice SET withdrawn_at = ?, withdrawn_by = ?, withdraw_reason = ? WHERE id = ?', nowIso(), user.email, reason, row.id);
      events.add('agreement', f.a.id, user, { kind: 'change', field: 'notice', old: date(f.a.end_on), next: `zurückgenommen: ${reason}` });
    });
    const progress = row ? JSON.parse(row.progress) : {};
    const problems = [];
    const note = `Die Kündigung (Ende ${date(f.a.end_on)}) wurde am ${date(today())} zurückgenommen. Grund: ${reason}`;
    for (const number of Object.keys(KINDS).map((k) => progress[k]?.number).filter(Boolean)) {
      try {
        await apps.post('cases', `/cases/${number}/comments`, { text: note }, user);
        if (number !== progress.termination?.number) continue;
        const c = await apps.get('cases', `/cases/${number}`, user);
        // the confirmation must not go out by mistake: the action is set to „nicht gemacht“, the draft stays in Gmail
        for (const t of (c.tasks?.open || []).filter((x) => x.id && Object.values(TASKS).includes(x.title))) await apps.post('cases', `/cases/${number}/tasks/skip`, { action: t.id, reason: 'Kündigung zurückgenommen' }, user);
      } catch (e) { problems.push(`${number}: ${e.message}`); }
    }
    return { ...stateOf(factsOf(ref).a), problems, obsolete: obsoleteOf(progress.mail?.draft_id ? [progress.mail] : []) };
  });
}

module.exports = { prepare, record, withdraw };
